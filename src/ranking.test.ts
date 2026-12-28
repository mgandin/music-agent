import assert from 'node:assert/strict'
import { test } from 'node:test'
import { rankAlbums } from './ranking.ts'

const album = (title: string, artist: string, scores: Readonly<Record<string, number>>) => ({
  title,
  artist,
  ratings: {
    metacritic: undefined,
    critics: Object.entries(scores).map(([critic, outOf100]) => ({
      critic,
      score: `${outOf100}/100`,
      outOf100,
    })),
  },
})

const albums = [
  album('Good', 'A', { Pitchfork: 90, Mojo: 80, Q: 80, NME: 80 }),
  album('Best', 'A', { Pitchfork: 60, Mojo: 100, Q: 100, NME: 100 }),
  album('Fine', 'B', { Pitchfork: 70, Mojo: 70, Q: 70, NME: 70 }),
  album('Too few critics', 'C', { Pitchfork: 100, Mojo: 100 }),
  album('No Pitchfork', 'D', { Mojo: 50, Q: 50, NME: 50, Spin: 50 }),
]
const titles = (options: Parameters<typeof rankAlbums>[1]) =>
  rankAlbums(albums, options).map(({ title }) => title)

test('ranks by average, ignoring albums with too few critics', () => {
  assert.deepEqual(titles({ critic: undefined, minScore: 0, maxPerArtist: 5, limit: 10 }), ['Best', 'Good', 'Fine', 'No Pitchfork'])
})

test('ranks by one critic, ignoring albums it did not score', () => {
  assert.deepEqual(titles({ critic: 'pitchfork', minScore: 0, maxPerArtist: 5, limit: 10 }), ['Too few critics', 'Good', 'Fine', 'Best'])
})

test('limits the albums per artist and in total', () => {
  assert.deepEqual(titles({ critic: undefined, minScore: 0, maxPerArtist: 1, limit: 2 }), ['Best', 'Fine'])
})

test('leaves out albums below the minimum score', () => {
  assert.deepEqual(titles({ critic: undefined, minScore: 75, maxPerArtist: 5, limit: 10 }), ['Best', 'Good'])
})
