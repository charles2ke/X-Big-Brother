import assert from 'node:assert/strict'
import { test } from 'node:test'
import { removeStored } from '../src/storage.ts'

const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')

function installStorage(storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>) {
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage })
}

function restoreStorage() {
  if (originalStorage) Object.defineProperty(globalThis, 'localStorage', originalStorage)
  else Reflect.deleteProperty(globalThis, 'localStorage')
}

test('delete-all reports per-key failures and does not restore an erased key', () => {
  const values = new Map([['xbb.history', 'history-data'], ['xbb.plan', 'plan-data']])
  let restorations = 0
  installStorage({
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => { restorations++; values.set(key, value) },
    removeItem: key => {
      if (key === 'xbb.plan') throw new DOMException('Storage is unavailable', 'SecurityError')
      values.delete(key)
    },
  })

  try {
    assert.deepEqual(removeStored('all'), { history: true, plan: false })
    assert.deepEqual([...values], [['xbb.plan', 'plan-data']])
    assert.equal(restorations, 0)
  } finally {
    restoreStorage()
  }
})

test('successful scoped deletion leaves unrelated stored data intact', () => {
  const values = new Map([['xbb.history', 'history-data'], ['xbb.plan', 'plan-data']])
  installStorage({
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => { values.set(key, value) },
    removeItem: key => { values.delete(key) },
  })

  try {
    assert.deepEqual(removeStored('history'), { history: true })
    assert.deepEqual([...values], [['xbb.plan', 'plan-data']])
  } finally {
    restoreStorage()
  }
})
