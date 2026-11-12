import { defineConfig } from '@playwright/test';
// Standalone admin UI verification: real auth/CSRF/routes/EJS, injected in-memory
// operations. The application server, MongoDB and external providers never start.
export default defineConfig({ testDir: 'e2e-notifications-admin', workers: 1, retries: 0,
  reporter: 'list', use: { browserName: 'chromium', viewport: { width: 1280, height: 900 } } });
