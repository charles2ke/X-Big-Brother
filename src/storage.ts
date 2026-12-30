import { parseHistory } from './history.ts'
import type { History } from './history.ts'
import { parsePlan } from './plan.ts'
import type { Plan } from './plan.ts'

// Everything this app keeps in the WebView. Nothing is written until the user turns a feature on.
const HISTORY = 'xbb.history'
const PLAN = 'xbb.plan'

function read(key: string): string | null {
  try { return localStorage.getItem(key) } catch { return null }
}
function write(key: string, value: unknown): boolean {
  try { localStorage.setItem(key, JSON.stringify(value)); return true } catch { return false }
}

/** Stored history; `damaged` data is left in place until the user deletes it. */
export function loadHistory(): { history: History | null; damaged: boolean } {
  const text = read(HISTORY)
  const history = text === null ? null : parseHistory(text)
  return { history, damaged: text !== null && history === null }
}
/** Returns false when storage is full or blocked. */
export const saveHistory = (history: History) => write(HISTORY, history)
export const loadPlan = () => parsePlan(read(PLAN))
export const savePlan = (plan: Plan) => write(PLAN, plan)
export function removeStored(what: 'history' | 'plan' | 'all'): { history?: boolean; plan?: boolean } {
  const result: { history?: boolean; plan?: boolean } = {}
  if (what !== 'plan') {
    try { localStorage.removeItem(HISTORY); result.history = true } catch { result.history = false }
  }
  if (what !== 'history') {
    try { localStorage.removeItem(PLAN); result.plan = true } catch { result.plan = false }
  }
  return result
}
