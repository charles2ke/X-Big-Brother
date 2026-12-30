/** Default-network kinds an app is blocked on, not per-app transport routes. Roaming applies to mobile data while Android reports roaming. */
export type BlockKind = 'wifi' | 'mobile' | 'roaming'
export type BlockRules = Record<string, BlockKind[]>
export const blockKinds: readonly [BlockKind, string][] = [['wifi', 'Wi-Fi'], ['mobile', 'Mobile'], ['roaming', 'Roaming only']]

export interface BlockingState {
  enabled: boolean
  /** Rules by package name. They are kept while blocking is off. */
  rules: BlockRules
  /** Why Android stopped blocking, when the user did not turn it off. Apps are then not blocked. */
  stopped: 'revoked' | 'failed' | null
}
export const noBlocking: BlockingState = { enabled: false, rules: {}, stopped: null }

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Validates untrusted bridge data, so blocking is never shown as on unless Android says so. */
export function parseBlocking(value: unknown): BlockingState {
  if (!isRecord(value) || typeof value.enabled !== 'boolean' || !isRecord(value.rules)) throw new Error('Unexpected blocking state')
  const rules: BlockRules = {}
  for (const [name, kinds] of Object.entries(value.rules)) {
    if (!Array.isArray(kinds)) throw new Error('Unexpected blocking rules')
    const known = blockKinds.map(([kind]) => kind).filter(kind => kinds.includes(kind))
    if (known.length > 0) rules[name] = known
  }
  return { enabled: value.enabled, rules, stopped: value.stopped === 'revoked' || value.stopped === 'failed' ? value.stopped : null }
}

/** Adds or removes one rule for every package of an app group, which share one Android UID. */
export function toggleRule(rules: BlockRules, packages: string[], kind: BlockKind): BlockRules {
  const on = !packages.some(name => rules[name]?.includes(kind))
  const next = { ...rules }
  for (const name of packages) {
    const kinds = (next[name] ?? []).filter(entry => entry !== kind)
    if (on) kinds.push(kind)
    if (kinds.length > 0) next[name] = kinds
    else delete next[name]
  }
  return next
}
