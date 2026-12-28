import { normalizeName } from './names.ts'

export type Rating = Readonly<{
  critic: string
  score: string
  /** The score on a 0–100 scale, when it can be converted. */
  outOf100: number | undefined
}>

export type AlbumRatings = Readonly<{
  metacritic: number | undefined
  critics: readonly Rating[]
}>

/** Metacritic's conversion of letter grades. */
const GRADES: Readonly<Record<string, number>> = {
  'A+': 100, A: 100, 'A-': 91,
  'B+': 83, B: 75, 'B-': 67,
  'C+': 58, C: 50, 'C-': 42,
  'D+': 33, D: 25, 'D-': 16,
  F: 0,
}

/** Returns the inside of the first template whose name matches, honouring nested braces. */
export const findTemplate = (wikitext: string, name: RegExp): string | undefined => {
  const start = wikitext.search(new RegExp(`\\{\\{\\s*(?:${name.source})\\s*(?=[|}\\n<])`, 'i'))
  if (start < 0) return undefined
  let depth = 0
  for (const { 0: braces, index } of wikitext.slice(start).matchAll(/\{\{|\}\}/g)) {
    depth += braces === '{{' ? 1 : -1
    if (depth === 0) return wikitext.slice(start + 2, start + index)
  }
  return undefined
}

/** Splits on the pipes that are not inside a nested template or link. */
const splitParameters = (template: string): readonly string[] => {
  let depth = 0
  let parts: readonly string[] = ['']
  for (const [token] of template.matchAll(/\{\{|\}\}|\[\[|\]\]|[\s\S]/g)) {
    if (token === '{{' || token === '[[') depth++
    if (token === '}}' || token === ']]') depth--
    parts =
      token === '|' && depth === 0
        ? [...parts, '']
        : [...parts.slice(0, -1), (parts.at(-1) ?? '') + token]
  }
  return parts
}

export const templateParameters = (template: string): ReadonlyMap<string, string> =>
  new Map(
    splitParameters(template)
      .slice(1)
      .map((part) => part.split(/=([\s\S]*)/, 2))
      .map(([key = '', value = '']) => [key.trim().toLowerCase(), value.trim()] as const),
  )

export const stripReferences = (wikitext: string): string =>
  wikitext
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<ref[^>]*\/>/gi, '')
    .replace(/<ref[\s\S]*?<\/ref>/gi, '')
    .replace(/\{\{\s*(?:efn|refn|sfn|notetag)[^{}|]*\|(?:[^{}]|\{\{[^{}]*\}\})*\}\}/gi, '')

/** Reduces links, formatting and simple wrapper templates to the text a reader sees. */
export const plainText = (wikitext: string): string =>
  wikitext
    .replace(/\{\{\s*rating\s*\|\s*([\d.]+)\s*(?:\|\s*([\d.]+)[^}]*)?\}\}/gi, (_, score, max) => `${score}/${max ?? 5}`)
    .replace(/\{\{\s*rating-christgau\s*\|\s*([^}|]+)[^}]*\}\}/gi, '$1')
    .replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1')
    .replace(/\{\{[^{}|]*\|([^{}]*)\}\}/g, '$1')
    .replace(/<[^>]*>/g, ' ')
    .replace(/'{2,}/g, '')
    .replaceAll('&nbsp;', ' ')
    .replace(/\s+/g, ' ')
    .trim()

export const toOutOf100 = (score: string): number | undefined => {
  const fraction = /(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)/.exec(score)
  if (fraction) {
    const value = Math.round((Number(fraction[1]) / Number(fraction[2])) * 100)
    return value >= 0 && value <= 100 ? value : undefined
  }
  const percentage = /^(\d{1,3})%$/.exec(score)
  if (percentage) return Number(percentage[1]) <= 100 ? Number(percentage[1]) : undefined
  return GRADES[score.replace(/[−–]/g, '-').toUpperCase()]
}

/** The average of the scores that can be converted, which is 0 when there are none. */
export const averageScore = (critics: readonly Rating[]): Readonly<{ average: number; count: number }> => {
  const scores = critics.flatMap(({ outOf100 }) => outOf100 ?? [])
  const total = scores.reduce((sum, score) => sum + score, 0)
  return { average: scores.length > 0 ? total / scores.length : 0, count: scores.length }
}

/** The publications shown first, and in rankings, when Wikipedia lists their score. */
export const FEATURED_CRITICS: readonly string[] = [
  'Metacritic',
  'AllMusic',
  'The A.V. Club',
  'Entertainment Weekly',
  'The Guardian',
  'Mojo',
  'Pitchfork',
  'Q',
  'Rolling Stone',
  'Spin',
  'The Times',
]

/** "Mojo magazine" and "Mojo" are the same publication. */
const normalizeCritic = (name: string): string =>
  normalizeName(name.replace(/\s+magazine$/i, ''))

/** Every score, including Metacritic's, with the featured critics first. */
export const orderedScores = ({ metacritic, critics }: AlbumRatings): readonly Rating[] => {
  const all: readonly Rating[] =
    metacritic === undefined
      ? critics
      : [{ critic: 'Metacritic', score: `${metacritic}/100`, outOf100: metacritic }, ...critics]
  const featured = FEATURED_CRITICS.flatMap((name) => findScore(all, name) ?? [])
  return [...featured, ...all.filter((rating) => !featured.includes(rating))]
}

export const isFeatured = ({ critic }: Rating): boolean =>
  FEATURED_CRITICS.some((name) => normalizeCritic(name) === normalizeCritic(critic))

const findScore = (scores: readonly Rating[], name: string): Rating | undefined =>
  scores.find(({ critic }) => normalizeCritic(critic) === normalizeCritic(name))

/** Finds the score of a publication by exact name, Metacritic included. */
export const findCritic = (ratings: AlbumRatings, name: string): Rating | undefined =>
  findScore(orderedScores(ratings), name)

/** Reads the critics' scores table of a Wikipedia album article. */
export const parseRatings = (wikitext: string): AlbumRatings | undefined => {
  const template = findTemplate(stripReferences(wikitext), /(?:album|music) (?:ratings|reviews)/)
  if (template === undefined) return undefined

  const parameters = templateParameters(template)
  const critics = [...parameters]
    .filter(([key, value]) => /^rev\d+$/.test(key) && value !== '')
    .map(([key, value]) => ({
      critic: plainText(value),
      score: plainText(parameters.get(`${key}score`) ?? ''),
    }))
    .filter(({ score }) => score !== '')
    .map((rating) => ({ ...rating, outOf100: toOutOf100(rating.score) }))

  return { metacritic: toOutOf100(plainText(parameters.get('mc') ?? '')), critics }
}
