import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseBlocking, toggleRule } from '../src/blocking.ts'
import { currentCycle, cycleOfDate, parsePlan, planBytes, reachedThreshold } from '../src/plan.ts'
import type { Plan } from '../src/plan.ts'
import { demoSnapshot } from '../src/traffic.ts'

const plan: Plan = { allowanceBytes: 1000, resetDay: 15, thresholds: [75, 90, 100], excluded: [], notify: false }

test('billing cycles start at local midnight and clamp to short months', () => {
  const cycle = (now: Date, resetDay: number) => {
    const { start, end } = currentCycle(now, resetDay)
    return [start, end].map(date => [date.getFullYear(), date.getMonth() + 1, date.getDate(), date.getHours()].join('-'))
  }
  assert.deepEqual(cycle(new Date(2026, 0, 14, 23, 59), 15), ['2025-12-15-0', '2026-1-15-0'])
  assert.deepEqual(cycle(new Date(2026, 0, 15), 15), ['2026-1-15-0', '2026-2-15-0'])
  assert.deepEqual(cycle(new Date(2026, 1, 10), 31), ['2026-1-31-0', '2026-2-28-0'])
  assert.deepEqual(cycle(new Date(2026, 1, 28), 31), ['2026-2-28-0', '2026-3-31-0'])
  assert.deepEqual(cycle(new Date(2026, 11, 31), 1), ['2026-12-1-0', '2027-1-1-0'])
  assert.equal(cycleOfDate('2024-03-01', 30), '2024-02-29')
  assert.equal(cycleOfDate('2026-01-01', 2), '2025-12-02')
})

test('plan totals skip excluded apps and keep unknown mobile traffic unknown', () => {
  const { apps } = demoSnapshot(7)
  const counters = { wifi: 1, wifiSent: 0, mobileSent: 0, wifiBackground: 0, mobileBackground: 0, wifiBackgroundSent: 0, mobileBackgroundSent: 0 }
  const usage = { accessGranted: true, unavailableNetworks: [], apps: [{ id: apps[0].id, mobile: 700, ...counters }, { id: apps[1].id, mobile: 200, ...counters }] }
  assert.equal(planBytes(apps, usage, plan), 900)
  assert.equal(planBytes(apps, usage, { excluded: apps[0].packages }), 200)
  assert.equal(planBytes(apps, { ...usage, unavailableNetworks: ['mobile'] }, plan), null)
  assert.equal(planBytes(apps, { ...usage, accessGranted: false }, plan), null)
  assert.equal(reachedThreshold(749, plan), null)
  assert.equal(reachedThreshold(900, plan), 90)
})

test('damaged stored plans are ignored', () => {
  assert.deepEqual(parsePlan(JSON.stringify({ ...plan, thresholds: [90, 75] })), { ...plan, thresholds: [75, 90] })
  for (const bad of [null, '{', 'null', '[]', JSON.stringify({ ...plan, resetDay: 32 }), JSON.stringify({ ...plan, allowanceBytes: 0 }), JSON.stringify({ ...plan, thresholds: [3] })]) {
    assert.equal(parsePlan(bad), null)
  }
})

test('blocking rules cover whole app groups and untrusted state is validated', () => {
  const on = toggleRule({}, ['a', 'b'], 'roaming')
  assert.deepEqual(on, { a: ['roaming'], b: ['roaming'] })
  assert.deepEqual(toggleRule(on, ['a', 'b'], 'roaming'), {})
  assert.deepEqual(parseBlocking({ enabled: true, rules: { a: ['wifi', 'other'], b: [] }, stopped: 'x' }), { enabled: true, rules: { a: ['wifi'] }, stopped: null })
  assert.throws(() => parseBlocking(undefined))
  assert.throws(() => parseBlocking({ enabled: 'yes', rules: {} }))
})
