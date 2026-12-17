import { expect, test } from '@playwright/test';
import { registerWithPasskey } from './passkey.ts';

test('a flagged payment can be reported and followed', async ({ page }) => {
  await registerWithPasskey(page, 'Cases person', 'cases-person@example.com');
  await page.getByRole('link', { name: 'Cases' }).click();
  await page.getByRole('link', { name: 'Skyways Airlines' }).click();
  await expect(page.getByRole('heading', { name: 'Payment trail' })).toBeVisible();
  await expect(page.getByText('Status: open')).toBeVisible();
  await page.getByRole('button', { name: 'Report this' }).click();
  await expect(page.getByText('Status: investigating')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Stop further spending' })).toBeVisible();
  await page.getByRole('button', { name: 'I recognize this' }).click();
  await expect(page.getByText('This case is resolved.')).toBeVisible();
});
