import assert from 'node:assert/strict'
import { test } from 'node:test'
import { toMemberships } from './musicbrainz.ts'

type Relation = Parameters<typeof toMemberships>[0][number]

const relation = (name: string, changes: Partial<Relation>): Relation => ({
  type: 'member of band',
  direction: 'backward',
  begin: null,
  end: null,
  ended: false,
  attributes: [],
  artist: { name },
  ...changes,
})

test('merges the instruments and periods of each member', () => {
  const members = toMemberships(
    [
      relation('Ann', { begin: '1995', end: '1999', ended: true, attributes: ['original', 'guitar'] }),
      relation('Ann', { begin: '1990', end: '1993', ended: true, attributes: ['guitar', 'piano'] }),
      relation('Bob', { begin: '1990', end: '1992', ended: true }),
      relation('Bob', { begin: '2001' }),
      relation('Old name', { type: 'artist rename' }),
      relation('Supergroup', { direction: 'forward' }),
    ],
    true,
  )
  assert.deepEqual(members, [
    { name: 'Ann', roles: ['guitar', 'piano'], begin: '1990', end: '1999', isCurrent: false },
    { name: 'Bob', roles: [], begin: '1990', end: undefined, isCurrent: true },
  ])
})

test('lists the groups of a person', () => {
  const groups = toMemberships([relation('Supergroup', { direction: 'forward' })], false)
  assert.deepEqual(groups.map(({ name }) => name), ['Supergroup'])
})
