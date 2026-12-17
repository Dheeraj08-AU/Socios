import { expect, test } from '@playwright/test';
import { registerWithPasskey } from './passkey.ts';

test('upcoming shows open payments and recurring charges as not completed', async ({ page }) => {
  await registerWithPasskey(page, 'Upcoming person', 'upcoming-person@example.com');
  await page.getByRole('link', { name: 'Upcoming' }).click();
  await expect(page.getByRole('heading', { name: 'Upcoming' })).toBeVisible();
  await expect(page.getByText('They are not completed payments.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'FreshMart' }).first()).toBeVisible();
  await expect(page.getByText('Scheduled, not paid').first()).toBeVisible();
  await expect(page.getByText('You need to cancel this with the merchant')).toBeVisible();
});
