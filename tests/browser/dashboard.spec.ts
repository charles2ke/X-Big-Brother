import { test, expect } from '@playwright/test'
import type { Page, TestInfo } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { takeBaseline } from '../../src/history'
import { demoSnapshot } from '../../src/traffic'

test('browser starts honestly empty and makes no third-party requests', async ({ page }) => {
  const external: string[] = []
  const errors: string[] = []
  page.on('request', request => {
    if (!request.url().startsWith('http://127.0.0.1:4173/')) external.push(request.url())
  })
  page.on('pageerror', error => errors.push(error.message))
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Know where your data goes.' })).toBeVisible()
  await expect(page.getByText('Your browser cannot read device traffic')).toBeVisible()
  await expect(page.getByText('No apps to show yet')).toBeVisible()
  await expect(page.getByText('Streamline', { exact: true })).toHaveCount(0)
  expect(external).toEqual([])
  expect(errors).toEqual([])
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('demo supports time windows, networks, app trends, search, permissions and exit', async ({ page }, testInfo) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Explore demo' }).click()
  await expect(page.getByText('Sample data · not your device traffic')).toBeVisible()
  await expect(page.locator('.app-row')).toHaveCount(6)
  await page.getByRole('button', { name: 'Last 30 days' }).click()
  await expect(page.locator('.chart-column')).toHaveCount(30)
  if (testInfo.project.name === 'mobile') {
    await expect.poll(() => page.locator('.chart-column').first().evaluate(column => column.getBoundingClientRect().width)).toBeGreaterThanOrEqual(40)
    await expect.poll(() => page.locator('.chart').evaluate(chart => chart.scrollWidth > chart.clientWidth)).toBe(true)
  }
  await page.getByRole('button', { name: 'Mobile', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Mobile', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await page.getByLabel('Search apps').fill('streamline')
  await expect(page.locator('.app-row')).toHaveCount(1)
  await page.locator('.app-row').click()
  await expect(page.getByRole('heading', { name: 'Streamline traffic' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Manage permissions in Settings' })).toBeDisabled()
  await page.getByText('View daily values', { exact: true }).click()
  await expect(page.locator('tbody tr')).toHaveCount(30)
  await page.getByLabel('Search apps').fill('not-an-app')
  await expect(page.getByText('No matching apps')).toBeVisible()
  await page.getByLabel('Search apps').fill('')
  await page.getByRole('button', { name: 'Show all apps' }).click()
  await page.getByRole('button', { name: 'All networks' }).click()
  await page.getByRole('button', { name: 'Last 7 days' }).click()
  await expect(page.locator('.chart-column')).toHaveCount(7)
  // The daily table stays as the user left it while the new range loads.
  const table = page.locator('details.data-table')
  await expect(table).toHaveAttribute('open', '')
  await page.getByText('View daily values', { exact: true }).click()
  await expect(table).not.toHaveAttribute('open')
  await page.locator('.chart-column').nth(1).click()
  await expect(page.locator('#day-details .day-apps li')).toHaveCount(5)
  await capture(page, testInfo, 'traffic-dashboard')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight))
  const permissionsPage = page.getByRole('button', { name: 'App permissions', exact: true })
  await permissionsPage.click()
  await expect(permissionsPage).toHaveAttribute('aria-current', 'page')
  expect(await page.evaluate(() => scrollY)).toBe(0)
  await page.getByRole('button', { name: /Social Club/ }).click()
  await expect(page.locator('.app-detail').getByText('Camera', { exact: true })).toBeVisible()
  await expect(page.getByText('Granted', { exact: true }).first()).toBeVisible()
  await capture(page, testInfo, 'permissions-dashboard')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.getByRole('button', { name: 'Exit demo' }).click()
  await expect(page.getByText('Your browser cannot read device traffic')).toBeVisible()
  await expect(page.locator('.app-row')).toHaveCount(0)
})

test('demo splits received and sent traffic and drills into one day’s top apps', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Explore demo' }).click()
  const names = page.locator('.app-row .app-name > strong')
  const insights = page.locator('.insights')
  await expect(insights).toContainText('Daily average')
  await expect(insights).toContainText('Received / sent')
  const sent = page.getByRole('button', { name: 'Sent', exact: true })
  await sent.click()
  await expect(sent).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.chart-meta')).toContainText('combined traffic sent')
  await expect(insights).toContainText('Sent share')
  await expect(names.first()).toHaveText('Social Club')
  await expect(names.nth(1)).toHaveText('Maps')
  await expect(page.locator('.app-row').first()).toContainText('of its traffic')
  await page.getByText('View daily values', { exact: true }).click()
  await expect(page.locator('caption')).toHaveText('Daily sent bytes, UTC')
  await page.getByRole('button', { name: 'Received + sent', exact: true }).click()
  await expect(names.first()).toHaveText('Streamline')

  const columns = page.locator('.chart-column')
  const details = page.locator('#day-details')
  const peakDate = (await insights.locator('div', { hasText: 'Peak day' }).locator('small').innerText()).replace(/^on /, '')
  const peakColumn = page.getByRole('button', { name: `${peakDate}:` })
  await peakColumn.click()
  await expect(peakColumn).toHaveAttribute('aria-pressed', 'true')
  await expect(details.getByRole('heading', { level: 3 })).toContainText(`Top apps · ${peakDate}`)
  await expect(details.locator('.day-apps li')).toHaveCount(5)
  await expect(details).toContainText('+1 more app group')
  await expect(page.locator('[aria-live="polite"]')).toContainText('Showing top apps for')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)

  await page.keyboard.press('Home')
  await expect(columns.first()).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await expect(columns.nth(1)).toBeFocused()
  await page.keyboard.press('End')
  await expect(columns.last()).toBeFocused()
  await expect(columns.last()).toHaveAttribute('tabindex', '0')
  await expect(columns.first()).toHaveAttribute('tabindex', '-1')
  await page.keyboard.press('Enter')
  await expect(columns.last()).toHaveAttribute('aria-pressed', 'true')
  await expect(peakColumn).toHaveAttribute('aria-pressed', 'false')
  await page.getByRole('button', { name: 'Close day' }).click()
  await expect(details).toHaveCount(0)
  await expect(columns.last()).toBeFocused()

  await page.getByRole('button', { name: /^Streamline/ }).click()
  await columns.last().click()
  await expect(details.locator('.day-apps li.current')).toHaveText(/^Streamline/)

  await page.getByRole('button', { name: 'App permissions', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'App permission inventory' })).toBeVisible()
  await expect(page.locator('[aria-live="polite"]')).toHaveText('Sample data updated. 6 app groups listed.')
  await page.getByRole('button', { name: 'Traffic overview' }).click()
  await expect(details.locator('.day-apps li.current')).toHaveText(/^Streamline/)
})

test('demo splits traffic by Android app state', async ({ page }, testInfo) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Explore demo' }).click()
  const names = page.locator('.app-row .app-name > strong')
  const insights = page.locator('.insights')
  const meta = page.locator('.chart-meta')
  const note = page.locator('.state-note')
  const states = page.getByRole('group', { name: 'App state' })
  const backgroundShare = insights.locator('div', { hasText: 'Background share' })
  await expect(backgroundShare).toContainText('20%')
  await expect(backgroundShare).toContainText('of 5.7 GB received + sent')
  await expect(note).toHaveCount(0)

  const background = states.getByRole('button', { name: 'Background' })
  await background.click()
  await expect(background).toHaveAttribute('aria-pressed', 'true')
  await expect(meta).toContainText('1.2 GB')
  await expect(meta).toContainText('combined background traffic')
  await expect(note).toContainText('foreground covers apps on screen or running a foreground service')
  await expect(backgroundShare).toContainText('of 5.7 GB in all app states')
  await expect(names).toHaveText(['Social Club', 'Mail', 'Maps', 'Streamline', 'Music', 'Web Browser'])
  await expect(page.locator('.app-row', { hasText: 'Mail' })).toContainText('70% of its traffic')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await capture(page, testInfo, 'app-state-dashboard')

  await page.getByRole('button', { name: 'Sent', exact: true }).click()
  await expect(meta).toContainText('combined background traffic sent')
  await expect(insights).toContainText('Background sent share')
  await expect(insights).toContainText('of 5.7 GB received + sent in all app states')
  await expect(names.first()).toHaveText('Social Club')
  await expect(names.nth(1)).toHaveText('Mail')
  await page.getByText('View daily values', { exact: true }).click()
  await expect(page.locator('caption')).toHaveText('Daily background sent bytes, UTC')

  await page.getByRole('button', { name: 'Received + sent', exact: true }).click()
  await states.getByRole('button', { name: 'Foreground' }).click()
  await expect(meta).toContainText('combined foreground traffic')
  await expect(names.first()).toHaveText('Streamline')
  await expect(names.nth(1)).toHaveText('Web Browser')
  await states.getByRole('button', { name: 'All app states' }).click()
  await expect(note).toHaveCount(0)
  await expect(page.locator('caption')).toHaveText('Daily received + sent bytes, UTC')

  await page.getByRole('button', { name: 'App permissions', exact: true }).click()
  await expect(states).toHaveCount(0)
})

test('demo permissions summarize sensitive access and filter by category or permission', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Explore demo' }).click()
  await page.getByRole('button', { name: 'App permissions', exact: true }).click()
  const names = page.locator('.app-row .app-name > strong')
  await expect(page.locator('.stat').nth(3).locator('strong')).toHaveText('6')
  await expect(names).toHaveText(['Social Club', 'Music', 'Mail', 'Maps', 'Streamline', 'Web Browser'])
  await expect(page.locator('.app-row').first()).toContainText('7 grants')

  const contacts = page.getByRole('button', { name: 'Contacts 2 of 6 app groups' })
  await contacts.click()
  await expect(contacts).toHaveAttribute('aria-pressed', 'true')
  await expect(names).toHaveText(['Social Club', 'Mail'])
  await expect(page.locator('.list-meta')).toContainText('2 app groups with Contacts access')
  await page.getByLabel('Search apps').fill('nearby')
  await expect(page.getByText('No matching apps')).toBeVisible()
  await expect(page.getByText('Try another app name, package ID, or permission, or clear the filter.')).toBeVisible()
  await page.getByRole('button', { name: 'Clear filter' }).click()
  await expect(contacts).toHaveAttribute('aria-pressed', 'false')
  await expect(page.locator('.list-meta small')).toBeFocused()
  await expect(names).toHaveText(['Music'])
  await page.getByLabel('Search apps').fill('microphone')
  await expect(names).toHaveText(['Social Club', 'Maps', 'Streamline', 'Web Browser'])
  await page.getByLabel('Search apps').fill('')
  await page.getByLabel('Sort apps').selectOption('name')
  await expect(names).toHaveText(['Mail', 'Maps', 'Music', 'Social Club', 'Streamline', 'Web Browser'])

  await page.getByRole('button', { name: /^Social Club/ }).click()
  const detail = page.locator('.app-detail')
  await expect(detail.locator('.permission strong').first()).toHaveText('Display over other apps')
  await expect(detail.locator('.permission strong').nth(1)).toHaveText('Camera')
  await expect(detail.getByText('Have full network access')).toBeHidden()
  await detail.getByText('Other permissions (2)').click()
  await expect(detail.getByText('Have full network access')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.getByRole('button', { name: 'Traffic overview' }).click()
  await expect(page.getByLabel('Sort apps')).toHaveValue('usage')
  await expect(names.first()).toHaveText('Streamline')
})

type NativeOptions = { denied?: boolean; fail?: boolean; failStoppingAlerts?: boolean; holdAlertStatus?: boolean; noVpn?: boolean; unavailable?: boolean; unavailableUsage?: boolean; payload?: unknown }
type NativeWindow = { nativeCalls: { plugin: string; method: string; args: unknown }[]; nextRead?: 'hold' | 'fail' | 'busy'; release?: () => void; releaseAlertStatus?: () => void; setBlockingState?: (state: unknown) => void; allowPlanRemoval?: () => void; allowHistoryRemoval?: () => void }

async function mockNative(page: Page, platform: 'android' | 'ios', options: NativeOptions = {}) {
  const snapshot = demoSnapshot(7)
  snapshot.warnings = ['Only visible apps are included.']
  snapshot.accessGranted = !options.denied
  if (options.denied) snapshot.apps.forEach(app => { app.days = [] })
  if (options.unavailable) snapshot.unavailableNetworks = ['mobile']
  await page.addInitScript(({ platform, payload, fail, failStoppingAlerts, holdAlertStatus, noVpn, unavailableUsage }) => {
    const target = window as unknown as Record<string, unknown> & NativeWindow
    target.CapacitorCustomPlatform = { name: platform }
    target.nativeCalls = []
    let blocking: unknown = { enabled: false, rules: {}, stopped: null }
    target.setBlockingState = state => { blocking = state }
    target.Capacitor = {
      PluginHeaders: [
        { name: 'TrafficMonitor', methods: ['getSnapshot', 'getUsage', 'openUsageSettings', 'openAppSettings', 'openSpecialAccessSettings', 'savePlan',
          'getAlertStatus', 'getBlocking', 'setBlocking', 'shareReport', 'printReport', 'clearLocalData'].map(name => ({ name, rtype: 'promise' })) },
        { name: 'DeviceSettings', methods: [{ name: 'openAppSettings', rtype: 'promise' }] },
      ],
      nativePromise: async (plugin: string, method: string, args: unknown) => {
        target.nativeCalls.push({ plugin, method, args })
        if (fail || (failStoppingAlerts && method === 'savePlan' && !(args as { notify: boolean }).notify)) throw new Error('Native unavailable')
        if (method === 'savePlan') return { notifications: true }
        if (method === 'getAlertStatus') {
          if (holdAlertStatus) return new Promise(resolve => { target.releaseAlertStatus = () => resolve({ notifications: false }) })
          return { notifications: true }
        }
        if (method === 'getBlocking') return blocking
        if (method === 'setBlocking') {
          const wanted = args as { enabled: boolean; rules: object }
          blocking = { ...wanted, enabled: wanted.enabled && !noVpn, stopped: wanted.enabled && noVpn ? 'failed' : null }
          return blocking
        }
        if (method === 'getUsage') {
          // The latest periods carry 1.6 GB of mobile background traffic for the first app, the earlier week none.
          const recent = (args as { end: number }).end > Date.now() - 86_400_000
          const mobile = recent ? 1.6 * 1024 ** 3 : 0
          return { accessGranted: true, unavailableNetworks: unavailableUsage ? ['mobile'] : [], apps: [{ id: 'demo-0', wifi: 0, mobile: Math.round(mobile), wifiSent: 0,
            mobileSent: 0, wifiBackground: 0, mobileBackground: Math.round(mobile), wifiBackgroundSent: 0, mobileBackgroundSent: 0 }] }
        }
        if (method !== 'getSnapshot') return undefined
        // A test can script the next read: hold it until release(), or reject it as the plugin does.
        const next = target.nextRead
        target.nextRead = undefined
        if (next === 'busy') throw Object.assign(new Error('A snapshot is already being read.'), { code: 'BUSY' })
        if (next === 'fail') throw Object.assign(new Error('Unable to read snapshot.'), { code: 'SNAPSHOT_FAILED' })
        if (next === 'hold') await new Promise(resolve => { target.release = () => resolve(undefined) })
        return payload
      },
    }
  }, { platform, payload: options.payload ?? snapshot, fail: options.fail, failStoppingAlerts: options.failStoppingAlerts,
    holdAlertStatus: options.holdAlertStatus, noVpn: options.noVpn, unavailableUsage: options.unavailableUsage })
}

const nextRead = (page: Page, next: NativeWindow['nextRead']) =>
  page.evaluate(next => { (window as unknown as NativeWindow).nextRead = next }, next)
const snapshotReads = (page: Page) =>
  page.evaluate(() => (window as unknown as NativeWindow).nativeCalls.filter(call => call.method === 'getSnapshot').length)

// Full-page captures paint beyond the viewport, where Chromium skips content-visibility rows; render them as scrolling would.
// They also draw the fixed sidebar wherever the last scroll left it, so capture from the top.
async function capture(page: Page, testInfo: TestInfo, name: string) {
  const path = testInfo.outputPath(`${name}.png`)
  await page.evaluate(() => scrollTo(0, 0))
  await page.screenshot({ path, fullPage: true, style: '.app-item { content-visibility: visible }' })
  await testInfo.attach(name, { path, contentType: 'image/png' })
}

test('Android denied usage still lists permissions and routes to system settings', async ({ page }) => {
  await mockNative(page, 'android', { denied: true })
  await page.goto('/')
  await expect(page.getByText('Allow usage access to see traffic')).toBeVisible()
  await expect(page.locator('.app-row')).toHaveCount(6)
  await page.getByRole('button', { name: 'Open usage settings' }).click()
  await page.getByRole('button', { name: /Social Club/ }).click()
  await page.getByRole('button', { name: 'Manage permissions in Settings' }).click()
  const calls = await page.evaluate(() => (window as unknown as { nativeCalls: unknown[] }).nativeCalls)
  expect(calls).toContainEqual({ plugin: 'TrafficMonitor', method: 'openUsageSettings', args: undefined })
  expect(calls).toContainEqual({ plugin: 'TrafficMonitor', method: 'openAppSettings', args: { packageName: 'example.demo.socialclub' } })
})

test('Android transport failures never look like measured zero traffic', async ({ page }) => {
  await mockNative(page, 'android', { unavailable: true })
  await page.goto('/')
  await expect(page.getByRole('status')).toContainText('mobile statistics are unavailable')
  await expect(page.getByText('Network statistics unavailable', { exact: true })).toBeVisible()
  await expect(page.locator('.stat').nth(1)).toContainText('Unavailable')
  await expect(page.locator('.stat').nth(1).locator('.split')).toHaveCount(0)
  await expect(page.locator('.stat').first().locator('.split')).toContainText('sent')
  await page.getByRole('button', { name: 'Wi-Fi', exact: true }).click()
  await expect(page.locator('.chart-column')).toHaveCount(7)
})

test('native errors are actionable and do not silently load demo data', async ({ page }) => {
  await mockNative(page, 'android', { fail: true })
  await page.goto('/')
  await expect(page.getByRole('alert')).toContainText('Unable to read device data')
  await expect(page.locator('.app-row')).toHaveCount(0)
  await page.getByRole('button', { name: 'Open usage settings' }).click()
  await expect(page.getByRole('alert')).toContainText('Could not open Settings')
})

test('Android refresh keeps the current snapshot on screen and focus on Refresh', async ({ page }) => {
  await mockNative(page, 'android')
  await page.goto('/')
  const rows = page.locator('.app-row')
  const refresh = page.locator('.refresh')
  await expect(rows).toHaveCount(6)
  await nextRead(page, 'hold')
  await refresh.focus()
  await page.keyboard.press('Enter')
  await expect(refresh).toHaveText('Reading…')
  await expect(refresh).toHaveAttribute('aria-disabled', 'true')
  await expect(refresh).toBeFocused()
  await expect(rows).toHaveCount(6)
  // Repeated presses and period changes wait for the read in flight instead of starting another.
  await page.keyboard.press('Enter')
  const longer = page.getByRole('button', { name: 'Last 30 days' })
  await longer.click({ force: true })
  await expect(longer).toBeFocused()
  await expect(longer).toHaveAttribute('aria-pressed', 'false')
  await page.evaluate(() => (window as unknown as NativeWindow).release?.())
  await expect(refresh).toHaveText('↻ Refresh')
  await expect(refresh).toHaveAttribute('aria-disabled', 'false')
  await expect(rows).toHaveCount(6)
  expect(await snapshotReads(page)).toBe(2)
})

test('Android launches and range changes read as loading, never as missing access', async ({ page }) => {
  await mockNative(page, 'android')
  // Mutation callbacks run at each microtask checkpoint, so they also catch states replaced before the next paint.
  await page.addInitScript(() => {
    const target = window as unknown as { sawNotice: boolean; announcements: string[] }
    target.sawNotice = false
    target.announcements = []
    new MutationObserver(() => {
      if (document.body?.textContent?.includes('Allow usage access')) target.sawNotice = true
      const announcement = document.querySelector('[aria-live="polite"]')?.textContent
      if (announcement && target.announcements.at(-1) !== announcement) target.announcements.push(announcement)
    }).observe(document, { childList: true, subtree: true, characterData: true })
  })
  await page.goto('/')
  await expect(page.locator('.app-row')).toHaveCount(6)
  const table = page.locator('details.data-table')
  await page.getByText('View daily values', { exact: true }).click()
  await page.getByRole('button', { name: 'Last 30 days' }).click()
  await expect(page.locator('.chart-column')).toHaveCount(30)
  await expect(table).toHaveAttribute('open', '')
  await expect(page.locator('tbody tr')).toHaveCount(30)
  const seen = await page.evaluate(() => {
    const { sawNotice, announcements } = window as unknown as { sawNotice: boolean; announcements: string[] }
    return { sawNotice, announcements }
  })
  expect(seen.sawNotice).toBe(false)
  expect(seen.announcements).toEqual([
    'Reading device data…', 'Device data updated. 6 app groups listed.',
    'Reading device data…', 'Device data updated. 6 app groups listed.',
  ])
})

test('failed Android refreshes clear old data and say what to do next', async ({ page }) => {
  await mockNative(page, 'android')
  await page.goto('/')
  const rows = page.locator('.app-row')
  const alert = page.getByRole('alert')
  await expect(rows).toHaveCount(6)
  await nextRead(page, 'busy')
  await page.locator('.refresh').click()
  await expect(alert).toHaveText(/Android is still reading the previous snapshot/)
  await expect(rows).toHaveCount(0)
  await expect(page.getByText('Allow usage access to see traffic')).toHaveCount(0)
  await nextRead(page, 'fail')
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(alert).toContainText('Unable to read device data')
  await expect(rows).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Open usage settings' })).toBeVisible()
  await page.getByRole('button', { name: 'Try again' }).press('Enter')
  await expect(page.locator('.refresh')).toBeFocused()
  await expect(alert).toHaveCount(0)
  await expect(rows).toHaveCount(6)
})

test('malformed Android data is rejected rather than partly shown', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  const payload = demoSnapshot(7)
  payload.apps[0].days[0].wifiSent = payload.apps[0].days[0].wifi + 1
  await mockNative(page, 'android', { payload })
  await page.goto('/')
  await expect(page.getByRole('alert')).toContainText('Device data arrived in an unexpected format, so none of it is shown.')
  await expect(page.locator('.app-row')).toHaveCount(0)
  await expect(page.locator('.stat').first().locator('strong')).toHaveText('—')
  await expect(page.getByText('Allow usage access to see traffic')).toHaveCount(0)
  expect(errors).toEqual([])
})

test('Android data without the app state split hides that filter instead of showing zeros', async ({ page }) => {
  const { apps, ...rest } = demoSnapshot(7)
  const legacy: Record<string, unknown> = { ...rest, apps: apps.map(app => ({ ...app,
    days: app.days.map(({ date, wifi, mobile, wifiSent, mobileSent }) => ({ date, wifi, mobile, wifiSent, mobileSent })) })) }
  delete legacy.backgroundAvailable
  await mockNative(page, 'android', { payload: legacy })
  await page.goto('/')
  await expect(page.locator('.app-row')).toHaveCount(6)
  await expect(page.getByRole('group', { name: 'Traffic direction' })).toBeVisible()
  await expect(page.getByRole('group', { name: 'App state' })).toHaveCount(0)
  await expect(page.locator('.insights')).toContainText('Received / sent')
  await expect(page.locator('.insights')).not.toContainText('Background share')
})

test('large Android inventories stay searchable and expandable', async ({ page }) => {
  const snapshot = demoSnapshot(7)
  const [template] = snapshot.apps
  const apps = Array.from({ length: 300 }, (_, index) => ({ ...template, id: `uid:${10_000 + index}`,
    name: `App ${String(index).padStart(3, '0')}`, packages: [`com.example.app${index}`] }))
  await mockNative(page, 'android', { payload: { ...snapshot, apps } })
  await page.goto('/')
  const rows = page.locator('.app-row')
  await expect(rows).toHaveCount(300)
  await expect(page.locator('.list-meta')).toContainText('300 app groups')
  await rows.last().click()
  await expect(page.getByRole('heading', { name: 'App 299 traffic' })).toBeVisible()
  await expect(page.locator('.app-detail')).toBeVisible()
  await page.getByLabel('Search apps').fill('app 29')
  await expect(rows).toHaveCount(10)
  await page.getByRole('button', { name: 'App permissions', exact: true }).click()
  await expect(rows).toHaveCount(10)
  await page.getByLabel('Search apps').fill('')
  await expect(rows).toHaveCount(300)
})

test('an unexpected crash offers a fresh start instead of a blank screen', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  // Only the footer formats a time, so this makes the next dashboard render throw while `crash` is set.
  await page.addInitScript(() => {
    const target = window as unknown as { crash?: boolean }
    const format = Date.prototype.toLocaleTimeString
    Date.prototype.toLocaleTimeString = function (this: Date, ...args: Parameters<typeof format>) {
      if (target.crash) throw new Error('Simulated render failure')
      return format.apply(this, args)
    }
  })
  await page.goto('/')
  await page.getByRole('button', { name: 'Explore demo' }).click()
  await expect(page.locator('.app-row')).toHaveCount(6)
  await page.evaluate(() => { (window as unknown as { crash: boolean }).crash = true })
  await page.getByRole('button', { name: 'Last 30 days' }).click()
  await expect(page.getByRole('alert')).toContainText('Something went wrong')
  const reload = page.getByRole('button', { name: 'Reload dashboard' })
  await expect(reload).toBeFocused()
  await expect(page.locator('.app-row')).toHaveCount(0)
  await page.evaluate(() => { (window as unknown as { crash: boolean }).crash = false })
  await page.keyboard.press('Enter')
  await expect(page.getByText('Your browser cannot read device traffic')).toBeVisible()
  await page.getByRole('button', { name: 'Explore demo' }).click()
  await expect(page.locator('.app-row')).toHaveCount(6)
  expect(errors).toEqual([])
})

test('iOS states restrictions and opens only its own app settings', async ({ page }) => {
  await mockNative(page, 'ios')
  await page.goto('/')
  await expect(page.getByText('iOS protects other apps’ activity')).toBeVisible()
  await expect(page.locator('.app-row')).toHaveCount(0)
  await page.getByRole('button', { name: 'Open this app’s Settings' }).click()
  expect(await page.evaluate(() => (window as unknown as { nativeCalls: unknown[] }).nativeCalls))
    .toEqual([{ plugin: 'DeviceSettings', method: 'openAppSettings', args: undefined }])
})

const openPlan = (page: Page) => page.getByRole('button', { name: 'Plan & history' }).click()
const panel = (page: Page, name: string) => page.getByRole('region', { name, exact: true })
const callsTo = (page: Page, method: string) =>
  page.evaluate(method => (window as unknown as NativeWindow).nativeCalls.filter(call => call.method === method).map(call => call.args), method)
const storedKeys = (page: Page) => page.evaluate(() => Object.keys(localStorage).sort())

test('special access is listed, filtered and reviewed in Settings', async ({ page }, testInfo) => {
  await mockNative(page, 'android', { payload: { ...demoSnapshot(7), unavailableSpecialAccess: ['device-admin'] } })
  await page.goto('/')
  await page.getByRole('button', { name: 'App permissions', exact: true }).click()
  await expect(page.getByText('Android did not report device admin.')).toBeVisible()
  await page.getByRole('button', { name: 'Accessibility 1 of 6 app groups' }).click()
  await expect(page.locator('.app-row .app-name > strong')).toHaveText(['Web Browser'])
  await page.getByRole('button', { name: /^Web Browser/ }).click()
  await capture(page, testInfo, 'special-access')
  await page.getByRole('button', { name: 'Review in Settings' }).click()
  expect(await callsTo(page, 'openSpecialAccessSettings')).toEqual([{ access: 'accessibility' }])
})

test('demo plan, history, changes and exports stay sample-only and unstored', async ({ page }, testInfo) => {
  await page.goto('/')
  await openPlan(page)
  await expect(page.getByText('need the Android app')).toBeVisible()
  await page.getByRole('button', { name: 'Explore demo' }).click()
  await expect(panel(page, 'Data plan').locator('.meter')).toBeVisible()
  await expect(panel(page, 'What changed')).toContainText('New app Music')
  await expect(panel(page, 'What changed')).toContainText('Web Browser: Accessibility')
  await expect(panel(page, 'History').locator('tbody tr').first()).toContainText('of')
  await expect(page.getByRole('button', { name: 'Turn on blocking' })).toBeDisabled()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await capture(page, testInfo, 'plan-and-history')

  const downloading = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Export CSV' }).click()
  const download = await downloading
  expect(download.suggestedFilename()).toMatch(/^x-big-brother-sample-.*\.csv$/)
  const csv = await readFile(await download.path(), 'utf8')
  expect(csv).toContain('SAMPLE DATA')
  expect(csv).toContain('not carrier billing records')

  await page.evaluate(() => { window.print = () => undefined })
  await page.getByRole('button', { name: 'Print summary' }).click()
  await page.emulateMedia({ media: 'print' })
  await expect(page.locator('.print-report')).toBeVisible()
  await expect(page.locator('.print-report')).toContainText('not carrier billing records')
  await expect(page.locator('.shell')).toBeHidden()
  await page.emulateMedia({ media: 'screen' })
  await page.evaluate(() => dispatchEvent(new Event('afterprint')))
  await expect(page.locator('.print-report')).toHaveCount(0)
  expect(await storedKeys(page)).toEqual([])
})

test('Android plan and history are opt-in, survive a reload and can be wiped', async ({ page }) => {
  await mockNative(page, 'android', { payload: demoSnapshot(30) })
  await page.goto('/')
  await openPlan(page)
  await expect(panel(page, 'What changed')).toContainText('Background spike Streamline: 0 B → 1.6 GB')
  expect(await storedKeys(page)).toEqual([])
  await page.getByLabel('Mobile allowance (GB)').fill('2')
  await page.getByLabel('Resets on day').fill('5')
  await page.getByLabel(/Notify me/).check()
  await page.getByRole('button', { name: 'Save plan' }).click()
  await expect(panel(page, 'Data plan')).toContainText('1.6 GB of 2.0 GB')
  await expect(panel(page, 'Data plan')).toContainText('passed your 75% warning')
  expect(await callsTo(page, 'savePlan')).toEqual([{ allowanceBytes: 2 * 1024 ** 3, resetDay: 5, thresholds: [75, 90, 100], excluded: [], notify: true }])
  await page.getByText('Zero-rated or excluded apps (0)').click()
  await page.getByLabel('Exclude Streamline from plan').check()
  await page.getByRole('button', { name: 'Save plan' }).click()
  await expect(panel(page, 'Data plan')).toContainText('0 B of 2.0 GB')

  await page.getByRole('button', { name: 'Turn on history' }).click()
  await expect(page.getByText('History is on.')).toBeVisible()
  expect(await storedKeys(page)).toEqual(['xbb.history', 'xbb.plan'])
  await page.reload()
  await openPlan(page)
  await expect(panel(page, 'Data plan')).toContainText('0 B of 2.0 GB')
  await expect(panel(page, 'What changed')).toContainText('No new apps or sensitive access.')
  await page.getByLabel('Recorded history').check()
  await page.getByRole('button', { name: 'Export JSON' }).click()
  const [shared] = await callsTo(page, 'shareReport') as { filename: string; content: string }[]
  expect(shared.filename).toMatch(/^x-big-brother-device-.*\.json$/)
  expect(JSON.parse(shared.content).caveats.length).toBeGreaterThan(3)

  await page.getByRole('button', { name: 'Delete all local data' }).click()
  await page.getByRole('button', { name: 'Delete everything permanently' }).click()
  await expect(page.getByText('All local data deleted.')).toBeVisible()
  expect(await storedKeys(page)).toEqual([])
  expect(await callsTo(page, 'clearLocalData')).toHaveLength(1)
})

test('history comparisons skip a missing billing cycle', async ({ page }) => {
  await mockNative(page, 'android')
  await page.addInitScript(() => {
    const now = new Date()
    const today = now.toISOString().slice(0, 10)
    const older = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 2, 15)).toISOString().slice(0, 10)
    const day = { partial: false, unavailable: [], apps: { 'example.demo.socialclub': [0, 100] } }
    localStorage.setItem('xbb.history', JSON.stringify({
      version: 1, names: { 'example.demo.socialclub': 'Social Club' },
      days: { [today]: day, [older]: day },
      baseline: { takenAt: now.toISOString(), unknownSpecial: [], apps: { 'example.demo.socialclub': [] } },
    }))
  })
  await page.goto('/')
  await openPlan(page)
  await page.getByLabel('Recorded history').check()
  await expect(panel(page, 'History').locator('tbody tr').first().locator('td').last()).toHaveText('—')
})

test('history comparisons exclude partial days from daily averages and show their coverage', async ({ page }) => {
  await mockNative(page, 'android', { denied: true })
  await page.clock.install({ time: new Date('2026-03-20T12:00:00Z') })
  await page.addInitScript(() => {
    const day = (partial: boolean, mobile: number) => ({ partial, unavailable: [], apps: { 'example.demo.socialclub': [0, mobile] } })
    localStorage.setItem('xbb.history', JSON.stringify({
      version: 1,
      names: { 'example.demo.socialclub': 'Social Club' },
      days: {
        '2026-03-20': day(true, 10_000),
        '2026-03-19': day(false, 200),
        '2026-02-15': day(false, 100),
      },
      baseline: { takenAt: '2026-03-20T12:00:00Z', unknownSpecial: [], apps: { 'example.demo.socialclub': [] } },
    }))
  })
  await page.goto('/')
  await openPlan(page)
  await page.getByLabel('Recorded history').check()
  const rows = panel(page, 'History').locator('tbody tr')
  await expect(rows).toHaveCount(2)
  await expect(rows.first().locator('td').first()).toHaveText('1 complete, 1 partial of 20')
  await expect(rows.first().locator('td').last()).toHaveText('+100% per day')
})

test('newly available special access is added to the saved history baseline', async ({ page }) => {
  const snapshot = demoSnapshot(7)
  const baseline = takeBaseline({ ...snapshot, unavailableSpecialAccess: ['device-admin'] })
  const mail = snapshot.apps.find(app => app.name === 'Mail')!
  mail.specialAccess = [...mail.specialAccess, 'device-admin']
  snapshot.unavailableSpecialAccess = []
  await mockNative(page, 'android', { payload: snapshot })
  await page.addInitScript(baseline => {
    localStorage.setItem('xbb.history', JSON.stringify({
      version: 1,
      names: {},
      days: {},
      baseline,
    }))
  }, baseline)
  await page.goto('/')
  await openPlan(page)
  await expect(panel(page, 'What changed')).toContainText('No new apps or sensitive access.')
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('xbb.history')!).baseline)).toMatchObject({
    unknownSpecial: [],
    apps: { 'example.demo.mail': expect.arrayContaining(['device-admin']) },
  })
})

test('plan controls remain available after a snapshot read fails', async ({ page }) => {
  await mockNative(page, 'android', { fail: true })
  await page.addInitScript(() => localStorage.setItem('xbb.plan', JSON.stringify({
    allowanceBytes: 2 * 1024 ** 3, resetDay: 1, thresholds: [75, 90, 100], excluded: [], notify: false,
  })))
  await page.goto('/')
  await expect(page.getByRole('alert')).toContainText('Unable to read device data')
  await openPlan(page)
  await expect(panel(page, 'Data plan').getByRole('button', { name: 'Save plan' })).toBeVisible()
  await expect(panel(page, 'Data plan').getByRole('button', { name: 'Remove plan' })).toBeVisible()
  await expect(panel(page, 'Local data').getByRole('button', { name: 'Delete all local data' })).toBeVisible()
})

test('a late alert-status read cannot overwrite a confirmed plan save', async ({ page }) => {
  await mockNative(page, 'android', { holdAlertStatus: true })
  await page.goto('/')
  await openPlan(page)
  await page.getByLabel('Mobile allowance (GB)').fill('2')
  await page.getByLabel(/Notify me/).check()
  await page.getByRole('button', { name: 'Save plan' }).click()
  await expect(page.getByText('Plan saved on this device.')).toBeVisible()
  await page.evaluate(() => (window as unknown as NativeWindow).releaseAlertStatus?.())
  await expect(panel(page, 'Data plan')).not.toContainText('Notifications are blocked')
})

test('failed alert shutdown keeps the saved plan available for retry', async ({ page }) => {
  await mockNative(page, 'android', { failStoppingAlerts: true })
  await page.addInitScript(() => localStorage.setItem('xbb.plan', JSON.stringify({
    allowanceBytes: 2 * 1024 ** 3, resetDay: 1, thresholds: [75, 90, 100], excluded: [], notify: true,
  })))
  await page.goto('/')
  await openPlan(page)
  await page.getByRole('button', { name: 'Remove plan' }).click()
  await expect(page.locator('.plan-message')).toContainText('Android could not stop plan alerts')
  expect(await page.evaluate(() => localStorage.getItem('xbb.plan'))).not.toBeNull()
  await expect(page.getByRole('button', { name: 'Remove plan' })).toBeVisible()
})

test('plan removal clears native alerts before deleting local plan data', async ({ page }) => {
  await mockNative(page, 'android')
  await page.addInitScript(() => localStorage.setItem('xbb.plan', JSON.stringify({
    allowanceBytes: 2 * 1024 ** 3, resetDay: 1, thresholds: [75, 90, 100], excluded: [], notify: true,
  })))
  await page.goto('/')
  await openPlan(page)
  await page.getByRole('button', { name: 'Remove plan' }).click()
  await expect(page.locator('.plan-message')).toContainText('Plan removed.')
  expect(await page.evaluate(() => localStorage.getItem('xbb.plan'))).toBeNull()
  expect(await callsTo(page, 'savePlan')).toEqual([{
    allowanceBytes: 2 * 1024 ** 3, resetDay: 1, thresholds: [], excluded: [], notify: false,
  }])
})

test('plan removal reports stopped Android alerts when local deletion fails', async ({ page }) => {
  await mockNative(page, 'android')
  await page.addInitScript(() => {
    localStorage.setItem('xbb.plan', JSON.stringify({
      allowanceBytes: 2 * 1024 ** 3, resetDay: 1, thresholds: [75, 90, 100], excluded: [], notify: true,
    }))
    const removeItem = Storage.prototype.removeItem
    Storage.prototype.removeItem = function (key) {
      if (key === 'xbb.plan') throw new DOMException('Storage is unavailable', 'SecurityError')
      removeItem.call(this, key)
    }
  })
  await page.goto('/')
  await openPlan(page)
  await page.getByRole('button', { name: 'Remove plan' }).click()
  await expect(page.locator('.plan-message')).toContainText('Android alerts are off')
  await expect(page.locator('.plan-message')).toContainText('saved plan could not be removed')
  expect(await page.evaluate(() => localStorage.getItem('xbb.plan'))).not.toBeNull()
  expect(await callsTo(page, 'savePlan')).toEqual([{
    allowanceBytes: 2 * 1024 ** 3, resetDay: 1, thresholds: [], excluded: [], notify: false,
  }])
  await expect(page.getByRole('button', { name: 'Remove plan' })).toBeVisible()
})

test('history-only deletion remains retryable after a storage failure', async ({ page }) => {
  await mockNative(page, 'android')
  await page.addInitScript(() => {
    const target = window as unknown as NativeWindow
    let failHistoryRemoval = true
    target.allowHistoryRemoval = () => { failHistoryRemoval = false }
    localStorage.setItem('xbb.history', '{damaged')
    const removeItem = Storage.prototype.removeItem
    Storage.prototype.removeItem = function (key) {
      if (key === 'xbb.history' && failHistoryRemoval) throw new DOMException('Storage is unavailable', 'SecurityError')
      removeItem.call(this, key)
    }
  })
  await page.goto('/')
  await openPlan(page)
  await page.getByRole('button', { name: 'Turn off and delete history' }).click()
  await page.getByRole('button', { name: 'Delete history permanently' }).click()
  await expect(page.locator('.plan-message')).toContainText('History could not be deleted')
  expect(await page.evaluate(() => localStorage.getItem('xbb.history'))).toBe('{damaged')
  await expect(page.getByRole('button', { name: 'Delete history permanently' })).toBeVisible()

  await page.evaluate(() => (window as unknown as NativeWindow).allowHistoryRemoval?.())
  await page.getByRole('button', { name: 'Delete history permanently' }).click()
  await expect(page.locator('.plan-message')).toContainText('History deleted from this device.')
  expect(await page.evaluate(() => localStorage.getItem('xbb.history'))).toBeNull()
})

for (const platform of ['web', 'ios'] as const) {
  test(`${platform} saves and removes a locally saved plan without an Android bridge`, async ({ page }) => {
    if (platform === 'ios') await mockNative(page, 'ios')
    await page.goto('/')
    await openPlan(page)
    await page.getByLabel('Mobile allowance (GB)').fill('2')
    await page.getByLabel(/Notify me/).check()
    await page.getByRole('button', { name: 'Save plan' }).click()
    await expect(page.locator('.plan-message')).toContainText('Plan saved on this device.')
    await expect(page.locator('.plan-message')).toContainText('Notifications are available only in the Android app.')
    await expect(page.getByRole('button', { name: 'Remove plan' })).toBeVisible()
    expect(JSON.parse((await page.evaluate(() => localStorage.getItem('xbb.plan')))!)).toMatchObject({ notify: true })
    const callsBefore = platform === 'ios' ? await callsTo(page, 'savePlan') : []
    await page.getByRole('button', { name: 'Remove plan' }).click()
    await expect(page.locator('.plan-message')).toContainText('Plan removed.')
    expect(await page.evaluate(() => localStorage.getItem('xbb.plan'))).toBeNull()
    if (platform === 'ios') expect(await callsTo(page, 'savePlan')).toEqual(callsBefore)
  })
}

for (const platform of ['web', 'ios'] as const) {
  test(`${platform} deletes local plan and history without an Android bridge`, async ({ page }) => {
    if (platform === 'ios') await mockNative(page, 'ios')
    await page.addInitScript(() => localStorage.setItem('xbb.history', 'history'))
    await page.goto('/')
    await openPlan(page)
    await page.getByLabel('Mobile allowance (GB)').fill('2')
    await page.getByRole('button', { name: 'Save plan' }).click()
    await expect(page.locator('.plan-message')).toContainText('Plan saved on this device.')
    await page.getByRole('button', { name: 'Delete all local data' }).click()
    await page.getByRole('button', { name: 'Delete everything permanently' }).click()
    await expect(page.locator('.plan-message')).toContainText('All local data deleted.')
    expect(await page.evaluate(() => [localStorage.getItem('xbb.plan'), localStorage.getItem('xbb.history')])).toEqual([null, null])
    if (platform === 'ios') expect(await callsTo(page, 'clearLocalData')).toEqual([])
  })
}

test('delete-all reflects partial removal and can be retried', async ({ page }) => {
  await mockNative(page, 'android')
  await page.addInitScript(() => {
    const target = window as unknown as NativeWindow
    target.setBlockingState?.({ enabled: true, rules: { 'example.demo.socialclub': ['wifi'] }, stopped: null })
    let failPlanRemoval = true
    target.allowPlanRemoval = () => { failPlanRemoval = false }
    localStorage.setItem('xbb.history', 'history-data')
    localStorage.setItem('xbb.plan', JSON.stringify({
      allowanceBytes: 2 * 1024 ** 3, resetDay: 1, thresholds: [75, 90, 100], excluded: [], notify: true,
    }))
    const removeItem = Storage.prototype.removeItem
    Storage.prototype.removeItem = function (key) {
      if (key === 'xbb.plan' && failPlanRemoval) throw new DOMException('Storage is unavailable', 'SecurityError')
      removeItem.call(this, key)
    }
  })
  await page.goto('/')
  await openPlan(page)
  await expect(page.getByText('Blocking is on', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Delete all local data' }).click()
  await page.getByRole('button', { name: 'Delete everything permanently' }).click()
  await expect(page.locator('.plan-message')).toContainText('Android alerts and blocking are off')
  await expect(page.locator('.plan-message')).toContainText('Could not confirm deletion of plan')
  expect(await page.evaluate(() => [localStorage.getItem('xbb.history'), localStorage.getItem('xbb.plan')?.length])).toEqual([null, expect.any(Number)])
  await expect(page.getByText('Blocking is off', { exact: true })).toBeVisible()

  await page.evaluate(() => (window as unknown as NativeWindow).allowPlanRemoval?.())
  await page.getByRole('button', { name: 'Delete everything permanently' }).click()
  await expect(page.locator('.plan-message')).toContainText('All local data deleted.')
  expect(await page.evaluate(() => [localStorage.getItem('xbb.history'), localStorage.getItem('xbb.plan')])).toEqual([null, null])
})

test('background spikes disclose incomplete network availability', async ({ page }) => {
  await mockNative(page, 'android', { unavailableUsage: true })
  await page.goto('/')
  await openPlan(page)
  await expect(panel(page, 'What changed')).toContainText('Incomplete comparison')
  await expect(panel(page, 'What changed')).toContainText('traffic may be omitted')
})

test('damaged history is reported and never overwritten', async ({ page }) => {
  await mockNative(page, 'android')
  await page.addInitScript(() => localStorage.setItem('xbb.history', '{broken'))
  await page.goto('/')
  await openPlan(page)
  await expect(panel(page, 'History')).toContainText('Stored history is damaged')
  expect(await page.evaluate(() => localStorage.getItem('xbb.history'))).toBe('{broken')
  await expect(page.getByRole('button', { name: 'Turn on history' })).toHaveCount(0)
})

test('blocking is off by default, warns about the VPN slot and confirms its state', async ({ page }) => {
  await mockNative(page, 'android')
  await page.goto('/')
  await openPlan(page)
  const blocking = panel(page, 'App blocking')
  await expect(blocking).toContainText('Blocking is off · no app is blocked')
  await expect(blocking).toContainText('Turning this on disconnects any other VPN')
  await expect(blocking).toContainText('Rules follow Android’s default network')
  await expect(blocking).toContainText('They do not enforce separate rules for sockets bound to another simultaneous network')
  const turnOn = page.getByRole('button', { name: 'Turn on blocking' })
  await expect(turnOn).toBeDisabled()
  await blocking.getByText('Apps to block (0)').click()
  await page.getByLabel('Block Mail: Roaming only').check()
  await turnOn.click()
  await expect(blocking).toContainText('Blocking is on')
  expect((await callsTo(page, 'setBlocking')).at(-1)).toEqual({ enabled: true, rules: { 'example.demo.mail': ['roaming'] } })
  await page.getByRole('button', { name: 'Turn off blocking' }).click()
  await expect(blocking).toContainText('Blocking is off')
})

test('blocking status refreshes while visible and on return from the background', async ({ page }) => {
  await mockNative(page, 'android')
  await page.clock.install()
  await page.goto('/')
  await openPlan(page)
  const blocking = panel(page, 'App blocking')
  await expect(blocking).toContainText('Blocking is off')
  await page.evaluate(() => (window as unknown as NativeWindow).setBlockingState?.({
    enabled: true, rules: { 'example.demo.mail': ['wifi'] }, stopped: null,
  }))
  await page.clock.runFor(5_000)
  await expect(blocking).toContainText('Blocking is on')

  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true })
    document.dispatchEvent(new Event('visibilitychange'))
    ;(window as unknown as NativeWindow).setBlockingState?.({ enabled: false, rules: {}, stopped: 'revoked' })
  })
  const before = (await callsTo(page, 'getBlocking')).length
  await page.clock.runFor(10_000)
  expect((await callsTo(page, 'getBlocking')).length).toBe(before)
  await expect(blocking).toContainText('Blocking is on')
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: false })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await expect(blocking).toContainText('Blocking is off')
  await expect(blocking).toContainText('All apps are online.')
})

test('blocking that Android refuses is shown as off', async ({ page }) => {
  await mockNative(page, 'android', { noVpn: true })
  await page.goto('/')
  await openPlan(page)
  await page.getByText('Apps to block (0)').click()
  await page.getByLabel('Block Mail: Wi-Fi').check()
  await page.getByRole('button', { name: 'Turn on blocking' }).click()
  await expect(page.getByText('Blocking did not start. No app is blocked.')).toBeVisible()
  await expect(panel(page, 'App blocking')).toContainText('All apps are online.')
})
