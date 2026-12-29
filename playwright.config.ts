import { defineConfig, devices } from '@playwright/test';
import { existsSync } from 'node:fs';

const executable =
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ||
  (existsSync('/usr/bin/google-chrome') ? '/usr/bin/google-chrome' : undefined);
const production = process.env.PLAYWRIGHT_PRODUCTION === '1';
const port = Number(process.env.PLAYWRIGHT_PORT || 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PLAYWRIGHT_PORT');
const baseURL = `http://127.0.0.1:${port}`;
export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  workers: 2,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  use: {
    baseURL,
    // Tests that need offline readiness opt into installation in their own contexts.
    // Blocking it also keeps routed media requests visible to Playwright.
    serviceWorkers: 'block',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: {
        browserName: 'chromium',
        viewport: { width: 1440, height: 1000 },
        launchOptions: { executablePath: executable, args: ['--no-sandbox'] },
      },
    },
    // Safari's engine, on a phone, for the few tests of things it does its own way.
    { name: 'safari', grep: /@safari/, use: devices['iPhone 15'] },
  ],
  webServer: {
    command: `${production ? 'npm run start' : 'npm run dev'} -- --port ${port} --hostname 127.0.0.1`,
    url: baseURL,
    reuseExistingServer: !process.env.CI && !production,
    timeout: 120_000,
  },
});
