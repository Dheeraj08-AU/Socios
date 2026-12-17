import { expect, test } from '@playwright/test';
import { registerWithPasskey } from './passkey.ts';

test('alerts can be dismissed and reopened from the notification list', async ({ page }) => {
  await registerWithPasskey(page, 'Alerts person', 'alerts-person@example.com');
  const alert = page.locator('.notification-alert').filter({ hasText: 'Payment failed' });
  await expect(alert).toBeVisible();
  await expect(alert.getByText('FreshMart')).toBeVisible();
  await alert.getByRole('button', { name: 'Dismiss' }).click();
  await expect(alert).toHaveCount(0);
  await page.getByRole('link', { name: 'Alerts' }).click();
  await expect(page.getByRole('heading', { name: 'Notifications' })).toBeVisible();
  const list = page.locator('main ul.stack');
  await expect(list.getByRole('heading', { name: 'Payment failed' })).toBeVisible();
  await expect(list.getByText('This alert has no details link.')).toBeVisible();
  await list.locator('article').filter({ hasText: 'Payment failed' }).getByRole('link', { name: 'Open details' }).click();
  await expect(page.getByRole('heading', { name: 'FreshMart' })).toBeVisible();
});
