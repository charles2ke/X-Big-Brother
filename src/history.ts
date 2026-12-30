import { allowedSpecialAccess, permissionCategory } from './permissions.ts'
import type { SpecialAccessId } from './permissions.ts'
import { cycleOfDate } from './plan.ts'
import type { UsageRead } from './snapshot.ts'
import { dayKeys, demoSnapshot } from './traffic.ts'
import type { AppUsage, Snapshot } from './traffic.ts'

type Transport = 'wifi' | 'mobile'
export interface HistoryDay {
  /** The day was still running when it was last read. */
  partial: boolean
  unavailable: Transport[]
  /** [Wi-Fi, mobile] received + sent bytes per app key; app groups without traffic are omitted. */
  apps: Record<string, [number, number]>
}
/** What was installed and allowed when the user last reviewed changes. */
export interface Baseline {
  takenAt: string
  unknownSpecial: string[]
  apps: Record<string, string[]>
  /** Special access still unknown for packages that were absent when it became readable. */
  unknownSpecialApps?: Record<string, string[]>
}
export interface History {
  version: 1
  names: Record<string, string>
  days: Record<string, HistoryDay>
  baseline: Baseline
}

const DAY = 86_400_000
/** About 13 months, so a billing cycle can be compared with the same one a year earlier. */
export const HISTORY_DAYS = 400

// UIDs are reassigned after a reinstall, so history identifies an app group by its packages.
const keyOf = (app: AppUsage) => app.packages.join(',')
/** Runtime permissions and special access that count as sensitive, by display label. */
const sensitiveGrants = (app: AppUsage) => [
  ...app.permissions.filter(entry => entry.granted && permissionCategory(entry.id)).map(entry => entry.id),
  ...app.specialAccess,
]

export function takeBaseline(snapshot: Snapshot): Baseline {
  return {
    takenAt: snapshot.generatedAt,
    unknownSpecial: [...snapshot.unavailableSpecialAccess],
    apps: Object.fromEntries(snapshot.apps.map(app => [keyOf(app), sensitiveGrants(app)])),
  }
}

export const newHistory = (snapshot: Snapshot, period: 7 | 30 = 30): History =>
  recordSnapshot({ version: 1, names: {}, days: {}, baseline: takeBaseline(snapshot) }, snapshot, period)

/** Whether any of the 30 days Android was asked for is missing or was only partly read. */
export function hasGaps(history: History, now = new Date()): boolean {
  return dayKeys(30, now).slice(0, -1).some(date => !history.days[date] || history.days[date].partial)
}

/** Merges a snapshot covering `period` days. Unreadable traffic never replaces what was recorded. */
export function recordSnapshot(history: History, snapshot: Snapshot, period: 7 | 30): History {
  if (!snapshot.accessGranted) return history
  const dates = dayKeys(period, new Date(snapshot.generatedAt))
  const today = dates.at(-1)!
  const cutoff = new Date(Date.parse(`${today}T00:00:00Z`) - (HISTORY_DAYS - 1) * DAY).toISOString().slice(0, 10)
  const days = Object.fromEntries(Object.entries(history.days).filter(([date]) => date >= cutoff))
  const names = { ...history.names }
  const visible = new Set(snapshot.apps.flatMap(app => app.packages))
  const removed = (key: string) => !key.split(',').some(name => visible.has(name))
  const replaced = new Set<string>()
  for (const date of dates) {
    const old = days[date]
    // A newly unavailable network must not replace previously readable traffic.
    if (old && snapshot.unavailableNetworks.some(kind => !old.unavailable.includes(kind))) continue
    replaced.add(date)
    const retained = Object.fromEntries(Object.entries(old?.apps ?? {}).filter(([key]) => removed(key)))
    days[date] = {
      partial: date === today || (old?.partial === true && Object.keys(retained).length > 0),
      unavailable: Object.keys(old?.apps ?? {}).some(removed)
        ? [...new Set([...(old?.unavailable ?? []), ...snapshot.unavailableNetworks])]
        : [...snapshot.unavailableNetworks],
      // Android drops uninstalled apps from its inventory; keep what was recorded for them.
      apps: retained,
    }
  }
  for (const app of snapshot.apps) {
    const key = keyOf(app)
    names[key] = app.name
    for (const day of app.days) {
      if (replaced.has(day.date) && day.wifi + day.mobile > 0) days[day.date].apps[key] = [day.wifi, day.mobile]
    }
  }
  const used = new Set(Object.values(days).flatMap(day => Object.keys(day.apps)))
  return {
    ...history,
    days,
    names: Object.fromEntries(Object.entries(names).filter(([key]) => used.has(key))),
  }
}

export interface HistoryPeriod {
  /** First and last UTC date; the running cycle ends today. */
  start: string
  end: string
  recorded: number
  length: number
  completeRecorded: number
  partial: number
  /** Totals over recorded days, or null when any of them lacks that network. */
  wifi: number | null
  mobile: number | null
  /** Totals over complete days, or null when any complete day lacks that network. */
  completeWifi: number | null
  completeMobile: number | null
}

/** Recorded totals per billing cycle, newest first. */
export function historyPeriods(history: History, resetDay: number, now = new Date()): HistoryPeriod[] {
  const today = now.toISOString().slice(0, 10)
  const cycles = new Map<string, string[]>()
  for (const date of Object.keys(history.days).sort()) {
    const start = cycleOfDate(date, resetDay)
    cycles.set(start, [...cycles.get(start) ?? [], date])
  }
  return [...cycles].map(([start, dates]) => {
    let last = Date.parse(`${start}T00:00:00Z`)
    while (cycleOfDate(new Date(last + DAY).toISOString().slice(0, 10), resetDay) === start) last += DAY
    const end = [new Date(last).toISOString().slice(0, 10), today].sort()[0]
    const completeDates = dates.filter(date => !history.days[date].partial)
    const sum = (kind: Transport, selected: string[]) => selected.some(date => history.days[date].unavailable.includes(kind)) ? null
      : selected.reduce((all, date) => Object.values(history.days[date].apps)
        .reduce((day, bytes) => day + bytes[kind === 'wifi' ? 0 : 1], all), 0)
    return { start, end, recorded: dates.length, completeRecorded: completeDates.length,
      partial: dates.length - completeDates.length,
      wifi: sum('wifi', dates), mobile: sum('mobile', dates),
      completeWifi: sum('wifi', completeDates), completeMobile: sum('mobile', completeDates),
      length: Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / DAY) + 1 }
  }).reverse()
}

export interface AccessChanges {
  newApps: AppUsage[]
  newGrants: { app: AppUsage; labels: string[] }[]
  /** Baseline update when a previously unread special-access kind becomes readable. */
  refreshedBaseline: Baseline | null
}

/** Apps and sensitive access that were absent from the baseline. */
export function accessChanges(baseline: Baseline, snapshot: Snapshot): AccessChanges {
  const unavailable = new Set<string>(snapshot.unavailableSpecialAccess)
  const currentByPackage = new Map(snapshot.apps.flatMap(app => app.packages.map(name => [name, app] as const)))
  const unknownSpecialApps: Record<string, string[]> = Object.fromEntries(Object.entries(baseline.unknownSpecialApps ?? {}))
  const globalAvailable = baseline.unknownSpecial.filter(id => !unavailable.has(id))
  const refreshedApps: Record<string, string[]> = {}
  let refreshed = globalAvailable.length > 0
  for (const [key, grants] of Object.entries(baseline.apps)) {
    for (const name of key.split(',')) {
      const current = currentByPackage.get(name)
      const unresolved = unknownSpecialApps[name] ?? []
      const resolve = current ? unresolved.filter(id => !unavailable.has(id)) : []
      const refreshIds = [...new Set([...(current ? globalAvailable : []), ...resolve])]
      if (!current && globalAvailable.length > 0) {
        unknownSpecialApps[name] = [...new Set([...unresolved, ...globalAvailable])]
      } else if (resolve.length > 0) {
        unknownSpecialApps[name] = unresolved.filter(id => !resolve.includes(id))
        if (unknownSpecialApps[name].length === 0) delete unknownSpecialApps[name]
      }
      if (resolve.length > 0) refreshed = true
      refreshedApps[name] = refreshIds.length === 0 ? grants
        : [...grants.filter(id => !refreshIds.includes(id)),
          ...refreshIds.filter(id => current!.specialAccess.includes(id as SpecialAccessId))]
    }
  }
  const refreshedBaseline: Baseline | null = !refreshed ? null : {
    ...baseline,
    unknownSpecial: baseline.unknownSpecial.filter(id => unavailable.has(id)),
    unknownSpecialApps,
    apps: refreshedApps,
  }
  const effectiveBaseline = refreshedBaseline ?? baseline
  const known = new Map<string, Set<string>>()
  for (const [key, grants] of Object.entries(effectiveBaseline.apps)) {
    for (const name of key.split(',')) known.set(name, new Set(grants))
  }
  const result: AccessChanges = { newApps: [], newGrants: [], refreshedBaseline }
  for (const app of snapshot.apps) {
    const before = app.packages.map(name => known.get(name)).filter(grants => grants !== undefined)
    if (before.length === 0) { result.newApps.push(app); continue }
    // Access that could not be read for the baseline may have been there all along.
    const added = (id: string) => !effectiveBaseline.unknownSpecial.includes(id)
      && !app.packages.some(name => effectiveBaseline.unknownSpecialApps?.[name]?.includes(id))
      && !before.some(grants => grants.has(id))
    const labels = [
      ...app.permissions.filter(entry => entry.granted && permissionCategory(entry.id) && added(entry.id)).map(entry => entry.label),
      ...allowedSpecialAccess(app).filter(entry => added(entry.id)).map(entry => entry.label),
    ]
    if (labels.length > 0) result.newGrants.push({ app, labels })
  }
  return result
}

const SPIKE_BYTES = 50 * 1024 ** 2
export interface Spike { app: AppUsage; before: number; after: number }

/**
 * App groups whose background traffic at least doubled, by 50 MB or more, between two periods of equal length.
 * Null when neither network was measured in both.
 */
export function backgroundSpikes(apps: AppUsage[], prior: UsageRead, recent: UsageRead): Spike[] | null {
  const kinds = (['wifi', 'mobile'] as const).filter(kind => ![prior, recent].some(read =>
    !read.accessGranted || read.unavailableNetworks.includes(kind)))
  if (kinds.length === 0) return null
  const background = (read: UsageRead) => new Map(read.apps.map(app =>
    [app.id, kinds.reduce((sum, kind) => sum + app[`${kind}Background`], 0)]))
  const [before, after] = [background(prior), background(recent)]
  return apps.map(app => ({ app, before: before.get(app.id) ?? 0, after: after.get(app.id) ?? 0 }))
    .filter(entry => entry.after >= entry.before * 2 && entry.after - entry.before >= SPIKE_BYTES)
    .sort((a, b) => (b.after - b.before) - (a.after - a.before))
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const isStrings = (value: unknown): value is string[] => Array.isArray(value) && value.every(entry => typeof entry === 'string')
const isBytes = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0

/** Returns stored history, or null when it is damaged. */
export function parseHistory(text: string): History | null {
  let raw: unknown
  try { raw = JSON.parse(text) } catch { return null }
  if (!isRecord(raw) || raw.version !== 1 || !isRecord(raw.names) || !isRecord(raw.days) || !isRecord(raw.baseline)) return null
  const { baseline } = raw
  const isCounterMap = (value: unknown) => isRecord(value)
    && Object.values(value).every(bytes => Array.isArray(bytes) && bytes.length === 2 && bytes.every(isBytes))
  const valid = Object.values(raw.names).every(name => typeof name === 'string')
    && Object.entries(raw.days).every(([date, day]) => /^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(Date.parse(date))
      && isRecord(day) && typeof day.partial === 'boolean' && isStrings(day.unavailable) && isRecord(day.apps)
      && isCounterMap(day.apps))
    && typeof baseline.takenAt === 'string' && !Number.isNaN(Date.parse(baseline.takenAt))
    && isStrings(baseline.unknownSpecial) && isRecord(baseline.apps) && Object.values(baseline.apps).every(isStrings)
    && (baseline.unknownSpecialApps === undefined || (isRecord(baseline.unknownSpecialApps)
      && Object.values(baseline.unknownSpecialApps).every(isStrings)))
  return valid ? raw as unknown as History : null
}

/** Three months of fictional records with a few changes to review. Never stored. */
export function demoHistory(now = new Date()): History {
  const at = (daysAgo: number) => demoSnapshot(30, new Date(now.getTime() - daysAgo * DAY))
  const current = at(0)
  const earlier = { ...current, generatedAt: at(7).generatedAt, apps: current.apps.filter(app => app.name !== 'Music')
    .map(app => app.name === 'Web Browser' ? { ...app, specialAccess: [] } : app) }
  return [60, 30, 0].reduce((history, daysAgo) => recordSnapshot(history, at(daysAgo), 30),
    { version: 1, names: {}, days: {}, baseline: takeBaseline(earlier) } as History)
}
