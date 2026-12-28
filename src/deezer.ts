import { z } from 'zod'
import { getJson } from './http.ts'
import { normalizeName } from './names.ts'

const BASE_URL = 'https://api.deezer.com'
const CACHE_TTL_MS = 24 * 60 * 60 * 1_000

const DeezerArtist = z.object({
  id: z.number(),
  name: z.string(),
  link: z.string(),
  nb_fan: z.number(),
})

const DeezerAlbum = z.object({
  title: z.string(),
  fans: z.number(),
  record_type: z.string(),
})

// Deezer reports errors in the body of a 200 response.
const DeezerError = z.object({ error: z.object({ message: z.string() }) })

export type Artist = Readonly<{
  id: number
  name: string
  fans: number
  link: string
}>

const fetchList = <Item extends z.ZodType>(
  path: string,
  params: Readonly<Record<string, string>>,
  item: Item,
  signal: AbortSignal,
): Promise<readonly z.output<Item>[]> =>
  getJson({
    url: `${BASE_URL}${path}?${new URLSearchParams(params)}`,
    parse: (body) => {
      const failure = DeezerError.safeParse(body)
      if (failure.success) throw new Error(`Deezer error: ${failure.data.error.message}`)
      return z.object({ data: z.array(item) }).parse(body).data
    },
    ttlMs: CACHE_TTL_MS,
    signal,
  })

const fetchArtists = async (
  path: string,
  params: Readonly<Record<string, string>>,
  signal: AbortSignal,
): Promise<readonly Artist[]> =>
  (await fetchList(path, params, DeezerArtist, signal)).map(({ id, name, nb_fan, link }) => ({
    id,
    name,
    fans: nb_fan,
    link,
  }))

/** Fuzzy search: results after the first are often other, similar artists. */
export const searchArtists = (
  name: string,
  limit: number,
  signal: AbortSignal,
): Promise<readonly Artist[]> =>
  fetchArtists('/search/artist', { q: name, limit: String(limit) }, signal)

export const relatedArtists = (
  artistId: number,
  limit: number,
  signal: AbortSignal,
): Promise<readonly Artist[]> =>
  fetchArtists(`/artist/${artistId}/related`, { limit: String(limit) }, signal)

/** Removes edition notes: "Grace (Legacy Edition)" becomes "Grace". */
const withoutEdition = (title: string): string =>
  title
    .replace(/\s*[([][^)\]]*(?:edition|remaster|deluxe|version|anniversary|expanded|bonus|sessions)[^)\]]*[)\]]/gi, '')
    .trim()

const NOT_STUDIO = /\b(?:best of|greatest hits|live (?:at|in|from|on)|collection|anthology)\b/i

/** An artist's most followed album titles, without duplicate editions, live albums or best-ofs. */
export const popularAlbums = async (
  artistId: number,
  limit: number,
  signal: AbortSignal,
): Promise<readonly string[]> => {
  const albums = await fetchList(`/artist/${artistId}/albums`, { limit: '100' }, DeezerAlbum, signal)
  const titles = albums
    .filter(({ record_type, title }) => record_type === 'album' && !NOT_STUDIO.test(title))
    .toSorted((a, b) => b.fans - a.fans)
    .map(({ title }) => withoutEdition(title))
  // Keeps the first, most followed, spelling of each title.
  return [...new Map(titles.toReversed().map((title) => [normalizeName(title), title])).values()]
    .toReversed()
    .slice(0, limit)
}
