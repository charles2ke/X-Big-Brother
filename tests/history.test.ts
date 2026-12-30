import assert from 'node:assert/strict'
import { test } from 'node:test'
import { accessChanges, backgroundSpikes, demoHistory, hasGaps, historyPeriods, newHistory, parseHistory, recordSnapshot, takeBaseline } from '../src/history.ts'
import type { UsageRead } from '../src/snapshot.ts'
import { demoSnapshot } from '../src/traffic.ts'

const DAY = 86_400_000
const now = new Date('2026-03-20T12:00:00Z')
const later = (days: number) => new Date(now.getTime() + days * DAY)

test('history grows beyond 30 days, reports gaps, and survives storage', () => {
  const start = newHistory(demoSnapshot(30, now))
  assert.equal(Object.keys(start.days).length, 30)
  assert.equal(hasGaps(start, now), false)
  // Yesterday was still running when it was read, so it needs another read.
  assert.equal(hasGaps(start, later(1)), true)
  const next = recordSnapshot(start, demoSnapshot(30, later(20)), 30)
  assert.equal(Object.keys(next.days).length, 50)
  assert.equal(next.days['2026-03-20'].partial, false)
  assert.deepEqual(parseHistory(JSON.stringify(next)), next)
  assert.equal(Object.keys(recordSnapshot(start, demoSnapshot(7, later(500)), 7).days).length, 7)
})

test('history initialization uses the snapshot period', () => {
  assert.equal(Object.keys(newHistory(demoSnapshot(7, now), 7).days).length, 7)
})

test('a retained app keeps a partial day incomplete after the refresh moves forward', () => {
  const snapshot = demoSnapshot(7, now)
  const initial = newHistory(snapshot, 7)
  const removed = snapshot.apps[0]
  const refreshed = recordSnapshot(initial, {
    ...demoSnapshot(7, later(1)),
    apps: demoSnapshot(7, later(1)).apps.filter(app => !app.packages.some(name => removed.packages.includes(name))),
  }, 7)
  assert.equal(refreshed.days['2026-03-20'].partial, true)
  assert.equal(historyPeriods(refreshed, 1, later(1)).find(period => period.start === '2026-03-01')?.completeRecorded, 6)
})

test('failed reads never replace recorded traffic', () => {
  const start = newHistory(demoSnapshot(30, now))
  assert.equal(recordSnapshot(start, { ...demoSnapshot(7, now), accessGranted: false }, 7), start)
  const partial = recordSnapshot(start, { ...demoSnapshot(7, now), unavailableNetworks: ['mobile'] }, 7)
  assert.deepEqual(partial.days, start.days)
})

test('equal-length unavailable-network swaps never replace readable traffic', () => {
  const snapshot = demoSnapshot(30, now)
  const mobileUnavailable = newHistory({ ...snapshot, unavailableNetworks: ['mobile'] })
  const wifiUnavailable = recordSnapshot(mobileUnavailable, {
    ...snapshot,
    unavailableNetworks: ['wifi'],
  }, 30)
  assert.deepEqual(wifiUnavailable.days, mobileUnavailable.days)
})

test('retained uninstalled-app records keep unknown availability across full reads', () => {
  const snapshot = demoSnapshot(30, now)
  const start = newHistory({ ...snapshot, unavailableNetworks: ['mobile'] })
  const removed = snapshot.apps[0].packages
  const later = recordSnapshot(start, {
    ...snapshot,
    unavailableNetworks: [],
    apps: snapshot.apps.filter(app => !app.packages.some(name => removed.includes(name))),
  }, 30)
  for (const date of Object.keys(later.days)) {
    assert.deepEqual(later.days[date].unavailable, ['mobile'])
  }
})

test('uninstalled apps keep their history and reinstalled ones are not counted twice', () => {
  const snapshot = demoSnapshot(30, now)
  const start = newHistory(snapshot)
  const without = recordSnapshot(start, { ...snapshot, apps: snapshot.apps.slice(1) }, 30)
  assert.deepEqual(without.days, start.days)
  const merged = { ...snapshot, apps: snapshot.apps.map((app, index) => index ? app : { ...app, id: 'new-uid', packages: [...app.packages, 'example.second'] }) }
  assert.deepEqual(historyPeriods(recordSnapshot(start, merged, 30), 1, now), historyPeriods(start, 1, now))
})

test('billing cycles state coverage and unknown networks', () => {
  const periods = historyPeriods(newHistory({ ...demoSnapshot(30, now), unavailableNetworks: ['mobile'] }), 10, now)
  assert.deepEqual(periods.map(({ start, end, recorded, length, mobile }) => ({ start, end, recorded, length, mobile })), [
    { start: '2026-03-10', end: '2026-03-20', recorded: 11, length: 11, mobile: null },
    { start: '2026-02-10', end: '2026-03-09', recorded: 19, length: 28, mobile: null },
  ])
  assert.ok(periods[0].wifi! > 0)
})

test('billing cycle comparisons expose complete and partial day totals', () => {
  const snapshot = demoSnapshot(7, now)
  const history = newHistory(snapshot, 7)
  const [period] = historyPeriods(history, 1, now)
  assert.equal(period.recorded, 7)
  assert.equal(period.completeRecorded, 6)
  assert.equal(period.partial, 1)
  assert.equal(period.completeMobile, Object.values(snapshot.apps).reduce((sum, app) =>
    sum + app.days.filter(day => day.date !== '2026-03-20').reduce((total, day) => total + day.mobile, 0), 0))
})

test('damaged history is rejected', () => {
  const good = newHistory(demoSnapshot(7, now))
  const cases = ['{', 'null', JSON.stringify({ ...good, version: 2 }), JSON.stringify({ ...good, days: { nope: good.days['2026-03-20'] } }),
    JSON.stringify({ ...good, days: { '2026-03-20': { partial: false, unavailable: [], apps: { a: [-1, 0] } } } }), JSON.stringify({ ...good, baseline: {} })]
  for (const text of cases) assert.equal(parseHistory(text), null)
})

test('changes list new apps and newly granted sensitive or special access', () => {
  const snapshot = demoSnapshot(7, now)
  const baseline = takeBaseline({ ...snapshot, apps: snapshot.apps.slice(1) })
  const current = { ...snapshot, apps: snapshot.apps.map(app => app.name === 'Mail' ? { ...app, specialAccess: ['device-admin' as const],
    permissions: app.permissions.map(entry => ({ ...entry, granted: true })) } : app) }
  const changes = accessChanges(baseline, current)
  assert.deepEqual(changes.newApps.map(app => app.name), ['Streamline'])
  assert.deepEqual(changes.newGrants.map(entry => [entry.app.name, entry.labels]), [['Mail', ['Read calendar events', 'Camera', 'Device admin']]])
  const unknown = accessChanges({ ...baseline, unknownSpecial: ['device-admin'] }, current)
  assert.deepEqual(unknown.newGrants[0].labels, ['Read calendar events', 'Camera'])
  assert.equal(accessChanges(demoHistory(now).baseline, demoSnapshot(7, now)).newApps[0].name, 'Music')
})

test('newly readable special access refreshes the visible package baseline', () => {
  const snapshot = demoSnapshot(7, now)
  const mail = snapshot.apps.find(app => app.name === 'Mail')!
  const baseline = takeBaseline({ ...snapshot, unavailableSpecialAccess: ['device-admin'] })
  const current = {
    ...snapshot,
    unavailableSpecialAccess: [],
    apps: snapshot.apps.map(app => app.id === mail.id ? { ...app, specialAccess: ['device-admin' as const] } : app),
  }
  const changes = accessChanges(baseline, current)
  assert.deepEqual(changes.newGrants, [])
  assert.deepEqual(changes.refreshedBaseline?.unknownSpecial, [])
  assert.ok(changes.refreshedBaseline?.apps[keyFor(mail)]?.includes('device-admin'))
})

test('newly readable access stays unknown for baseline packages that are absent', () => {
  const snapshot = demoSnapshot(7, now)
  const absent = snapshot.apps.at(-1)!
  const baseline = takeBaseline({ ...snapshot, unavailableSpecialAccess: ['device-admin'] })
  const availableWithoutAbsent = {
    ...snapshot,
    unavailableSpecialAccess: [],
    apps: snapshot.apps.slice(0, -1),
  }
  const first = accessChanges(baseline, availableWithoutAbsent).refreshedBaseline!
  assert.deepEqual(first.unknownSpecialApps?.[absent.packages[0]], ['device-admin'])
  const returnedWithExistingGrant = {
    ...snapshot,
    apps: snapshot.apps.map(app => app.id === absent.id ? { ...app, specialAccess: ['device-admin' as const] } : app),
  }
  const existingGrant = accessChanges(first, returnedWithExistingGrant)
  assert.deepEqual(existingGrant.newGrants, [])
  assert.ok(existingGrant.refreshedBaseline?.apps[absent.packages[0]]?.includes('device-admin'))

  const returnedWithoutGrant = accessChanges(first, snapshot)
  assert.deepEqual(returnedWithoutGrant.newGrants, [])
  assert.equal(returnedWithoutGrant.refreshedBaseline?.unknownSpecialApps?.[absent.packages[0]], undefined)
  const returnedWithGrant = {
    ...snapshot,
    apps: snapshot.apps.map(app => app.id === absent.id ? { ...app, specialAccess: ['device-admin' as const] } : app),
  }
  assert.deepEqual(accessChanges(returnedWithoutGrant.refreshedBaseline!, returnedWithGrant)
    .newGrants.map(entry => entry.labels), [['Device admin']])
})

const keyFor = (app: { packages: string[] }) => app.packages.join(',')

test('background spikes need a doubling of at least 50 MB on networks measured both times', () => {
  const { apps } = demoSnapshot(7, now)
  const read = (wifi: number, mobile: number, unavailableNetworks: UsageRead['unavailableNetworks'] = []): UsageRead => ({ accessGranted: true, unavailableNetworks,
    apps: [{ id: apps[0].id, wifi, mobile, wifiSent: 0, mobileSent: 0, wifiBackground: wifi, mobileBackground: mobile, wifiBackgroundSent: 0, mobileBackgroundSent: 0 }] })
  const MB = 1024 ** 2
  assert.equal(backgroundSpikes(apps, read(10 * MB, 0), read(70 * MB, 0))?.length, 1)
  assert.equal(backgroundSpikes(apps, read(10 * MB, 0), read(50 * MB, 0))?.length, 0)
  assert.equal(backgroundSpikes(apps, read(100 * MB, 0), read(190 * MB, 0))?.length, 0)
  assert.equal(backgroundSpikes(apps, read(0, 0, ['mobile']), read(0, 90 * MB))?.length, 0)
  assert.equal(backgroundSpikes(apps, read(0, 0, ['mobile']), read(0, 0, ['wifi'])), null)
})
