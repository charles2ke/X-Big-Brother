import type { History } from './history.ts'
import { accuracyCaveats } from './plan.ts'
import { dayKeys } from './traffic.ts'
import type { Period, Snapshot } from './traffic.ts'

/** Null bytes are unknown (not measured or not recorded), never zero. */
export interface ReportRow {
  date: string
  app: string
  packages: string[]
  wifi: number | null
  mobile: number | null
  wifiSent: number | null
  mobileSent: number | null
  wifiBackground: number | null
  mobileBackground: number | null
}
export interface Report {
  title: string
  source: 'device' | 'sample'
  generatedAt: string
  from: string
  to: string
  caveats: string[]
  rows: ReportRow[]
}

const sampleCaveat = 'SAMPLE DATA: fictional apps, not measurements from a device.'
const common = [...accuracyCaveats, 'Dates are UTC days. App and day combinations without rows had no recorded traffic.']

export function snapshotReport(snapshot: Snapshot, period: Period, demo: boolean): Report {
  const dates = dayKeys(period, new Date(snapshot.generatedAt))
  const known = (kind: 'wifi' | 'mobile', bytes: number) => snapshot.unavailableNetworks.includes(kind) ? null : bytes
  const split = (kind: 'wifi' | 'mobile', bytes: number) => snapshot.backgroundAvailable ? known(kind, bytes) : null
  return {
    title: `App traffic, last ${period} days`,
    source: demo ? 'sample' : 'device',
    generatedAt: snapshot.generatedAt,
    from: dates[0],
    to: dates.at(-1)!,
    caveats: [...demo ? [sampleCaveat] : [], ...common, `${dates.at(-1)} was still in progress.`,
      ...snapshot.unavailableNetworks.map(kind => `${kind === 'wifi' ? 'Wi-Fi' : 'Mobile'} statistics were unavailable; those values are unknown, not zero.`)],
    rows: snapshot.apps.flatMap(app => app.days.filter(day => dates.includes(day.date) && day.wifi + day.mobile > 0).map(day => ({
      date: day.date, app: app.name, packages: app.packages,
      wifi: known('wifi', day.wifi), mobile: known('mobile', day.mobile),
      wifiSent: known('wifi', day.wifiSent), mobileSent: known('mobile', day.mobileSent),
      wifiBackground: split('wifi', day.wifiBackground), mobileBackground: split('mobile', day.mobileBackground),
    }))),
  }
}

export function historyReport(history: History, demo: boolean, now = new Date()): Report {
  const dates = Object.keys(history.days).sort()
  const partial = dates.filter(date => history.days[date].partial)
  const from = dates[0] ?? now.toISOString().slice(0, 10)
  const to = dates.at(-1) ?? from
  const missing = Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1 - Math.max(1, dates.length)
  return {
    title: 'Recorded app traffic history',
    source: demo ? 'sample' : 'device',
    generatedAt: now.toISOString(),
    from,
    to,
    caveats: [...demo ? [sampleCaveat] : [], ...common, 'History keeps received + sent totals only; other columns are empty.',
      ...missing > 0 ? [`${missing === 1 ? '1 day in this range was' : `${missing} days in this range were`} never recorded and ${missing === 1 ? 'is' : 'are'} missing.`] : [],
      ...partial.length > 0 ? [`Partly recorded days: ${partial.join(', ')}.`] : []],
    rows: dates.flatMap(date => Object.entries(history.days[date].apps).map(([key, [wifi, mobile]]) => ({
      date, app: history.names[key] ?? key, packages: key.split(','),
      wifi: history.days[date].unavailable.includes('wifi') ? null : wifi,
      mobile: history.days[date].unavailable.includes('mobile') ? null : mobile,
      wifiSent: null, mobileSent: null, wifiBackground: null, mobileBackground: null,
    }))),
  }
}

// App names are chosen by app developers, so text that a spreadsheet would run as a formula is neutralized.
function cell(value: string | number | null): string {
  if (typeof value !== 'string') return value === null ? '' : String(value)
  const safe = /^[\s]*[=+\-@]/.test(value) || /^[\t\r]/.test(value) ? `'${value}` : value
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe
}

const fields = ['wifi', 'mobile', 'wifiSent', 'mobileSent', 'wifiBackground', 'mobileBackground'] as const

export function toCsv(report: Report): string {
  const lines = [
    [`# X Big Brother: ${report.title}`],
    [`# Source: ${report.source}; generated ${report.generatedAt}; ${report.from} to ${report.to}`],
    ...report.caveats.map(caveat => [`# ${caveat}`]),
    ['date_utc', 'app', 'packages', 'wifi_bytes', 'mobile_bytes', 'wifi_sent_bytes', 'mobile_sent_bytes',
      'wifi_background_bytes', 'mobile_background_bytes'],
    ...report.rows.map(row => [row.date, row.app, row.packages.join(' '), ...fields.map(field => row[field])]),
  ]
  return `${lines.map(line => line.map(cell).join(',')).join('\r\n')}\r\n`
}

export const toJson = (report: Report) => `${JSON.stringify({ format: 'x-big-brother-report', version: 1, ...report }, null, 2)}\n`

/** Totals per app group for the printable summary, highest first. */
export function reportTotals(report: Report): { app: string; wifi: number | null; mobile: number | null }[] {
  const totals = new Map<string, { app: string; wifi: number | null; mobile: number | null }>()
  const add = (sum: number | null, bytes: number | null) => sum === null || bytes === null ? null : sum + bytes
  for (const row of report.rows) {
    const key = row.packages.join(',')
    const sum = totals.get(key) ?? { app: row.app, wifi: 0, mobile: 0 }
    totals.set(key, { app: row.app, wifi: add(sum.wifi, row.wifi), mobile: add(sum.mobile, row.mobile) })
  }
  const size = (entry: { wifi: number | null; mobile: number | null }) => (entry.wifi ?? 0) + (entry.mobile ?? 0)
  return [...totals.values()].sort((a, b) => size(b) - size(a))
}
