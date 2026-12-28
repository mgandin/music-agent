import { z } from 'zod'
import { getJson } from './http.ts'
import { normalizeName } from './names.ts'
import {
  findTemplate,
  parseRatings,
  plainText,
  stripReferences,
  templateParameters,
  type AlbumRatings,
} from './ratings.ts'

const API_URL = 'https://en.wikipedia.org/w/api.php'
const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1_000
const RECEPTION_LENGTH = 1_500

const ApiError = z.object({ error: z.object({ info: z.string() }) })

const PagesResponse = z.object({
  query: z
    .object({
      pages: z.array(
        z.object({
          // Missing pages have no id.
          pageid: z.number().optional(),
          title: z.string(),
          index: z.number().optional(),
          revisions: z
            .array(z.object({ slots: z.object({ main: z.object({ content: z.string() }) }) }))
            .optional(),
        }),
      ),
    })
    .optional(),
})

const ExtractResponse = z.object({
  query: z.object({ pages: z.array(z.object({ extract: z.string().optional() })) }),
})

type AlbumPage = Readonly<{
  id: number
  title: string
  album: string
  artist: string
  /** For example "studio", "live" or "compilation". */
  type: string
  wikitext: string
}>

export type AlbumReviews = Readonly<{
  album: string
  artist: string
  ratings: AlbumRatings | undefined
  /** Start of the article's section about reviews. */
  reception: string | undefined
  url: string
}>

export type AlbumLookup = Readonly<{
  reviews: AlbumReviews | undefined
  otherAlbums: readonly string[]
}>

const query = <Schema extends z.ZodType>(
  params: Readonly<Record<string, string>>,
  schema: Schema,
  signal: AbortSignal,
): Promise<z.output<Schema>> =>
  getJson({
    url: `${API_URL}?${new URLSearchParams({ action: 'query', format: 'json', formatversion: '2', ...params })}`,
    parse: (body) => {
      const failure = ApiError.safeParse(body)
      if (failure.success) throw new Error(`Wikipedia error: ${failure.data.error.info}`)
      return schema.parse(body)
    },
    ttlMs: CACHE_TTL_MS,
    signal,
  })

const withoutDisambiguation = (title: string): string => title.replace(/\s*\([^)]*\)$/, '')

const WITH_WIKITEXT = { prop: 'revisions', rvprop: 'content', rvslots: 'main' }

/** Keeps the pages that are about an album. */
const toAlbumPages = ({ query: result }: z.output<typeof PagesResponse>): readonly AlbumPage[] =>
  (result?.pages ?? [])
    .toSorted((a, b) => (a.index ?? 0) - (b.index ?? 0))
    .flatMap(({ pageid, title, revisions }) => {
      const wikitext = revisions?.[0]?.slots.main.content ?? ''
      const infobox = findTemplate(stripReferences(wikitext), /infobox album/)
      if (pageid === undefined || infobox === undefined) return []
      const parameters = templateParameters(infobox)
      return [
        {
          id: pageid,
          title,
          album: withoutDisambiguation(title),
          artist: plainText(parameters.get('artist') ?? ''),
          type: plainText(parameters.get('type') ?? '').toLowerCase(),
          wikitext,
        },
      ]
    })

const searchAlbumPages = async (
  search: string,
  signal: AbortSignal,
): Promise<readonly AlbumPage[]> =>
  toAlbumPages(
    await query(
      { generator: 'search', gsrsearch: search, gsrlimit: '8', ...WITH_WIKITEXT },
      PagesResponse,
      signal,
    ),
  )

const isAlbumBy = (page: AlbumPage, album: string, artist: string | undefined): boolean =>
  normalizeName(page.album) === normalizeName(album) &&
  (artist === undefined || normalizeName(page.artist).includes(normalizeName(artist)))

const pageUrl = ({ title }: AlbumPage): string =>
  `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replaceAll(' ', '_'))}`

const extractReception = (article: string): string | undefined => {
  const sections = article.split(/^(?=={2,4} )/m).map((section) => {
    const [heading = '', ...body] = section.split('\n')
    return { heading, body: body.join('\n').trim() }
  })
  const textFrom = (heading: RegExp): string | undefined => {
    const start = sections.findIndex((section) => heading.test(section.heading))
    // The section itself can be empty when its text is all in subsections.
    return start < 0 ? undefined : sections.slice(start).find(({ body }) => body !== '')?.body
  }
  // "Release and reception" often starts with sales: skip to where it mentions critics.
  const mixedText = textFrom(/^=.*(?:reception|reviews)/i)
  const text =
    textFrom(/^=+ (?:critical|reception|reviews|contemporary reviews)/i) ??
    mixedText?.slice(Math.max(mixedText.search(/^.*(?:critic|review)/im), 0))
  return text?.slice(0, RECEPTION_LENGTH)
}

const fetchReception = async (pageId: number, signal: AbortSignal): Promise<string | undefined> => {
  const { query: result } = await query(
    { prop: 'extracts', explaintext: '1', pageids: String(pageId) },
    ExtractResponse,
    signal,
  )
  return extractReception(result.pages[0]?.extract ?? '')
}

/** Finds an album by exact name, and by artist when given, since many albums share a name. */
export const findAlbumReviews = async (
  album: string,
  artist: string | undefined,
  signal: AbortSignal,
): Promise<AlbumLookup> => {
  const pages = await searchAlbumPages(`${album} ${artist ?? ''} album`, signal)
  const page = pages.find((candidate) => isAlbumBy(candidate, album, artist))
  const otherAlbums = pages
    .filter((candidate) => candidate !== page)
    .map((candidate) => `${candidate.album} by ${candidate.artist}`)
  if (!page) return { reviews: undefined, otherAlbums }

  return {
    reviews: {
      album: page.album,
      artist: page.artist,
      ratings: parseRatings(page.wikitext),
      reception: await fetchReception(page.id, signal),
      url: pageUrl(page),
    },
    otherAlbums,
  }
}

export type AlbumTitle = Readonly<{ album: string; artist: string }>

export type RatedAlbum = AlbumTitle & Readonly<{ ratings: AlbumRatings; url: string }>

const ALBUMS_PER_REQUEST = 8
const NOT_STUDIO = /live|compilation|greatest|box|remix/

/** Wikipedia's naming conventions for album articles. */
const possibleTitles = ({ album, artist }: AlbumTitle): readonly string[] =>
  [album, `${album} (album)`, `${album} (${artist} album)`].map((title) =>
    // These characters are not allowed in titles, and "|" separates them.
    title.replace(/[[\]{}|#<>]/g, ''),
  )

const chunk = <T>(items: readonly T[], size: number): readonly (readonly T[])[] =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, index) =>
    items.slice(index * size, (index + 1) * size),
  )

/**
 * Gets the ratings of many albums with few requests, by guessing their article titles.
 * Albums without an article or without ratings are left out.
 */
export const findRatedAlbums = async (
  albums: readonly AlbumTitle[],
  signal: AbortSignal,
): Promise<readonly RatedAlbum[]> => {
  // One request at a time, as Wikipedia asks.
  const batches = await Array.fromAsync(chunk(albums, ALBUMS_PER_REQUEST), async (batch) => {
    const titles = batch.flatMap(possibleTitles).join('|')
    const response = await query({ titles, redirects: '1', ...WITH_WIKITEXT }, PagesResponse, signal)
    const pages = toAlbumPages(response)
    return batch.flatMap(({ album, artist }) => {
      const page = pages.find((candidate) => isAlbumBy(candidate, album, artist))
      const ratings = page && !NOT_STUDIO.test(page.type) ? parseRatings(page.wikitext) : undefined
      return page && ratings ? [{ album: page.album, artist, ratings, url: pageUrl(page) }] : []
    })
  })
  return batches.flat()
}
