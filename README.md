# X Big Brother

[![Sponsor](https://img.shields.io/badge/Sponsor-charles2ke-ea4aaa?logo=githubsponsors)](https://github.com/sponsors/charles2ke)

**Your data. Your control.** A local-only Android and iOS app for understanding network usage and reviewing app permissions, built with React, TypeScript, and Capacitor. The same dashboard also runs as a static web build, with browser limitations stated up front.

![Desktop traffic dashboard](docs/screenshots/desktop-traffic.png)

> Playwright capture of **fictional demo data**, not a real device.
> More views: [mobile traffic](docs/screenshots/mobile-traffic.png) · [desktop permissions](docs/screenshots/desktop-permissions.png) · [mobile permissions](docs/screenshots/mobile-permissions.png)

## Quick start

Requires Node.js 24+ and npm.

```sh
npm ci
npm run dev
```

The browser opens an honest unavailable-data state, because a web page cannot read another app’s traffic. Select **Explore demo** to walk through the dashboard with clearly labeled fictional apps. No accounts, remote fonts, external APIs, or analytics are involved, and demo mode is never persisted.

| I want to… | Go to |
| --- | --- |
| Learn the dashboard controls | [Using the dashboard](#using-the-dashboard) |
| Know what the app can and cannot measure | [What it can actually do](#what-it-can-actually-do) |
| Understand accuracy caveats | [Coverage and accuracy](#coverage-and-accuracy) |
| Build the static web dashboard | [Web](#web) |
| Build and run the Android app | [Android](#android) |
| Build and run the iOS app | [iOS](#ios) |
| Run checks locally | [Tests and CI](#tests-and-ci) |
| Cut a release | [Publish packages and release](#publish-packages-and-release) |
| Contribute | [CONTRIBUTING.md](CONTRIBUTING.md) |
| Report a vulnerability | [SECURITY.md](SECURITY.md) |

## Using the dashboard

- **Traffic overview** and **App permissions** are separate workspace views; the header always states whether you are seeing on-device, iOS-limited, browser-preview, or demo data.
- **Last 7 / Last 30 days**, the **All networks / Wi-Fi / Mobile** filter, the **Received + sent / Received / Sent** direction filter, and the **All app states / Foreground / Background** filter apply to the chart, its insights, and the app list together. The Wi-Fi and Mobile cards always show received (↓) and sent (↑) bytes across all app states.
- **App state** follows Android’s own classification: **Foreground** is traffic while an app was on screen or running a foreground service (such as music or navigation); everything else is **Background**. With a direction or app state selected, each app row shows the selection’s share of that app’s traffic.
- Above the chart, insights show the **daily average** (today counts as a partial day), the **peak day**, either the received/sent split or the selected direction and app state’s share of all traffic, and with **All app states** the **background share**.
- Choose a chart day (click, tap, or focus it and use ←/→, Home, End, then Enter) to list that day’s **top apps** with their share; **Close day** returns focus to the chart.
- Selecting an app narrows the chart to that app group and reveals its permission list; **Show all apps** returns to the combined view. If a day is chosen, the selected app is highlighted among that day’s top apps.
- The app list can be sorted (**Highest usage** or **Name** for traffic; **Most sensitive access** or **Name** for permissions), shows each app group’s share as a bar, and can be filtered with the search box (name or package ID) and cleared with the × button.
- On **App permissions**, **Sensitive access** counts the app groups granted each runtime permission category, grouped as in Android’s permission manager (camera, microphone, location, contacts, nearby devices, and more). Choose a category to list only those app groups, and **Clear filter** to show all again. Search also matches permission names, IDs, and categories, such as “microphone” or “nearby”.
- Each app’s permission list shows sensitive runtime permissions first and keeps routine ones, such as network access, under **Other permissions**.
- **View daily values** exposes the same chart data as an accessible table, and **Coverage & reporting limitations** lists anything the OS could not report.
- **Refresh** keeps the current numbers on screen until the new read finishes. Failed reads, including device data that fails validation, show an alert with a **Try again** action instead of stale, partial, or zeroed numbers. If the dashboard itself hits an unexpected error, **Reload dashboard** starts it fresh.
- Keyboard users get a **Skip to dashboard** link, visible focus rings, and a polite live region that announces refreshes and the chosen day.

## What it can actually do

| Capability | Android | iOS |
| --- | --- | --- |
| Wi-Fi and mobile traffic by app, received and sent | OS-reported received and sent bytes for visible launcher-app UIDs, after you grant Usage access. Mobile requires Android 10+. | Not available for other apps through public iOS APIs. |
| Foreground and background traffic | OS-reported app state of each app’s traffic, from the same Usage access statistics; no extra permission. | Not available for other apps through public iOS APIs. |
| Daily trends | Last 7 or 30 UTC days, including partial today; select an app, network, direction, and app state, plus a day for its top apps. | Clearly labeled fictional demo only. |
| Permission inventory | Declared permission grant flags for visible apps, even without Usage access, with runtime permissions grouped into Android’s permission categories. | Cannot inspect other apps’ permission grants. |
| Stop a permission | Opens the selected app’s Android Settings, where **you** revoke eligible permissions. | Opens this app’s Settings; guidance directs you to Privacy & Security for other apps. |
| Device-wide packet capture or traffic blocking | Not implemented. No VPN, root, or interception. | Not implemented. No Network Extension entitlement. |

**An ordinary third-party app cannot promise to track all traffic or revoke every permission on either platform.** This project does not bypass OS isolation, decrypt traffic, infer data sharing from byte counts, or silently populate real dashboards with sample data.

### Coverage and accuracy

- Android uses `NetworkStatsManager.querySummary` on a background worker, one query per network per UTC day. Received (rx) and sent (tx) bytes are reported separately; totals are their sum.
- Each statistics bucket also carries Android’s app state. Buckets marked foreground count as **Foreground** and all others as **Background**. Android decides the state, so an app running a foreground service counts as foreground while off screen. Background traffic is not evidence of misuse: syncing, notifications, and downloads legitimately run there.
- Android 8–9 expose Wi-Fi only here: mobile queries would need phone identifiers, which this app deliberately does not request. On Android 10+, a null subscriber ID requests aggregate mobile statistics without reading SIM identifiers.
- Totals cover **visible launcher apps in the current profile**, not device totals. Hidden/system apps, uninstalled apps, and other profiles may be missing. Package visibility is limited rather than requesting `QUERY_ALL_PACKAGES`.
- Shared-UID packages form one app group to avoid double-counting. Their traffic cannot be separated; hidden siblings may contribute. Permissions are combined across the visible packages in the group.
- Network statistics can lag, use coarse reporting buckets, vary by OS/OEM, and differ from carrier bills. Daily values are OS estimates, not exact packet timestamps. VPN, tethering, dual-SIM, and work-profile attribution depend on Android.
- Inaccessible networks are labeled **Unavailable**, not measured zero. A failed refresh clears old data and offers retry. Device data with inconsistent counters, such as sent or background bytes exceeding the total, is rejected as a whole rather than partly shown.
- Permission flags do not capture all App Ops, special access, one-time grants, or background restrictions. Some normal/system permissions cannot be revoked; system Settings remains authoritative.
- **Sensitive access** covers granted runtime permissions only. Special access (such as accessibility, usage access, display over other apps, or notification access) is not counted, so an app with no sensitive grant can still hold powerful access. Permissions an OEM or app defines itself are listed under **Other permissions**.
- iOS Settings → **Cellular** shows system-maintained cellular usage. Settings → **Privacy & Security** manages categories of permissions. iOS does not offer this app public APIs for an all-app Wi-Fi history or permission inventory.

## Web

The same dashboard ships as a static web build. It is the Android/iOS app’s interface without device access: **a web page cannot read another app’s traffic or permissions**, so it shows the browser-preview state plus clearly labeled fictional demo data.

```sh
npm ci
npm run build
npm run preview
```

`dist/` is a self-contained static bundle with relative asset URLs, so it can be served from a domain root or any subpath by any static host. It needs no server-side runtime, database, or API.

Pushes to `main` publish `dist/` to GitHub Pages via `.github/workflows/pages.yml`. Enable it once in **Settings → Pages → Build and deployment → GitHub Actions**; the workflow can also be started manually. The bundled Content Security Policy keeps the deployed page limited to same-origin assets, and no data leaves the browser.

## Android

Requires Android Studio, JDK 21, and the Android SDK matching `android/variables.gradle` (compile/target SDK 37). Minimum Android version is 8.0 / API 26 with Android System WebView 89+; Android 10+ is recommended for both networks.

```sh
npm ci
npm run mobile:sync
npm run android
```

In Android Studio, run the `app` configuration on a device/emulator. On the device, select **Open usage settings**, enable Usage access for **X Big Brother**, then return and refresh if needed. Usage access is optional and can be withdrawn in Settings at any time.

Command-line debug APK and unit tests:

```sh
npm run build
npx cap sync android
cd android
./gradlew assembleDebug testDebugUnitTest lintDebug
```

Set `JAVA_HOME` to JDK 21 and `ANDROID_HOME` to your SDK, or configure an untracked `android/local.properties`. APK output: `android/app/build/outputs/apk/debug/app-debug.apk`. Use your own signing configuration for releases; never commit keystores.

## iOS

Requires macOS, Xcode with Swift 6 and iOS 16+ SDK support compatible with Capacitor 9, and an Apple development team for physical-device signing. Linux cannot compile/sign the iOS app.

```sh
npm ci
npm run mobile:sync
npm run ios
```

Choose the `App` scheme, set your signing team and a unique bundle identifier, then run on a simulator or device. Dependencies use Swift Package Manager. The native `DeviceSettings` bridge uses only `UIApplication.openSettingsURLString`, not private Settings URL schemes. The app has no tracking or data-collection declarations and requests no sensitive iOS permissions.

For an unsigned simulator build on macOS:

```sh
xcodebuild -project ios/App/App.xcodeproj -scheme App -configuration Debug \
  -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' \
  CODE_SIGNING_ALLOWED=NO build
```

Native projects are checked in; generated web assets are not. Always run `npm run mobile:sync` after changing the dashboard. Platform-specific sync commands can be used when only one native toolchain is available.

## Tests and CI

```sh
npm run lint
npm test
npm run build
npx playwright install chromium
npm run test:e2e
```

Unit tests cover formatting, UTC windows, aggregation, received/sent and foreground/background splits, filtering and sorting, daily insights, permission categories, device data validation, and deterministic demo data. Android JUnit tests cover per-direction and background byte accounting, the bridge’s day fields, omitted empty days, and overflow checks. Playwright exercises desktop/mobile layouts, demo navigation, per-app trends, the direction and app state filters, day drill-down by pointer and keyboard, sensitive-access filters, permission search, unavailable states, refresh/busy/failed/malformed reads, a 300-app inventory, crash recovery, and mocked Android/iOS bridge contracts. **Mocked browser tests are not native-device tests.**

`android/app/src/androidTest` holds an instrumented check of the real snapshot contract. It needs a device or emulator (`./gradlew connectedDebugAndroidTest`), so CI does not run it.

GitHub Actions runs these checks, Android build/unit tests/lint, and an unsigned iOS simulator build. The `playwright-report-and-screenshots` artifact contains HTML results and screenshot attachments for both viewports; `android-debug-apk` contains the installable debug build.

Before releasing, test on physical Android devices (usage granted/denied/revoked, Wi-Fi/mobile activity, multiple SIMs, shared UIDs, refresh after permission changes) and iOS (Settings navigation, background/foreground, safe-area layout). The app has not been certified for store distribution; store disclosures, branding/signing, and device validation remain release responsibilities.

### Production readiness scope

- **Dependencies:** direct npm dependencies are pinned and locked; Dependabot checks npm, Gradle, and GitHub Actions weekly. CI fails on high or critical npm advisories.
- **CI and security scanning:** pull requests run lint, unit/browser tests, builds, and native checks. GitHub's default CodeQL setup is currently enabled. The repository-managed CodeQL matrix is gated off to avoid conflicting SARIF uploads; a maintainer must switch CodeQL to advanced setup and set the `CODEQL_ADVANCED_SETUP` repository variable to `true` before enabling that workflow.
- **Secrets:** the app requires no credentials or runtime secrets. Release artifacts are unsigned; keep any future signing material in a secret store, never in the repository.
- **Security review:** the app has no accounts, backend API, or database, so server authentication/authorization and database controls are not applicable. Android access is user-granted through system settings, and native bridge data is validated before display.
- **Observability and environments:** centralized logs, metrics, service health endpoints, and server-side environment separation are not applicable to this offline client. Errors stay on-device and offer recovery; no error telemetry is sent.
- **Performance and reliability:** server timeouts, retries, and graceful server shutdown are not applicable. Refresh failures can be retried, native reads run off the UI thread, and browser tests include a 300-app inventory. Real-device/OEM validation remains a release check.
- **Documentation:** this README, [CONTRIBUTING.md](CONTRIBUTING.md), and [SECURITY.md](SECURITY.md) describe setup, architecture, release responsibilities, and vulnerability reporting. A `LICENSE` is intentionally not supplied until the maintainer selects the project’s legal terms.
- **Releases:** tagged builds are versioned and include package checksums. Published change notes are available for [v1.3](https://github.com/charles2ke/X-Big-Brother/releases/tag/v1.3) and [v1.4](https://github.com/charles2ke/X-Big-Brother/releases/tag/v1.4); maintainers should summarize changes in future release notes. The release workflow publishes only the web bundle and unsigned Android packages; the unsigned iOS simulator build is a CI check, not a published release artifact. Bit-for-bit reproducibility is not applicable to this milestone: reproducible-build infrastructure is not part of this client-readiness scope. iOS store publishing is not configured. Signed/store-ready distribution remains out of scope until release owners provide signing, disclosure, and device-validation decisions.

## Publish packages and release

`.github/workflows/release.yml` packages a release after the same checks CI runs. Push a `vMAJOR.MINOR.PATCH` tag (or start the workflow manually with a version to build packages without publishing):

```sh
git tag v1.0.0
git push origin v1.0.0
```

The workflow builds the dashboard, syncs Capacitor, runs `assembleRelease bundleRelease`, and publishes these files to a GitHub release for the tag:

- `x-big-brother-web-<version>.tar.gz`: built web bundle.
- `x-big-brother-<version>-unsigned.apk` and `x-big-brother-<version>-unsigned.aab`: Android release builds.
- `SHA256SUMS.txt`: checksums of the packages above.

Android packages are **unsigned**: sign them with your own keystore before distributing or uploading to Google Play, and never commit keystores or store credentials. iOS builds are not published because they need macOS, Xcode, and an Apple signing identity; build and upload those from a signed local or self-hosted macOS environment.

## Project layout

- `src/`: dashboard, native bridge contracts, and pure data helpers.
- `android/app/src/main/java/ke/charles/xbigbrother/`: native traffic and permission inventory.
- `ios/App/App/`: native iOS app and safe Settings bridge.
- `tests/`: unit and Playwright browser tests.
- `.github/workflows/ci.yml`: repeatable validation and screenshot artifacts.
- `.github/workflows/pages.yml`: static web deployment to GitHub Pages.
- `.github/workflows/release.yml`: tagged release packaging and publishing.
- `.github/workflows/codeql.yml`: CodeQL analysis of Actions, JavaScript/TypeScript, Java/Kotlin, and Swift (pushes to `main`, pull requests, weekly, or manual).

## Privacy and security

Measurements and app/permission inventory are read on demand and retained only in process memory. No database, export, remote collection, packet contents, URLs, SIM identifiers, or browsing history is collected. Closing the app clears the dashboard; Android’s own counters remain managed by the OS. Refresh and returning from Settings re-read state.

Release web content is bundled locally and restricted with a Content Security Policy. No remote WebView navigation allowlist is configured. Android backups are disabled and cleartext traffic is disallowed. Development Fast Refresh relaxes the page CSP only in Vite’s development server; do not distribute that server as an app.

See [SECURITY.md](SECURITY.md) for scope, limitations, and private vulnerability reporting.
