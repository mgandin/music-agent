import assert from 'node:assert/strict'
import { test } from 'node:test'
import { averageScore, findCritic, orderedScores, parseRatings, toOutOf100 } from './ratings.ts'

test('converts scores to a 0-100 scale', () => {
  const cases: readonly (readonly [string, number | undefined])[] = [
    ['9.3/10', 93],
    ['3.5/4', 88],
    ['0/10', 0],
    ['85%', 85],
    ['A−', 91],
    ['b+', 83],
    ['11/10', undefined],
    ['5/0', undefined],
    ['favorable', undefined],
    ['B (1994) A+ (2014)', undefined],
    ['', undefined],
  ]
  cases.forEach(([score, expected]) => assert.equal(toOutOf100(score), expected, score))
})

test('reads a ratings table with nested templates, links, references and notes', () => {
  const ratings = parseRatings(`Intro {{Other|x}}
{{Music ratings
| MC = 88/100<ref name="mc">{{cite web|title=a|url=b}}</ref>
| rev1 = [[AllMusic]]
| rev1score = {{Rating|4.5|5}}<ref name="am" />
| rev2 = ''[[Pitchfork (website)|Pitchfork]]''
| rev2score = 9.3/10{{efn|Also rated {{nowrap|9.0/10}} in 2012.}}
<!-- | rev9 = Hidden | rev9score = 1/10 -->
| rev3 = ''[[Spin (magazine)|Spin]]''
| rev3score = favorable
| rev4 = ''[[Mojo (magazine)|Mojo]]''
| rev4score =
}}`)
  assert.deepEqual(ratings, {
    metacritic: 88,
    critics: [
      { critic: 'AllMusic', score: '4.5/5', outOf100: 90 },
      { critic: 'Pitchfork', score: '9.3/10', outOf100: 93 },
      { critic: 'Spin', score: 'favorable', outOf100: undefined },
    ],
  })
})

test('returns nothing without a complete ratings table', () => {
  assert.equal(parseRatings('No table here'), undefined)
  assert.equal(parseRatings('{{Album ratings | rev1 = [[AllMusic]]'), undefined)
})

const rating = (critic: string, outOf100: number) => ({ critic, score: `${outOf100}/100`, outOf100 })

test('finds critics by name, Metacritic included, without confusing similar names', () => {
  const ratings = {
    metacritic: 88,
    critics: [rating('The A.V. Club', 91), rating('AllMusic', 90), rating('Mojo', 80), rating('The Times', 70)],
  }
  const scoreOf = (name: string) => findCritic(ratings, name)?.outOf100
  assert.equal(scoreOf('Metacritic'), 88)
  assert.equal(scoreOf('AV Club'), 91)
  assert.equal(scoreOf('All Music'), 90)
  assert.equal(scoreOf('Mojo magazine'), 80)
  assert.equal(scoreOf('the times'), 70)
  assert.equal(scoreOf('The New York Times'), undefined)
  assert.equal(scoreOf('Los Angeles Times'), undefined)
})

test('puts featured critics first and keeps Metacritic out of the average', () => {
  const ratings = { metacritic: 10, critics: [rating('NME', 60), rating('Spin', 80), rating('Mojo', 100)] }
  assert.deepEqual(orderedScores(ratings).map(({ critic }) => critic), ['Metacritic', 'Mojo', 'Spin', 'NME'])
  assert.deepEqual(averageScore(ratings.critics), { average: 80, count: 3 })
})
