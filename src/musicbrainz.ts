import { z } from 'zod'
import { getJson } from './http.ts'
import { normalizeName } from './names.ts'

const API_URL = 'https://musicbrainz.org/ws/2'
const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1_000

const SearchResponse = z.object({
  artists: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      disambiguation: z.string().optional(),
      tags: z.array(z.object({ name: z.string(), count: z.number() })).optional(),
    }),
  ),
})

const Area = z.object({ name: z.string() }).nullish()

const Relation = z.object({
  type: z.string(),
  direction: z.enum(['forward', 'backward']),
  begin: z.string().nullable(),
  end: z.string().nullable(),
  ended: z.boolean(),
  attributes: z.array(z.string()),
  artist: z.object({ name: z.string() }),
})

const ArtistResponse = z.object({
  id: z.string(),
  name: z.string(),
  type: z.string().nullish(),
  area: Area,
  'begin-area': Area,
  'life-span': z.object({
    begin: z.string().nullish(),
    end: z.string().nullish(),
    ended: z.boolean().nullish(),
  }),
  genres: z.array(z.object({ name: z.string(), count: z.number() })),
  relations: z.array(Relation),
})

const ReleaseGroupsResponse = z.object({
  'release-groups': z.array(
    z.object({
      title: z.string(),
      'first-release-date': z.string().optional(),
      'secondary-types': z.array(z.string()),
    }),
  ),
})

export type Membership = Readonly<{
  /** The member of a group, or the group a person belongs to. */
  name: string
  roles: readonly string[]
  begin: string | undefined
  end: string | undefined
  isCurrent: boolean
}>

export type ArtistFacts = Readonly<{
  name: string
  isGroup: boolean
  origin: string | undefined
  begin: string | undefined
  end: string | undefined
  hasEnded: boolean
  genres: readonly string[]
  memberships: readonly Membership[]
  studioAlbums: readonly Readonly<{ title: string; year: string }>[]
  url: string
}>

export type ArtistLookup = Readonly<{
  facts: ArtistFacts | undefined
  /** Other artists found, described well enough to tell them apart. */
  others: readonly string[]
}>

const get = <Schema extends z.ZodType>(
  path: string,
  params: Readonly<Record<string, string>>,
  schema: Schema,
  signal: AbortSignal,
): Promise<z.output<Schema>> =>
  getJson({
    url: `${API_URL}${path}?${new URLSearchParams({ ...params, fmt: 'json' })}`,
    parse: (body) => schema.parse(body),
    ttlMs: CACHE_TTL_MS,
    signal,
  })

type RelationData = z.output<typeof Relation>

/** Merges the relations of each member: MusicBrainz has one per instrument and period. */
export const toMemberships = (
  relations: readonly RelationData[],
  isGroup: boolean,
): readonly Membership[] => {
  const relevant = relations.filter(
    ({ type, direction }) =>
      type === 'member of band' && direction === (isGroup ? 'backward' : 'forward'),
  )
  return [...Map.groupBy(relevant, ({ artist }) => artist.name)].map(([name, periods]) => {
    const isCurrent = periods.some(({ ended }) => !ended)
    return {
      name,
      roles: [...new Set(periods.flatMap(({ attributes }) => attributes))].filter(
        (role) => role !== 'original',
      ),
      begin: periods.flatMap(({ begin }) => begin ?? []).toSorted()[0],
      end: isCurrent ? undefined : periods.flatMap(({ end }) => end ?? []).toSorted().at(-1),
      isCurrent,
    }
  })
}

const escapeQuery = (text: string): string => text.replace(/["\\]/g, '\\$&')

export const findArtistFacts = async (name: string, signal: AbortSignal): Promise<ArtistLookup> => {
  const quoted = `"${escapeQuery(name)}"`
  const { artists } = await get(
    '/artist',
    { query: `artist:${quoted} OR alias:${quoted}`, limit: '10' },
    SearchResponse,
    signal,
  )
  // Results are sorted by relevance, so the first exact name is the best known one.
  const match = artists.find((artist) => normalizeName(artist.name) === normalizeName(name))
  const others = artists
    .filter((artist) => artist !== match)
    .map((artist) => (artist.disambiguation ? `${artist.name} (${artist.disambiguation})` : artist.name))
  if (!match) return { facts: undefined, others }

  const artist = await get(`/artist/${match.id}`, { inc: 'artist-rels genres' }, ArtistResponse, signal)
  const { 'release-groups': releaseGroups } = await get(
    '/release-group',
    { artist: match.id, type: 'album', 'release-group-status': 'website-default', limit: '100' },
    ReleaseGroupsResponse,
    signal,
  )
  const isGroup = artist.type !== 'Person'
  const lifeSpan = artist['life-span']

  return {
    facts: {
      name: artist.name,
      isGroup,
      origin:
        [...new Set([artist['begin-area']?.name, artist.area?.name])].filter(Boolean).join(', ') ||
        undefined,
      begin: lifeSpan.begin ?? undefined,
      end: lifeSpan.end ?? undefined,
      hasEnded: lifeSpan.ended ?? false,
      genres: artist.genres
        .toSorted((a, b) => b.count - a.count)
        .slice(0, 5)
        .map((genre) => genre.name),
      memberships: toMemberships(artist.relations, isGroup),
      studioAlbums: releaseGroups
        .filter((group) => group['secondary-types'].length === 0 && group['first-release-date'])
        .map((group) => ({ title: group.title, year: (group['first-release-date'] ?? '').slice(0, 4) }))
        .toSorted((a, b) => a.year.localeCompare(b.year)),
      url: `https://musicbrainz.org/artist/${artist.id}`,
    },
    others: others.slice(0, 5),
  }
}

export type GenreArtist = Readonly<{ name: string; votes: number }>

/** The artists that most MusicBrainz users agree belong to the genre. */
export const artistsByGenre = async (
  genre: string,
  limit: number,
  signal: AbortSignal,
): Promise<readonly GenreArtist[]> => {
  const { artists } = await get(
    '/artist',
    { query: `tag:"${escapeQuery(genre.toLowerCase())}"`, limit: '100' },
    SearchResponse,
    signal,
  )
  return artists
    .map(({ name, tags = [] }) => ({
      name,
      // Also matches other spellings, such as "trip-hop" for "trip hop".
      votes: tags
        .filter((tag) => normalizeName(tag.name) === normalizeName(genre))
        .reduce((most, { count }) => Math.max(most, count), 0),
    }))
    .filter(({ votes }) => votes > 0)
    .toSorted((a, b) => b.votes - a.votes)
    .slice(0, limit)
}
