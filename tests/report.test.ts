import assert from 'node:assert/strict'
import { test } from 'node:test'
import { newHistory } from '../src/history.ts'
import { accuracyCaveats } from '../src/plan.ts'
import { historyReport, reportTotals, snapshotReport, toCsv, toJson } from '../src/report.ts'
import { demoSnapshot, total } from '../src/traffic.ts'

const now = new Date('2026-03-20T12:00:00Z')

test('every export embeds its caveats and labels sample data', () => {
  const report = snapshotReport(demoSnapshot(7, now), 7, true)
  const csv = toCsv(report)
  for (const caveat of accuracyCaveats) {
    assert.ok(csv.replaceAll('"', '').includes(`# ${caveat}`))
    assert.ok(JSON.parse(toJson(report)).caveats.includes(caveat))
  }
  assert.match(csv, /SAMPLE DATA/)
  assert.equal(JSON.parse(toJson(report)).source, 'sample')
  assert.equal(report.rows.length, 42)
  assert.doesNotMatch(toCsv(snapshotReport(demoSnapshot(7, now), 7, false)), /SAMPLE DATA/)
})

test('unknown traffic is blank or null, never zero', () => {
  const snapshot = { ...demoSnapshot(7, now), unavailableNetworks: ['mobile' as const], backgroundAvailable: false }
  const report = snapshotReport(snapshot, 7, false)
  assert.equal(report.rows[0].mobile, null)
  assert.equal(report.rows[0].wifiBackground, null)
  assert.match(toCsv(report).split('\r\n').at(-2)!, /^2026-03-20,Mail,example\.demo\.mail,\d+,,\d+,,,$/)
  assert.equal(reportTotals(report)[0].mobile, null)
  assert.equal(reportTotals(report)[0].wifi, total(snapshot.apps[0].days, 'wifi'))
})

test('CSV quotes text and neutralizes spreadsheet formulas in app names', () => {
  const snapshot = demoSnapshot(7, now)
  snapshot.apps = ['=HYPERLINK("http://x","y")', ' @cmd', 'A, "B"'].map((name, index) => ({ ...snapshot.apps[index], name }))
  const csv = toCsv(snapshotReport(snapshot, 7, false))
  assert.ok(csv.includes(`"'=HYPERLINK(""http://x"",""y"")"`))
  assert.ok(csv.includes(",' @cmd,"))
  assert.ok(csv.includes('"A, ""B"""'))
})

test('history exports name missing and partly recorded days', () => {
  const history = newHistory(demoSnapshot(30, now))
  delete history.days['2026-03-10']
  const report = historyReport(history, false, now)
  assert.equal(report.rows.length, 29 * 6)
  assert.ok(report.caveats.some(caveat => caveat.startsWith('1 day in this range was never recorded')))
  assert.ok(report.caveats.includes('Partly recorded days: 2026-03-20.'))
  assert.equal(report.coverage.find(day => day.date === '2026-03-20')?.wifi, 'recorded')
  assert.deepEqual(report.missingRanges, [{ from: '2026-03-10', to: '2026-03-10' }])
  assert.match(toCsv(report), /# Missing range: 2026-03-10 to 2026-03-10/)
})

test('unavailable day without app rows still exports coverage and unknown totals', () => {
  const history = newHistory(demoSnapshot(7, now))
  history.days['2026-03-18'] = { partial: false, unavailable: ['mobile'], apps: {} }
  const report = historyReport(history, false, now)
  const coverage = report.coverage.find(day => day.date === '2026-03-18')
  assert.deepEqual(coverage, { date: '2026-03-18', wifi: 'recorded', mobile: 'unknown' })
  assert.equal(report.rows.some(row => row.date === '2026-03-18'), false)
  assert.match(toCsv(report), /# Coverage 2026-03-18: wifi=recorded; mobile=unknown/)
  assert.equal(JSON.parse(toJson(report)).coverage.find((day: { date: string }) => day.date === '2026-03-18').mobile, 'unknown')
  assert.equal(reportTotals(report)[0].mobile, null)
})

test('history coverage is bounded to retained date range', () => {
  const history = {
    version: 1 as const,
    names: {},
    baseline: { takenAt: '2026-03-20T12:00:00Z', unknownSpecial: [], apps: {} },
    days: {
      '0001-01-01': { partial: false, unavailable: [], apps: {} },
      '9999-12-31': { partial: false, unavailable: [], apps: {} },
    },
  }
  const report = historyReport(history, false, now)
  assert.equal(report.coverage.length, 2)
  assert.equal(report.missingRanges.length, 1)
  assert.equal(report.missingRanges[0].from, '0001-01-02')
  assert.equal(report.missingRanges[0].to, '9999-12-30')
})
