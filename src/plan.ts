import type { UsageRead } from './snapshot.ts'
import { demoSnapshot, total } from './traffic.ts'
import type { AppUsage, Counters } from './traffic.ts'

export interface Plan {
  allowanceBytes: number
  /** Day of the month the carrier resets usage; months without that day reset on their last day. */
  resetDay: number
  /** Percentages of the allowance to warn at, ascending. */
  thresholds: number[]
  /** Packages the carrier does not count (zero-rated) or the user wants left out. */
  excluded: string[]
  notify: boolean
}

export const thresholdChoices = [50, 75, 90, 100] as const
export const GIGABYTE = 1024 ** 3

/** Shown wherever totals are exported or compared with an allowance. */
export const accuracyCaveats = [
  'Estimates from Android network statistics, not carrier billing records.',
  'Covers visible launcher apps in this Android profile only, not hidden or system apps, removed apps, other profiles, or tethering.',
  'Statistics can lag and are rounded to reporting buckets, so recent traffic may be missing.',
]

/** Year, month index and day of the cycle that contains the given calendar day. */
function cycleParts(year: number, month: number, day: number, resetDay: number): [number, number, number] {
  const reset = (y: number, m: number) => Math.min(resetDay, new Date(Date.UTC(y, m + 1, 0)).getUTCDate())
  if (day >= reset(year, month)) return [year, month, reset(year, month)]
  const previous = new Date(Date.UTC(year, month - 1, 1))
  return [previous.getUTCFullYear(), previous.getUTCMonth(), reset(previous.getUTCFullYear(), previous.getUTCMonth())]
}

/** Local midnight at which the current billing cycle started, and at which the next one starts. */
export function currentCycle(now: Date, resetDay: number): { start: Date; end: Date } {
  const [year, month, day] = cycleParts(now.getFullYear(), now.getMonth(), now.getDate(), resetDay)
  const nextMonthDays = new Date(year, month + 2, 0).getDate()
  return { start: new Date(year, month, day), end: new Date(year, month + 1, Math.min(resetDay, nextMonthDays)) }
}

/** First UTC date (YYYY-MM-DD) of the cycle that contains a UTC date. */
export function cycleOfDate(date: string, resetDay: number): string {
  const [year, month, day] = date.split('-').map(Number)
  return new Date(Date.UTC(...cycleParts(year, month - 1, day, resetDay))).toISOString().slice(0, 10)
}

export const isExcluded = (app: AppUsage, plan: Pick<Plan, 'excluded'>) =>
  app.packages.some(name => plan.excluded.includes(name))

/** Mobile bytes counted towards the plan, or null when mobile statistics are unknown. */
export function planBytes(apps: AppUsage[], usage: UsageRead, plan: Pick<Plan, 'excluded'>): number | null {
  if (!usage.accessGranted || usage.unavailableNetworks.includes('mobile')) return null
  const excluded = new Set(apps.filter(app => isExcluded(app, plan)).map(app => app.id))
  return usage.apps.reduce((sum, app) => excluded.has(app.id) ? sum : sum + app.mobile, 0)
}

/** Highest warning threshold reached, or null. */
export function reachedThreshold(used: number, plan: Plan): number | null {
  return plan.thresholds.filter(threshold => used >= plan.allowanceBytes * threshold / 100).at(-1) ?? null
}

/** Sample period totals for the fictional demo apps. */
export function demoUsage(start: Date, end: Date, now = new Date()): UsageRead {
  const from = start.toISOString().slice(0, 10)
  const to = end.toISOString().slice(0, 10)
  const keys = ['wifi', 'mobile', 'wifiSent', 'mobileSent',
    'wifiBackground', 'mobileBackground', 'wifiBackgroundSent', 'mobileBackgroundSent'] as const
  return { accessGranted: true, unavailableNetworks: [], apps: demoSnapshot(30, now).apps.map(app => {
    const days = app.days.filter(day => day.date >= from && day.date <= to)
    return { id: app.id, ...Object.fromEntries(keys.map(key => [key, days.reduce((sum, day) => sum + day[key], 0)])) as unknown as Counters }
  }).filter(app => total([{ date: from, ...app }], 'all') > 0) }
}

/** Returns a stored plan, or null when there is none or it is damaged. */
export function parsePlan(text: string | null): Plan | null {
  let raw: Partial<Plan> | null
  try { raw = JSON.parse(text ?? 'null') as Partial<Plan> | null } catch { return null }
  const valid = raw !== null && typeof raw === 'object'
    && Number.isSafeInteger(raw.allowanceBytes) && raw.allowanceBytes! > 0
    && Number.isInteger(raw.resetDay) && raw.resetDay! >= 1 && raw.resetDay! <= 31
    && Array.isArray(raw.thresholds) && raw.thresholds.every(entry => (thresholdChoices as readonly number[]).includes(entry))
    && Array.isArray(raw.excluded) && raw.excluded.every(entry => typeof entry === 'string')
    && typeof raw.notify === 'boolean'
  return valid ? { ...raw, thresholds: [...raw!.thresholds!].sort((a, b) => a - b) } as Plan : null
}
