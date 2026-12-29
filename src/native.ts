import { Capacitor, registerPlugin } from '@capacitor/core'
import type { BlockRules } from './blocking'
import type { SpecialAccessId } from './permissions'
import type { Plan } from './plan'
import type { Period } from './traffic'

interface TrafficPlugin {
  /** Untrusted bridge data; validate it with parseSnapshot before use. */
  getSnapshot(options: { days: Period }): Promise<unknown>
  /** Untrusted per-app totals between two epoch-millisecond times; validate them with parseUsage. */
  getUsage(options: { start: number; end: number }): Promise<unknown>
  openUsageSettings(): Promise<void>
  openSpecialAccessSettings(options: { access: SpecialAccessId }): Promise<void>
  /** Copies the plan to native storage for background alerts, asking for notification permission if they are on. */
  savePlan(options: Plan): Promise<{ notifications: boolean }>
  getAlertStatus(): Promise<{ notifications: boolean }>
  /** Untrusted blocking state; validate it with parseBlocking. */
  getBlocking(): Promise<unknown>
  /** Stores the rules and starts or stops blocking. Resolves with the resulting state, like getBlocking. */
  setBlocking(options: { enabled: boolean; rules: BlockRules }): Promise<unknown>
  shareReport(options: { filename: string; mimeType: string; content: string }): Promise<void>
  printReport(): Promise<void>
  /** Stops blocking and alerts, and deletes everything the native side stored. */
  clearLocalData(): Promise<void>
  openAppSettings(options: { packageName: string }): Promise<void>
}

export const platform = Capacitor.getPlatform()
export const TrafficMonitor = registerPlugin<TrafficPlugin>('TrafficMonitor')
export const DeviceSettings = registerPlugin<{ openAppSettings(): Promise<void> }>('DeviceSettings')
