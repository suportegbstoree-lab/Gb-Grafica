import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

export default defineConfig({
  ...base,
  workers: 1,
  testMatch: ['store-account-mobile.spec.ts', 'account-password.spec.ts'],
  use: { ...base.use, ...devices['iPhone 13'], browserName: 'webkit', launchOptions: {}, video: 'off' },
});
