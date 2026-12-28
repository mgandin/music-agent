import { averageScore, findCritic, type AlbumRatings } from './ratings.ts'

/** Below this, an average says more about the critics listed than about the album. */
const MIN_CRITICS = 4

type Rated = Readonly<{ artist: string; ratings: AlbumRatings }>

export type RankingOptions = Readonly<{
  /** Rank by this critic's score instead of the average of all critics. */
  critic: string | undefined
  /** On a 0–100 scale. */
  minScore: number
  maxPerArtist: number
  limit: number
}>

const scoreBy = (ratings: AlbumRatings, critic: string | undefined): number | undefined => {
  if (critic !== undefined) return findCritic(ratings, critic)?.outOf100
  const { average, count } = averageScore(ratings.critics)
  return count >= MIN_CRITICS ? average : undefined
}

/** Orders albums from best to worst score, leaving out those that cannot be scored. */
export const rankAlbums = <Album extends Rated>(
  albums: readonly Album[],
  { critic, minScore, maxPerArtist, limit }: RankingOptions,
): readonly Album[] => {
  const ranked = albums
    .flatMap((album) => {
      const score = scoreBy(album.ratings, critic)
      return score === undefined || score < minScore ? [] : [{ album, score }]
    })
    .toSorted((a, b) => b.score - a.score)
    .map(({ album }) => album)
  return [...Map.groupBy(ranked, ({ artist }) => artist).values()]
    .flatMap((byArtist) => byArtist.slice(0, maxPerArtist))
    .toSorted((a, b) => ranked.indexOf(a) - ranked.indexOf(b))
    .slice(0, limit)
}
