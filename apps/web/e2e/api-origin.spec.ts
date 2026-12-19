import { expect, test } from '@playwright/test';
import { registerWithPasskey } from './passkey.ts';

test('a forged Host header does not change where the page reads agents', async ({ page }) => {
  await registerWithPasskey(page, 'Origin check', 'origin-check@example.com');
  const response = await page.request.get('/agents', { headers: { host: '127.0.0.1:9' } });
  expect(response.ok()).toBe(true);
  expect(await response.text()).toContain('Grocery bot');
});
