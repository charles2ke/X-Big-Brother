import { useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { blockKinds, noBlocking, parseBlocking, toggleRule } from './blocking'
import type { BlockingState } from './blocking'
import { accessChanges, backgroundSpikes, demoHistory, historyPeriods, newHistory, takeBaseline } from './history'
import type { History, HistoryPeriod } from './history'
import { platform, TrafficMonitor } from './native'
import { accuracyCaveats, currentCycle, demoUsage, GIGABYTE, isExcluded, planBytes, reachedThreshold, thresholdChoices } from './plan'
import type { Plan } from './plan'
import { historyReport, reportTotals, snapshotReport, toCsv, toJson } from './report'
import type { Report } from './report'
import { parseUsage } from './snapshot'
import type { UsageRead } from './snapshot'
import { loadPlan, removeStored, saveHistory, savePlan } from './storage'
import { bytesLabel } from './traffic'
import type { AppUsage, Period, Snapshot } from './traffic'

/** History as last loaded or saved. `failed` means the latest version could not be written. */
export interface StoredHistory { history: History | null; damaged: boolean; failed: boolean }

const DAY = 86_400_000
const BLOCKING_POLL_MS = 5_000
const OWN_PACKAGE = 'ke.charles.xbigbrother'
const demoPlan: Plan = { allowanceBytes: 2 * GIGABYTE, resetDay: 1, thresholds: [75, 90, 100], excluded: ['example.demo.music'], notify: false }
const localDate = (date: Date) => date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
const known = (bytes: number | null) => bytes === null ? 'Unknown' : bytesLabel(bytes)

/** A searchable list of app groups with controls per row. */
function AppPicker({ apps, label, children }: { apps: AppUsage[]; label: string; children: (app: AppUsage) => ReactNode }) {
  const [search, setSearch] = useState('')
  const query = search.trim().toLocaleLowerCase()
  const shown = apps.filter(app => `${app.name} ${app.packages.join(' ')}`.toLocaleLowerCase().includes(query))
  return <div className="picker">
    <label className="search"><span aria-hidden="true">⌕</span><input aria-label={label} placeholder="Search apps…" value={search} onChange={event => setSearch(event.target.value)} /></label>
    {shown.length === 0 ? <p className="muted">No matching apps.</p>
      : <ul>{shown.map(app => <li key={app.id}><span><strong>{app.name}</strong><small>{app.packages.join(' · ')}</small></span><span className="picker-controls">{children(app)}</span></li>)}</ul>}
  </div>
}

function Panel({ title, detail, children }: { title: string; detail: string; children: ReactNode }) {
  return <section className="panel plan-panel" aria-label={title}>
    <div className="panel-heading"><div><h2>{title}</h2><p>{detail}</p></div></div>
    <div className="plan-body">{children}</div>
  </section>
}

function PlanForm({ plan, apps, demo, onSave, onRemove }: { plan: Plan | null; apps: AppUsage[]; demo: boolean; onSave: (plan: Plan) => void; onRemove: () => void }) {
  const [allowance, setAllowance] = useState(plan ? String(Number((plan.allowanceBytes / GIGABYTE).toFixed(3))) : '')
  const [resetDay, setResetDay] = useState(String(plan?.resetDay ?? 1))
  const [thresholds, setThresholds] = useState<number[]>(plan?.thresholds ?? [75, 90, 100])
  const [excluded, setExcluded] = useState<string[]>(plan?.excluded ?? [])
  const [notify, setNotify] = useState(plan?.notify ?? false)
  const toggleExcluded = (app: AppUsage) => setExcluded(current => isExcluded(app, { excluded: current })
    ? current.filter(name => !app.packages.includes(name)) : [...current, ...app.packages])
  return <form className="plan-form" onSubmit={event => {
    event.preventDefault()
    onSave({ allowanceBytes: Math.round(Number(allowance) * GIGABYTE), resetDay: Number(resetDay), thresholds: [...thresholds].sort((a, b) => a - b), excluded, notify })
  }}>
    <div className="fields">
      <label>Mobile allowance (GB)<input type="number" inputMode="decimal" required min="0.01" max="100000" step="any" value={allowance} onChange={event => setAllowance(event.target.value)} /></label>
      <label>Resets on day<input type="number" inputMode="numeric" required min="1" max="31" step="1" value={resetDay} onChange={event => setResetDay(event.target.value)} /></label>
    </div>
    <p className="muted">1 GB is counted as 1,024 MB; some carriers use 1,000. Days 29–31 fall on the last day of shorter months.</p>
    <fieldset><legend>Warn at</legend>{thresholdChoices.map(choice => <label key={choice}><input type="checkbox" checked={thresholds.includes(choice)}
      onChange={() => setThresholds(current => current.includes(choice) ? current.filter(entry => entry !== choice) : [...current, choice])} />{choice}%</label>)}</fieldset>
    <label className="check"><input type="checkbox" checked={notify} disabled={demo} onChange={event => setNotify(event.target.checked)} />
      Notify me on this device{demo && ' (not available in the demo)'}</label>
    <p className="muted">Android checks about once an hour, later when the device is idle or saving battery. An alert can arrive after the limit is passed.</p>
    <details><summary>Zero-rated or excluded apps ({apps.filter(app => isExcluded(app, { excluded })).length})</summary>
      <AppPicker apps={apps} label="Search apps to exclude">{app => <label><input type="checkbox" checked={isExcluded(app, { excluded })} aria-label={`Exclude ${app.name} from plan`} onChange={() => toggleExcluded(app)} />Exclude</label>}</AppPicker>
    </details>
    <div className="actions"><button className="primary">Save plan</button>{plan && <button type="button" className="secondary" onClick={onRemove}>Remove plan</button>}</div>
  </form>
}

/** Average per recorded day against the previous cycle, only when both cycles measured mobile data. */
function comparison(current: HistoryPeriod, previous?: HistoryPeriod): string {
  if (!previous || current.completeRecorded === 0 || previous.completeRecorded === 0
    || current.completeMobile === null || previous.completeMobile === null || previous.completeMobile === 0) return '—'
  const change = Math.round((current.completeMobile / current.completeRecorded) / (previous.completeMobile / previous.completeRecorded) * 100 - 100)
  return `${change > 0 ? '+' : ''}${change}% per day`
}

function PrintReport({ report }: { report: Report }) {
  return createPortal(<section className="print-report">
    <h1>X Big Brother: {report.title}</h1>
    <p>{report.source === 'sample' ? 'SAMPLE DATA · ' : ''}{report.from} to {report.to} · generated {report.generatedAt}</p>
    <ul>{report.caveats.map(caveat => <li key={caveat}>{caveat}</li>)}</ul>
    <table><thead><tr><th>App</th><th>Wi-Fi</th><th>Mobile</th></tr></thead>
      <tbody>{reportTotals(report).map((row, index) => <tr key={index}><td>{row.app}</td><td>{known(row.wifi)}</td><td>{known(row.mobile)}</td></tr>)}</tbody></table>
  </section>, document.body)
}

interface PlanPageProps {
  snapshot: Snapshot | null
  period: Period
  demo: boolean
  reading: boolean
  stored: StoredHistory
  onStored: (stored: StoredHistory) => void
}
interface Reads { key: string; cycle: UsageRead | null; prior: UsageRead; recent: UsageRead }

export function PlanPage({ snapshot, period, demo, reading, stored, onStored }: PlanPageProps) {
  const [plan, setPlan] = useState<Plan | null>(() => demo ? demoPlan : loadPlan())
  const [sample, setSample] = useState<History | null>(() => demo ? demoHistory() : null)
  const [reads, setReads] = useState<Reads | null>(null)
  const [readFailed, setReadFailed] = useState<string | null>(null)
  const [notifications, setNotifications] = useState(true)
  const [blocking, setBlocking] = useState<BlockingState | null>(demo ? noBlocking : null)
  const [blockingBusy, setBlockingBusy] = useState(false)
  const [source, setSource] = useState<'snapshot' | 'history'>('snapshot')
  const [printing, setPrinting] = useState<Report | null>(null)
  const [message, setMessage] = useState<{ text: string; failed: boolean } | null>(null)
  const [confirming, setConfirming] = useState<'history' | 'all' | null>(null)
  const [planVersion, setPlanVersion] = useState(0)
  const alertStatusRequest = useRef(0)
  const blockingStatusRequest = useRef(0)
  const alertMutations = useRef(0)
  const blockingMutations = useRef(0)
  const native = !demo && platform === 'android'
  const history = demo ? sample : stored.history
  const say = (text: string, failed = false) => setMessage({ text, failed })

  const generatedAt = snapshot?.generatedAt
  const access = snapshot?.accessGranted === true
  const resetDay = plan?.resetDay ?? null
  const readKey = `${generatedAt} ${resetDay}`
  useEffect(() => {
    if (!generatedAt || !access) return
    let cancelled = false
    const now = new Date(generatedAt)
    const read = async (start: Date, end: Date) => demo ? demoUsage(start, end, now)
      : parseUsage(await TrafficMonitor.getUsage({ start: start.getTime(), end: end.getTime() }))
    const load = async () => {
      try {
        const week = new Date(now.getTime() - 7 * DAY)
        const cycle = resetDay === null ? null : await read(currentCycle(now, resetDay).start, now)
        const prior = await read(new Date(now.getTime() - 14 * DAY), week)
        const recent = await read(week, now)
        if (!cancelled) setReads({ key: readKey, cycle, prior, recent })
      } catch {
        if (!cancelled) setReadFailed(readKey)
      }
    }
    void load()
    return () => { cancelled = true }
  }, [generatedAt, access, resetDay, demo, readKey])

  useEffect(() => {
    if (!native) return
    let cancelled = false
    let blockingReadPending = false
    const readBlocking = () => {
      if (!document.hidden && !blockingReadPending && blockingMutations.current === 0) {
        blockingReadPending = true
        const request = ++blockingStatusRequest.current
        TrafficMonitor.getBlocking().then(value => { const state = parseBlocking(value); if (!cancelled && request === blockingStatusRequest.current) setBlocking(state) })
          .catch(() => { if (!cancelled && request === blockingStatusRequest.current) setBlocking(null) })
          .finally(() => { blockingReadPending = false })
      }
    }
    const readStatus = () => {
      if (document.hidden) return
      readBlocking()
      if (alertMutations.current === 0) {
        const request = ++alertStatusRequest.current
        TrafficMonitor.getAlertStatus().then(value => { if (!cancelled && request === alertStatusRequest.current) setNotifications(value.notifications) })
          .catch(() => { if (!cancelled && request === alertStatusRequest.current) setNotifications(false) })
      }
    }
    readStatus()
    const timer = window.setInterval(readBlocking, BLOCKING_POLL_MS)
    // Another VPN or Android Settings can change both while the app is in the background.
    document.addEventListener('visibilitychange', readStatus)
    return () => { cancelled = true; window.clearInterval(timer); document.removeEventListener('visibilitychange', readStatus) }
  }, [native, generatedAt])

  // The print view must be on the page before Android or the browser lays it out.
  useEffect(() => {
    if (!printing) return
    document.body.classList.add('has-print-report')
    const done = () => setPrinting(null)
    if (native) TrafficMonitor.printReport().catch(() => { setMessage({ text: 'Android could not open printing.', failed: true }); done() })
    else { window.addEventListener('afterprint', done); window.print() }
    return () => { document.body.classList.remove('has-print-report'); window.removeEventListener('afterprint', done) }
  }, [printing, native])

  const changes = useMemo(() => history && snapshot ? accessChanges(history.baseline, snapshot) : null, [history, snapshot])
  const current = reads?.key === readKey ? reads : null
  const spikes = useMemo(() => current && snapshot ? backgroundSpikes(snapshot.apps, current.prior, current.recent) : null, [current, snapshot])
  const backgroundIncomplete = current !== null && [current.prior, current.recent].some(read => !read.accessGranted || read.unavailableNetworks.length > 0)
  const periods = useMemo(() => history ? historyPeriods(history, resetDay ?? 1) : [], [history, resetDay])

  const apps = snapshot?.apps ?? []
  const updateHistory = (next: History) => {
    if (demo) { setSample(next); return true }
    const saved = saveHistory(next)
    onStored({ history: next, damaged: false, failed: !saved })
    return saved
  }
  const used = plan && snapshot && current?.cycle ? planBytes(apps, current.cycle, plan) : null
  const reached = plan && used !== null ? reachedThreshold(used, plan) : null
  const share = plan && used !== null ? used / plan.allowanceBytes * 100 : 0
  const cycle = plan && snapshot ? currentCycle(new Date(snapshot.generatedAt), plan.resetDay) : null

  const storePlan = async (next: Plan) => {
    if (demo) { setPlan(next); say('Sample plan updated. Nothing was stored.'); return }
    if (!savePlan(next)) { say('The plan could not be stored on this device.', true); return }
    setPlan(next)
    if (!native) {
      say(next.notify ? 'Plan saved on this device. Notifications are available only in the Android app.' : 'Plan saved on this device.')
      return
    }
    const request = ++alertStatusRequest.current
    alertMutations.current++
    try {
      const status = await TrafficMonitor.savePlan(next)
      if (request === alertStatusRequest.current) setNotifications(status.notifications)
      say('Plan saved on this device.')
    } catch { say('The plan was saved, but Android could not schedule alerts.', true) }
    finally { alertMutations.current-- }
  }
  const removePlan = async () => {
    if (!demo) {
      if (native) {
        // Remove alerts natively before deleting the retryable local plan.
        const request = ++alertStatusRequest.current
        alertMutations.current++
        try {
          const status = await TrafficMonitor.savePlan({ ...plan!, thresholds: [], notify: false })
          if (request === alertStatusRequest.current) setNotifications(status.notifications)
        } catch { say('Android could not stop plan alerts. Try again.', true); return }
        finally { alertMutations.current-- }
      }
      if (!removeStored('plan').plan) {
        say(native
          ? 'Android alerts are off, but the saved plan could not be removed from this device. Try again.'
          : 'The plan could not be removed from this device. Try again.', true)
        return
      }
    }
    setPlan(null)
    setPlanVersion(version => version + 1)
    say('Plan removed.')
  }
  const deleteHistory = () => {
    if (demo) setSample(null)
    else {
      if (!removeStored('history').history) { say('History could not be deleted from this device. Try again.', true); return }
      onStored({ history: null, damaged: false, failed: false })
    }
    if (source === 'history') setSource('snapshot')
    setConfirming(null)
    say('History deleted from this device.')
  }
  const deleteAll = async () => {
    if (!demo) {
      let nativeCleared = false
      if (native) {
        try {
          await TrafficMonitor.clearLocalData()
          nativeCleared = true
          ++blockingStatusRequest.current
          setBlocking(noBlocking)
        } catch { say('Android could not delete everything. Try again, or clear this app’s storage in Settings.', true); return }
      }
      const removed = removeStored('all')
      if (removed.history) {
        onStored({ history: null, damaged: false, failed: false })
        if (source === 'history') setSource('snapshot')
      }
      if (removed.plan) {
        setPlan(null)
        setPlanVersion(version => version + 1)
      }
      if (!removed.history || !removed.plan) {
        const remaining = [!removed.plan && 'plan', !removed.history && 'history'].filter(Boolean).join(' and ')
        say(`${nativeCleared ? 'Android alerts and blocking are off. ' : ''}Could not confirm deletion of ${remaining}. Try again.`, true)
        return
      }
    }
    setConfirming(null)
    setSample(null)
    if (demo) {
      setPlan(null)
      setPlanVersion(version => version + 1)
    }
    setBlocking(noBlocking)
    setSource('snapshot')
    say('All local data deleted. Alerts and blocking are off.')
  }
  const applyBlocking = async (next: BlockingState) => {
    if (demo) { setBlocking({ ...next, enabled: false }); return }
    const request = ++blockingStatusRequest.current
    blockingMutations.current++
    setBlockingBusy(true)
    try {
      const enabled = next.enabled && Object.keys(next.rules).length > 0
      const state = parseBlocking(await TrafficMonitor.setBlocking({ enabled, rules: next.rules }))
      if (request === blockingStatusRequest.current) setBlocking(state)
      if (enabled && !state.enabled) say('Blocking did not start. No app is blocked.', true)
    } catch {
      // Ask again, so the page never claims a state Android did not confirm.
      try {
        const state = parseBlocking(await TrafficMonitor.getBlocking())
        if (request === blockingStatusRequest.current) setBlocking(state)
      } catch { if (request === blockingStatusRequest.current) setBlocking(null) }
      say('Android could not change blocking.', true)
    } finally { blockingMutations.current--; setBlockingBusy(false) }
  }
  const makeReport = () => source === 'history' && history ? historyReport(history, demo)
    : snapshot ? snapshotReport(snapshot, period, demo) : null
  const exportFile = async (format: 'csv' | 'json') => {
    const report = makeReport()
    if (!report) return
    const filename = `x-big-brother-${report.source}-${report.from}-to-${report.to}.${format}`
    const content = format === 'csv' ? toCsv(report) : toJson(report)
    const mimeType = format === 'csv' ? 'text/csv' : 'application/json'
    try {
      if (native) { await TrafficMonitor.shareReport({ filename, mimeType, content }); return }
      const url = URL.createObjectURL(new Blob([content], { type: mimeType }))
      const link = document.createElement('a')
      link.href = url
      link.download = filename
      link.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch { say('The report could not be shared.', true) }
  }

  const ruleCount = blocking ? Object.keys(blocking.rules).filter(name => apps.some(app => app.packages.includes(name))).length : 0
  return <>
    {!snapshot && <section className="panel"><div className="empty-apps"><strong>{reading ? 'Reading device data…' : 'No device data to plan with'}</strong>
      <p>{reading ? 'Your plan and history appear once Android responds.' : platform === 'android' ? 'Refresh once device data can be read. You can still manage saved plan and history data below.' : 'Plans, history, export and blocking need the Android app. Explore the demo to preview them with sample data.'}</p></div></section>}
    <p className={message?.failed ? 'plan-message failed' : 'plan-message'} role="status">{message?.text}</p>

    <Panel title="Data plan" detail="Mobile traffic of visible apps since your last reset, compared with your allowance.">
      {plan && cycle && <div className="plan-usage">
        <strong>{!snapshot ? 'Device data unavailable' : !access ? 'Usage access needed' : used !== null ? `${bytesLabel(used)} of ${bytesLabel(plan.allowanceBytes)}` : current ? 'Mobile usage unknown' : readFailed === readKey ? 'Usage could not be read' : 'Reading usage…'}</strong>
        {cycle && <span className="muted">{localDate(cycle.start)} – next reset {localDate(cycle.end)}, device time</span>}
        {used !== null && <>
          <div className={reached === null ? 'meter' : 'meter warn'} role="img" aria-label={`${Math.round(share)}% of allowance used`}><i style={{ width: `${Math.min(100, share)}%` }} /></div>
          <p className={reached === null ? 'muted' : 'warning'}>{Math.round(share)}% used{reached !== null && ` · passed your ${reached}% warning`}. Estimate for visible apps only; your carrier’s count can be higher.</p></>}
        {native && plan.notify && !notifications && <p className="warning">Notifications are blocked in Android Settings, so alerts cannot appear.</p>}
      </div>}
      <PlanForm key={planVersion} plan={plan} apps={apps} demo={demo} onSave={next => void storePlan(next)} onRemove={() => void removePlan()} />
    </Panel>

    <Panel title="What changed" detail="New apps and access since your last review, and background traffic over the last 7 days against the 7 before.">
      {!snapshot ? <p className="muted">Device data is unavailable, so app and access changes cannot be compared.</p>
        : !changes ? <p className="muted">Turn on history to compare apps and access over time.</p> : <>
        <p className="muted">Compared with {new Date(history!.baseline.takenAt).toLocaleString()}</p>
        {changes.newApps.length === 0 && changes.newGrants.length === 0 && <p>No new apps or sensitive access.</p>}
        <ul className="changes">
          {changes.newApps.map(app => <li key={app.id}><span className="badge category">New app</span> {app.name}</li>)}
          {changes.newGrants.map(({ app, labels }) => <li key={app.id}><span className="badge category">New access</span> {app.name}: {labels.join(', ')}</li>)}
        </ul>
        {(changes.newApps.length > 0 || changes.newGrants.length > 0) && <button className="secondary" onClick={() => {
          if (!snapshot) return
          const saved = updateHistory({ ...history!, baseline: takeBaseline(snapshot) })
          say(saved ? 'Changes marked as reviewed.' : 'The review could not be stored.', !saved)
        }}>Mark as reviewed</button>}
      </>}
      {!snapshot ? <p className="muted">Device data is unavailable, so background traffic cannot be compared.</p>
        : !access ? <p className="muted">Background traffic needs usage access.</p> : !current ? <p className="muted">{readFailed === readKey ? 'Background traffic could not be compared. Refresh to retry.' : 'Comparing background traffic…'}</p>
        : <>
          {backgroundIncomplete && <p className="muted">Incomplete comparison: one or more networks were unavailable for at least one period, so traffic may be omitted.</p>}
          {spikes === null ? <p className="muted">Background traffic could not be compared: network statistics were unavailable.</p>
            : spikes.length === 0 ? <p>No app at least doubled its background traffic by 50 MB or more.</p>
              : <ul className="changes">{spikes.map(({ app, before, after }) => <li key={app.id}><span className="badge category">Background spike</span> {app.name}: {bytesLabel(before)} → {bytesLabel(after)}</li>)}</ul>}
        </>}
    </Panel>

    <Panel title="History" detail="Android keeps limited history. Turn this on to keep daily totals on this device for up to 400 days.">
      {!demo && stored.damaged ? <p className="warning">Stored history is damaged and cannot be read. Delete it to start again.</p>
        : !history ? <><p className="muted">Off. Saves app names, packages, daily totals and access flags in this app’s private storage. It records only when you open the app, so open it at least every 30 days.</p>
          <button className="primary" disabled={!snapshot || !access} onClick={() => {
            if (!snapshot) return
            const saved = updateHistory(newHistory(snapshot, period))
            say(saved ? 'History is on.' : 'History could not be stored.', !saved)
          }}>Turn on history</button></>
          : <>
            {!demo && stored.failed && <p className="warning">The latest data could not be stored. Device storage may be full.</p>}
            <div className="table-scroll"><table><caption>Totals by {plan ? 'billing cycle' : 'month'}, UTC days</caption><thead><tr><th>Period</th><th>Days recorded</th><th>Wi-Fi</th><th>Mobile</th><th>Mobile vs previous</th></tr></thead>
              <tbody>{periods.map((entry, index) => {
                const previous = periods[index + 1]
                const consecutive = previous && Date.parse(`${entry.start}T00:00:00Z`) - Date.parse(`${previous.end}T00:00:00Z`) === DAY
                return <tr key={entry.start}><th>{entry.start} – {entry.end}</th><td>{entry.completeRecorded} complete, {entry.partial} partial of {entry.length}</td><td>{known(entry.wifi)}</td><td>{known(entry.mobile)}</td><td>{comparison(entry, consecutive ? previous : undefined)}</td></tr>
              })}</tbody></table></div>
            <p className="muted">Estimates for visible apps, including excluded ones. Days without records are missing, not zero. UTC days can differ from your local billing days.</p></>}
      {(history || (!demo && stored.damaged)) && (confirming === 'history'
        ? <div className="actions"><button className="danger" onClick={deleteHistory}>Delete history permanently</button><button className="secondary" onClick={() => setConfirming(null)}>Cancel</button></div>
        : <button className="secondary" onClick={() => setConfirming('history')}>{demo ? 'Delete sample history' : 'Turn off and delete history'}</button>)}
    </Panel>

    {/* Exporting an unread snapshot would look like a record of zero traffic. */}
    <Panel title="Export" detail="Create a file or printout. Coverage caveats are always included, and nothing is sent unless you share it.">
      <fieldset><legend>Data</legend>
        <label><input type="radio" name="source" checked={source === 'snapshot'} onChange={() => setSource('snapshot')} />Last {period} days, daily</label>
        <label><input type="radio" name="source" checked={source === 'history'} disabled={!history} onChange={() => setSource('history')} />Recorded history{!history && ' (off)'}</label></fieldset>
      <div className="actions">
        <button className="secondary" disabled={source === 'snapshot' && (!snapshot || !access)} onClick={() => void exportFile('csv')}>Export CSV</button>
        <button className="secondary" disabled={source === 'snapshot' && (!snapshot || !access)} onClick={() => void exportFile('json')}>Export JSON</button>
        <button className="secondary" disabled={source === 'snapshot' && (!snapshot || !access)} onClick={() => {
          const report = makeReport()
          if (report) setPrinting(report)
        }}>Print summary</button>
      </div>
      <p className="muted">Reports list your installed apps. Apps you share them with can read that.</p>
    </Panel>

    <Panel title="App blocking" detail="Optional and off by default. Blocks chosen apps with a VPN that stays on this device.">
      <div className="notice"><div><strong>Uses Android’s only VPN slot</strong><p>Turning this on disconnects any other VPN, and starting another VPN stops blocking. Rules follow Android’s default network (Wi-Fi, mobile data, or mobile data while roaming), not each app’s selected transport. They do not enforce separate rules for sockets bound to another simultaneous network. Blocked traffic is discarded unread; other apps are not routed through it. If blocking stops for any reason, all apps are online again.</p></div></div>
      {!blocking ? <p className="warning">Blocking status is unavailable. Check Android’s VPN settings.</p> : <>
        <p role="status"><strong>{blocking.enabled ? 'Blocking is on' : 'Blocking is off'}</strong>{!blocking.enabled && ' · no app is blocked'}</p>
        {!blocking.enabled && blocking.stopped && <p className="warning">{blocking.stopped === 'revoked' ? 'Blocking stopped because another VPN took over or its VPN permission was removed.' : 'Blocking stopped because Android could not start it.'} All apps are online.</p>}
        <details><summary>Apps to block ({ruleCount})</summary>
          <AppPicker apps={apps.filter(app => !app.packages.includes(OWN_PACKAGE))} label="Search apps to block">{app => blockKinds.map(([kind, label]) => <label key={kind}>
            <input type="checkbox" checked={app.packages.some(name => blocking.rules[name]?.includes(kind))} disabled={blockingBusy} aria-label={`Block ${app.name}: ${label}`}
              onChange={() => void applyBlocking({ ...blocking, rules: toggleRule(blocking.rules, app.packages, kind) })} />{label}</label>)}</AppPicker>
        </details>
        <button className={blocking.enabled ? 'secondary' : 'primary'} disabled={demo || blockingBusy || (!blocking.enabled && ruleCount === 0)}
          onClick={() => void applyBlocking({ ...blocking, enabled: !blocking.enabled })}>{blocking.enabled ? 'Turn off blocking' : 'Turn on blocking'}</button>
        {demo && <p className="muted">Blocking cannot be turned on in the demo.</p>}</>}
    </Panel>

    <Panel title="Local data" detail="Plan, history, blocking rules and temporary reports stay in this app’s private storage and are excluded from backups.">
      {confirming === 'all' ? <div className="actions"><button className="danger" onClick={() => void deleteAll()}>Delete everything permanently</button><button className="secondary" onClick={() => setConfirming(null)}>Cancel</button></div>
        : <button className="secondary" onClick={() => setConfirming('all')}>Delete all local data</button>}
      <ul className="muted caveats">{accuracyCaveats.map(caveat => <li key={caveat}>{caveat}</li>)}</ul>
    </Panel>
    {printing && <PrintReport report={printing} />}
  </>
}
