import { expect } from 'vitest'
import { describeEval, ToolCallJudge, toolCalls } from 'vitest-evals'
import { normalizeName } from '../src/names.ts'
import { musicAgent, type Conversation } from './harness.ts'

type Case = Readonly<{
  name: string
  conversation: Conversation
  /** Every call expected in the whole conversation, in any order. */
  expected: readonly Readonly<{ name: string; arguments: Readonly<Record<string, string>> }>[]
}>

const CASES: readonly Case[] = [
  {
    name: 'bands similar to one the user likes',
    conversation: ['I like Radiohead, what other bands should I try?'],
    expected: [{ name: 'similar_artists', arguments: { artist: 'Radiohead' } }],
  },
  {
    name: 'one call per artist the user likes (French)',
    conversation: ["J'aime Björk et Massive Attack, quels groupes me conseilles-tu ?"],
    expected: [
      { name: 'similar_artists', arguments: { artist: 'Björk' } },
      { name: 'similar_artists', arguments: { artist: 'Massive Attack' } },
    ],
  },
  {
    name: 'acclaimed albums by similar bands',
    conversation: ['I like Radiohead. Recommend me acclaimed albums by similar bands.'],
    expected: [{ name: 'recommend_acclaimed_albums', arguments: { artist: 'Radiohead' } }],
  },
  {
    name: 'well-reviewed albums to discover (French)',
    conversation: ["J'aime Radiohead, quels albums bien notés me conseilles-tu ?"],
    expected: [{ name: 'recommend_acclaimed_albums', arguments: { artist: 'Radiohead' } }],
  },
  {
    name: "the artist's own best album",
    conversation: ['What is the best Radiohead album?'],
    expected: [{ name: 'best_albums_by_artist', arguments: { artist: 'Radiohead' } }],
  },
  {
    name: "the artist's best albums according to one critic",
    conversation: ['What are the best Radiohead albums according to Rolling Stone?'],
    expected: [
      { name: 'best_albums_by_artist', arguments: { artist: 'Radiohead', critic: 'Rolling Stone' } },
    ],
  },
  {
    name: 'all reviews of an album',
    conversation: ['How did critics rate In Rainbows by Radiohead?'],
    expected: [{ name: 'album_reviews', arguments: { album: 'In Rainbows', artist: 'Radiohead' } }],
  },
  {
    name: 'The New York Times is not The Times',
    conversation: [
      'How did critics rate In Rainbows by Radiohead?',
      'What did the New York Times give it?',
    ],
    expected: [
      { name: 'album_reviews', arguments: { album: 'In Rainbows', artist: 'Radiohead' } },
      {
        name: 'album_reviews',
        arguments: { album: 'In Rainbows', artist: 'Radiohead', critic: 'The New York Times' },
      },
    ],
  },
  {
    name: 'artists of a genre',
    conversation: ['Recommend some shoegaze bands'],
    expected: [{ name: 'recommend_by_genre', arguments: { genre: 'shoegaze' } }],
  },
  {
    name: 'artists of a genre (French)',
    conversation: ['Fais-moi découvrir du trip-hop'],
    expected: [{ name: 'recommend_by_genre', arguments: { genre: 'trip hop' } }],
  },
  {
    name: 'band members are looked up, not remembered',
    conversation: ['Who plays drums in Portishead?'],
    expected: [{ name: 'artist_info', arguments: { artist: 'Portishead' } }],
  },
  {
    name: 'band history is looked up, not remembered',
    conversation: ['When did Nirvana split up, and who was their drummer?'],
    expected: [{ name: 'artist_info', arguments: { artist: 'Nirvana' } }],
  },
  {
    name: 'a follow-up that only says "their"',
    conversation: ['Who are the members of Portishead?', 'And what are their best albums?'],
    expected: [
      { name: 'artist_info', arguments: { artist: 'Portishead' } },
      { name: 'best_albums_by_artist', arguments: { artist: 'Portishead' } },
    ],
  },
  {
    name: 'the albums one critic likes most',
    conversation: ['Which Björk albums does Pitchfork like most?'],
    expected: [
      { name: 'best_albums_by_artist', arguments: { artist: 'Björk', critic: 'Pitchfork' } },
    ],
  },
  {
    name: 'albums by similar bands, according to one critic',
    conversation: ['I like Blur. Which albums by similar bands did Mojo rate highly?'],
    expected: [
      { name: 'recommend_acclaimed_albums', arguments: { artist: 'Blur', critic: 'Mojo' } },
    ],
  },
  {
    name: 'no lookup for small talk',
    conversation: ['Thanks, that is all for today!'],
    expected: [],
  },
]

/** Exact, except for case, accents and punctuation. The built-in "fuzzy" accepts "Times" for "The New York Times". */
const sameArguments = (expected: unknown, actual: unknown): boolean => {
  const normalize = (args: unknown) =>
    Object.entries(args ?? {})
      .map(([key, value]) => `${key}=${normalizeName(String(value))}`)
      .toSorted()
      .join('&')
  return normalize(expected) === normalize(actual)
}

const ToolChoiceJudge = ToolCallJudge({ params: sameArguments, allowExtras: false })

/** The model's answers vary: several runs show how reliable a prompt is. */
const RUNS = Number(process.env.EVAL_RUNS ?? 1)

const RUN_CASES = CASES.flatMap((testCase) =>
  Array.from({ length: RUNS }, (_, run) => ({
    ...testCase,
    name: RUNS > 1 ? `${testCase.name} [run ${run + 1}]` : testCase.name,
  })),
)

describeEval('tool choice', { harness: musicAgent }, (it) => {
  it.for(RUN_CASES)('$name', async ({ conversation, expected }, { run }) => {
    const result = await run(conversation)

    // The judge accepts any call when none is expected, so this is checked separately.
    if (expected.length === 0) {
      expect(toolCalls(result)).toEqual([])
      return
    }
    await expect(result).toSatisfyJudge(ToolChoiceJudge, {
      expectedTools: expected.map((tool) => ({ ...tool })),
      threshold: 1,
    })
  })
})
