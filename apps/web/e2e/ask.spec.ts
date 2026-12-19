import { expect, test } from '@playwright/test';
import { registerWithPasskey } from './passkey.ts';

test('ask works with memory off and labels the summary when memory is on', async ({ page }) => {
  await registerWithPasskey(page, 'Ask person', 'ask-person@example.com');
  await page.getByRole('link', { name: 'Ask' }).click();
  await page.getByLabel('Question').fill('What did I spend on groceries?');
  await page.getByRole('button', { name: 'Ask' }).click();
  await expect(page.getByText('Memory is off or unavailable. HIAB still works without it.')).toBeVisible();

  await page.getByText('Ask person').click();
  await page.getByRole('link', { name: 'Account' }).click();
  await expect(page.getByText('Memory is off.')).toBeVisible();
  await page.getByRole('button', { name: 'Turn memory on' }).click();
  await expect(page.getByText('Memory is on.')).toBeVisible();

  await page.getByRole('link', { name: 'Ask' }).click();
  await page.getByLabel('Question').fill('What did I spend on groceries?');
  await page.getByRole('button', { name: 'Ask' }).click();
  await expect(page.getByText('AI summary')).toBeVisible();
  await expect(page.getByText('Amounts below come from the payment records, not from the summary.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'FreshMart' })).toBeVisible();
});
