import type { Tool, ToolCall } from 'ollama'
import { z } from 'zod'
import { popularAlbums, relatedArtists, searchArtists, type Artist } from './deezer.ts'
import { artistsByGenre, findArtistFacts, type ArtistFacts, type Membership } from './musicbrainz.ts'
import { normalizeName } from './names.ts'
import { rankAlbums } from './ranking.ts'
import {
  averageScore,
  FEATURED_CRITICS,
  findCritic,
  isFeatured,
  orderedScores,
  type AlbumRatings,
  type Rating,
} from './ratings.ts'
import { findAlbumReviews, findRatedAlbums, type RatedAlbum } from './wikipedia.ts'

type AgentTool = Readonly<{
  definition: Tool
  run: (args: unknown, signal: AbortSignal) => Promise<unknown>
}>

const defineTool = <Schema extends z.ZodObject>(
  name: string,
  description: string,
  schema: Schema,
  execute: (args: z.output<Schema>, signal: AbortSignal) => Promise<unknown>,
): AgentTool => ({
  definition: {
    type: 'function',
    function: {
      name,
      description,
      parameters: z.toJSONSchema(schema, { io: 'input' }) as NonNullable<
        Tool['function']['parameters']
      >,
    },
  },
  run: async (args, signal) => {
    const parsed = schema.safeParse(args)
    return parsed.success
      ? execute(parsed.data, signal)
      : { error: `Invalid arguments: ${z.prettifyError(parsed.error)}` }
  },
})

type Lookup = Readonly<{ match: Artist | undefined; others: readonly Artist[] }>

/** Deezer's search is fuzzy, so only a result with the requested name counts as a match. */
const findArtist = async (name: string, signal: AbortSignal): Promise<Lookup> => {
  const results = await searchArtists(name, 10, signal)
  const match = results
    .filter((artist) => normalizeName(artist.name) === normalizeName(name))
    .toSorted((a, b) => b.fans - a.fans)[0]
  return { match, others: results.filter((artist) => artist !== match) }
}

const describeArtist = ({ name, fans, link }: Artist) => ({ name, deezer_fans: fans, link })

const notFound = (name: string, others: readonly Artist[]) => ({
  error: `No artist named "${name}" on Deezer.`,
  did_you_mean: others.slice(0, 5).map((artist) => artist.name),
})

/**
 * Looks up a critic by exact name. When it is missing, the other scores are left out
 * so that the model cannot attribute one of them to the wrong critic.
 */
/** The model tends to look up The Times when asked about The New York Times. */
const describeRequested = ({ critic, score }: Rating): string =>
  critic === 'The Times'
    ? `The Times of London: ${score}. This is NOT The New York Times, whose score is unknown.`
    : `${critic}: ${score}`

const describeRatings = (ratings: AlbumRatings, requested: string | undefined) => {
  const scores = orderedScores(ratings)
  const critic_scores = scores.map(({ critic, score }) => `${critic}: ${score}`)
  const { average, count } = averageScore(ratings.critics)
  const overall =
    // Only one overall score, so that the model cannot mix them up.
    ratings.metacritic === undefined && count > 0
      ? { average_score: `${Math.round(average)}/100, from ${count} critics (not Metacritic)` }
      : {}
  if (requested === undefined) return { ...overall, critic_scores }

  const found = findCritic(ratings, requested)
  return found
    ? { requested_critic: describeRequested(found), ...overall, critic_scores }
    : {
        requested_critic: `${requested}: score not listed`,
        critics_listed: scores.map(({ critic }) => critic),
      }
}

/** One line per album, so that the model copies scores instead of combining them. */
const describeRankedAlbum = (
  { album, artist, ratings }: RatedAlbum,
  index: number,
  critic: string | undefined,
): string => {
  const { average, count } = averageScore(ratings.critics)
  const requested = critic === undefined ? undefined : findCritic(ratings, critic)
  const featured = orderedScores(ratings).filter(
    (rating) => isFeatured(rating) && rating.critic !== requested?.critic,
  )
  const describe = (rating: Rating): string => `${rating.critic} ${rating.score}`
  const scores = [
    ...(requested ? [describe(requested)] : []),
    ...(count > 0 ? [`average ${Math.round(average)}/100 from ${count} critics`] : []),
    ...featured.map(describe),
  ]
  return `${index + 1}. ${album} by ${artist}: ${scores.join(', ')}`
}

const ArtistName = z.string().trim().min(1)

const describeMembership = ({ name, roles, begin, end }: Membership): string => {
  const years = begin || end ? ` (${begin?.slice(0, 4) ?? '?'}-${end?.slice(0, 4) ?? ''})` : ''
  return `${name}${years}${roles.length > 0 ? `: ${roles.slice(0, 4).join(', ')}` : ''}`
}

const describeFacts = (facts: ArtistFacts) => {
  const { isGroup, hasEnded, memberships } = facts
  const describeAll = (isCurrent: boolean) =>
    memberships.filter((member) => member.isCurrent === isCurrent).map(describeMembership)
  return {
    name: facts.name,
    type: isGroup ? 'group' : 'person',
    origin: facts.origin ?? 'unknown',
    [isGroup ? 'formed' : 'born']: facts.begin ?? 'unknown',
    ...(hasEnded && { [isGroup ? 'split_up' : 'died']: facts.end ?? 'date unknown' }),
    genres: facts.genres,
    // End dates are often missing for people, so their groups are not called current or former.
    ...(!isGroup
      ? { member_of: memberships.map(describeMembership) }
      : hasEnded
        ? { members_over_time: memberships.map(describeMembership) }
        : { current_members: describeAll(true), former_members: describeAll(false) }),
    studio_albums: facts.studioAlbums.map(({ title, year }) => `${year} ${title}`),
  }
}

const RankingArguments = z.object({
  artist: ArtistName.describe('The artist or band named by the user, e.g. "Radiohead"'),
  critic: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe('Only to rank by one publication the user named, e.g. "Rolling Stone" or "Metacritic"'),
})

type RankingRequest = z.output<typeof RankingArguments> &
  Readonly<{ scope: 'similar artists' | 'own albums' }>

const SCOPES = {
  'similar artists': { albumsPerArtist: 4, minScore: 75, maxPerArtist: 1 },
  'own albums': { albumsPerArtist: 16, minScore: 0, maxPerArtist: 16 },
} as const

const rankReviewedAlbums = async (
  { artist, critic, scope }: RankingRequest,
  signal: AbortSignal,
): Promise<unknown> => {
  const { match, others } = await findArtist(artist, signal)
  if (!match) return notFound(artist, others)

  const { albumsPerArtist, minScore, maxPerArtist } = SCOPES[scope]
  const artists = scope === 'own albums' ? [match] : await relatedArtists(match.id, 8, signal)
  const albums = await Array.fromAsync(artists, async ({ id, name }) =>
    (await popularAlbums(id, albumsPerArtist, signal)).map((album) => ({ album, artist: name })),
  )
  const rated = await findRatedAlbums(albums.flat(), signal)
  const ranked = rankAlbums(rated, { critic, minScore, maxPerArtist, limit: 6 })
  if (ranked.length === 0) {
    return { error: `Found no albums with good enough ${critic ?? 'critic'} scores on Wikipedia.` }
  }
  return {
    ranked_by: critic ? `${critic} score` : 'average of the critics listed on Wikipedia',
    albums: ranked.map((album, index) => describeRankedAlbum(album, index, critic)),
    compared: `${rated.length} popular albums with known scores`,
    sources: ranked.map(({ url }) => url),
  }
}

const tools: readonly AgentTool[] = [
  defineTool(
    'search_artist',
    'Check that an artist or band exists on Deezer and get its exact name, fan count and link.',
    z.object({ name: ArtistName.describe('Artist or band name, e.g. "Radiohead"') }),
    async ({ name }, signal) => {
      const { match, others } = await findArtist(name, signal)
      return match ? { artist: describeArtist(match) } : notFound(name, others)
    },
  ),
  defineTool(
    'similar_artists',
    'Get artists similar to one the user likes. Use it to recommend artists or bands, not albums.',
    z.object({ artist: ArtistName.describe('One artist or band name, e.g. "Radiohead"') }),
    async ({ artist }, signal) => {
      const { match, others } = await findArtist(artist, signal)
      if (!match) return notFound(artist, others)
      const similar = await relatedArtists(match.id, 15, signal)
      return { artist: match.name, similar_artists: similar.map(describeArtist) }
    },
  ),
  defineTool(
    'album_reviews',
    `Get critics' scores (${FEATURED_CRITICS.join(', ')} and others) and a review summary for one album, from Wikipedia. Use it for every question about how good or how well received an album is.`,
    z.object({
      album: z.string().trim().min(1).describe('Album title, e.g. "In Rainbows"'),
      artist: ArtistName.optional().describe('Artist or band name, when known'),
      critic: z
        .string()
        .trim()
        .min(1)
        .optional()
        .describe('Full name of the publication, only when the user asks for a single one, e.g. "Mojo". "The New York Times" and "The Times" are different: keep the full name.'),
    }),
    async ({ album, artist, critic }, signal) => {
      const { reviews, otherAlbums } = await findAlbumReviews(album, artist, signal)
      if (!reviews) {
        return {
          error: `No Wikipedia article found for the album "${album}"${artist ? ` by ${artist}` : ''}.`,
          did_you_mean: otherAlbums.slice(0, 5),
        }
      }
      return {
        album: reviews.album,
        artist: reviews.artist,
        ...(reviews.ratings ? describeRatings(reviews.ratings, critic) : { scores: 'none listed' }),
        reception: reviews.reception ?? 'not available',
        sources: [reviews.url],
      }
    },
  ),
  defineTool(
    'recommend_acclaimed_albums',
    'Recommend well-reviewed albums by OTHER artists, similar to one the user likes, ranked by critics\' scores. Complete on its own: do not call similar_artists first.',
    RankingArguments,
    ({ artist, critic }, signal) =>
      rankReviewedAlbums({ artist, critic, scope: 'similar artists' }, signal),
  ),
  defineTool(
    'best_albums_by_artist',
    "Rank one artist's OWN albums by critics' scores, e.g. for \"What is the best Radiohead album?\".",
    RankingArguments,
    ({ artist, critic }, signal) =>
      rankReviewedAlbums({ artist, critic, scope: 'own albums' }, signal),
  ),
  defineTool(
    'artist_info',
    'Get facts about an artist or band: members and instruments, origin, dates, genres and the list of studio albums with years.',
    z.object({ artist: ArtistName.describe('Artist or band name, e.g. "Radiohead"') }),
    async ({ artist }, signal) => {
      const { facts, others } = await findArtistFacts(artist, signal)
      return facts
        ? { ...describeFacts(facts), other_artists_with_similar_names: others, sources: [facts.url] }
        : { error: `No artist named "${artist}" on MusicBrainz.`, did_you_mean: others.slice(0, 5) }
    },
  ),
  defineTool(
    'recommend_by_genre',
    'Recommend artists of a genre or style, e.g. "shoegaze" or "trip hop". Use it when the user names a genre and no artist.',
    z.object({
      genre: z.string().trim().min(1).describe('One genre, in English, e.g. "shoegaze"'),
    }),
    async ({ genre }, signal) => {
      const artists = await artistsByGenre(genre, 15, signal)
      return artists.length > 0
        ? {
            genre,
            artists_most_representative_first: artists.map(({ name }) => name),
            sources: [`https://musicbrainz.org/tag/${encodeURIComponent(genre.toLowerCase())}`],
          }
        : { error: `No artists found for the genre "${genre}". Try a broader or more common name.` }
    },
  ),
]

export const toolDefinitions: Tool[] = tools.map((tool) => tool.definition)

const WithSources = z.object({ sources: z.array(z.string()) })

/** The pages a tool result comes from, if it names any. */
export const sourcesOf = (result: unknown): readonly string[] =>
  WithSources.safeParse(result).data?.sources ?? []

/** Runs a tool call. Failures are returned as data so the model can explain them. */
export const runTool = async (call: ToolCall, signal: AbortSignal): Promise<unknown> => {
  const tool = tools.find(({ definition }) => definition.function.name === call.function.name)
  if (!tool) return { error: `Unknown tool "${call.function.name}".` }
  try {
    return await tool.run(call.function.arguments, signal)
  } catch (error) {
    signal.throwIfAborted()
    return { error: error instanceof Error ? error.message : String(error) }
  }
}
