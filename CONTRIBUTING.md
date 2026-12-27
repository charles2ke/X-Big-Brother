# Contributing

## Setup and checks

Use Node.js 22.13+ and npm. Install the locked dependencies and run the local checks:

```sh
npm ci
npm run lint
npm test
npm run build
npx playwright install chromium
npm run test:e2e
```

Playwright tests start the built site through `npm run preview`; build before running them. For native changes, follow the Android and iOS build instructions in the [README](README.md#android) and [README](README.md#ios).

## Changes and pull requests

- Keep changes consistent with the local-only design: do not add accounts, remote collection, analytics, or external runtime dependencies without updating the privacy and security documentation.
- Use synthetic device and traffic data in tests, screenshots, and reports. Do not commit credentials, signing files, real device inventories, or traffic records.
- Include focused tests for behavior changes and describe platform/device coverage that was not available.
- Run the applicable checks above before opening a pull request.

Report vulnerabilities through the private process in [SECURITY.md](SECURITY.md); do not include vulnerability details in a public issue.
