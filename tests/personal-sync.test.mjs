import assert from 'node:assert/strict'
import test from 'node:test'
import { mergeRowsThreeWay, stableSerialize } from '../src/personal-sync.ts'

test('three-way merge propagates local deletions and preserves remote-only additions', () => {
  const baseline = [{ id: 1, value: 'remove' }, { id: 2, value: 'keep' }]
  const local = [{ id: 2, value: 'keep' }]
  const remote = [...baseline, { id: 3, value: 'remote addition' }]

  assert.deepEqual(mergeRowsThreeWay(baseline, local, remote), [
    { id: 2, value: 'keep' },
    { id: 3, value: 'remote addition' },
  ])
})

test('three-way merge keeps a local edit when the same row changed remotely', () => {
  const baseline = [{ id: 1, value: 'before' }]
  const local = [{ id: 1, value: 'local edit' }]
  const remote = [{ id: 1, value: 'remote edit' }]

  assert.deepEqual(mergeRowsThreeWay(baseline, local, remote), [{ id: 1, value: 'local edit' }])
})

test('stable serialization ignores object key order', () => {
  assert.equal(stableSerialize({ id: 1, nested: { a: 2, b: 3 } }), stableSerialize({ nested: { b: 3, a: 2 }, id: 1 }))
})
