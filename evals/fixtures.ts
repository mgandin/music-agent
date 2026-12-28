import type { ToolCall } from 'ollama'

type Arguments = Readonly<Record<string, string | undefined>>

/**
 * Plausible results, so that evals are fast and do not depend on other services.
 * They must fit the question: the model calls more tools when a result looks wrong.
 */
const RESULTS: Readonly<Record<string, (args: Arguments) => unknown>> = {
  search_artist: ({ name }) => ({
    artist: { name, deezer_fans: 589469, link: 'https://www.deezer.com/artist/1' },
  }),
  similar_artists: ({ artist }) => ({
    artist,
    similar_artists: [
      { name: 'Slowdive', deezer_fans: 85776, link: 'https://www.deezer.com/artist/2' },
      { name: 'Pixies', deezer_fans: 1100000, link: 'https://www.deezer.com/artist/3' },
      { name: 'Tricky', deezer_fans: 230000, link: 'https://www.deezer.com/artist/4' },
    ],
  }),
  album_reviews: ({ album, artist, critic }) =>
    // As in the real tool, the scores are left out when the requested critic is missing.
    critic && /new york/i.test(critic)
      ? { album, artist, requested_critic: `${critic}: score not listed`, critics_listed: ['Mojo', 'The Times'] }
      : {
          album,
          artist,
          ...(critic && { requested_critic: `${critic}: 4/5` }),
          critic_scores: ['Metacritic: 88/100', 'Mojo: 4/5', 'Pitchfork: 9.3/10', 'The Times: 4/5'],
          reception: 'The album received universal acclaim.',
        },
  recommend_acclaimed_albums: ({ critic }) => ({
    ranked_by: critic ? `${critic} score` : 'average of the critics listed on Wikipedia',
    albums: [
      `1. Surfer Rosa by Pixies: ${critic ? `${critic} 5/5, ` : ''}average 95/100 from 10 critics`,
      `2. Souvlaki by Slowdive: ${critic ? `${critic} 4/5, ` : ''}average 89/100 from 7 critics`,
    ],
  }),
  best_albums_by_artist: ({ artist, critic }) => ({
    ranked_by: critic ? `${critic} score` : 'average of the critics listed on Wikipedia',
    albums: [
      `1. First Light by ${artist}: ${critic ? `${critic} 5/5, ` : ''}average 90/100 from 10 critics`,
      `2. Second Wind by ${artist}: ${critic ? `${critic} 4/5, ` : ''}average 85/100 from 10 critics`,
    ],
  }),
  artist_info: ({ artist }) => ({
    name: artist,
    type: 'group',
    origin: 'Bristol, United Kingdom',
    formed: '1989',
    split_up: '2001',
    genres: ['alternative rock'],
    members_over_time: ['Ann Example (1989-2001): lead vocals', 'Bob Example (1989-2001): drums (drum set)'],
    studio_albums: ['1994 First Light', '1997 Second Wind'],
  }),
  recommend_by_genre: ({ genre }) => ({
    genre,
    artists_most_representative_first: ['Slowdive', 'Massive Attack', 'Ride'],
  }),
}

export const fakeTool = async ({ function: { name, arguments: args } }: ToolCall): Promise<unknown> =>
  RESULTS[name]?.(args) ?? { error: `Unknown tool "${name}".` }
