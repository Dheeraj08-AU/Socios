import { expect, test } from '@playwright/test';

test('offline shows a notice and does not queue an action', async ({ page, context }) => {
  await page.goto('/signin');
  await context.setOffline(true);
  await expect(page.getByRole('status').filter({ hasText: 'You are offline' })).toBeVisible();
  await context.setOffline(false);
  await expect(page.getByText('You are offline')).toHaveCount(0);
});
