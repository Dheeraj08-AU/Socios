import { expect, test } from '@playwright/test';

test('a forged Host header does not change where the page reads agents', async ({ request }) => {
  const response = await request.get('/agents', { headers: { host: '127.0.0.1:9' } });
  expect(response.ok()).toBe(true);
  expect(await response.text()).toContain('Grocery bot');
});
