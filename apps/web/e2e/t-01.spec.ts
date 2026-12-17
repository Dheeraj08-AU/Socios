import { expect, test, type Page } from '@playwright/test';
import { registerWithPasskey } from './passkey.ts';

const firstAgent = 'T-01 first agent';
const secondAgent = 'T-01 second agent';

test.describe('T-01 permission lifecycle against mocks', () => {
  test('registers a passkey and signs in', async ({ page }) => {
    await registerWithPasskey(page, 'T-01 person', 't01-person@example.com');
    await expect(page.getByRole('heading', { name: "Your agents' spending, on your terms" })).toBeVisible();
    await page.getByText('T-01 person').click();
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(/\/signin$/);
    await page.getByRole('button', { name: 'Sign in with a passkey' }).click();
    await expect(page).toHaveURL('/');
    await expect(page.getByText('T-01 person')).toBeVisible();
  });

  test('grants, changes and revokes a permission for the first agent only', async ({ page }) => {
    await registerWithPasskey(page, 'T-01 person', 't01-grant@example.com');
    await page.goto('/agents');
    await registerAgent(page, firstAgent);
    await registerAgent(page, secondAgent);

    await page.goto('/permissions/new');
    await page.getByLabel('Agent').selectOption({ label: firstAgent });
    await page.getByLabel('Per-payment maximum (INR)').fill('500');
    await page.getByLabel('Period limit (INR, optional)').fill('2000');
    await page.getByRole('combobox').filter({ hasText: 'No period limit' }).selectOption('week');
    await page.getByLabel('Valid from').fill('2026-12-18T09:00');
    await page.getByLabel('Valid to').fill('2027-01-31T18:00');
    await page.getByLabel('Approval threshold (INR)').fill('300');

    const merchants = page.getByRole('group', { name: 'Merchants' });
    await merchants.getByRole('radio', { name: 'Allow list' }).check();
    await merchants.getByLabel('Search merchants by name').fill('fresh');
    await merchants.getByRole('button', { name: 'Search' }).click();
    await merchants.getByRole('button', { name: 'FreshMart · freshmart', exact: true }).click();
    await expect(merchants.getByRole('button', { name: 'Remove' })).toBeVisible();
    await expect(page.getByLabel('Time zone')).not.toHaveValue('');

    await page.getByRole('button', { name: 'Review' }).click();
    await expect(page.getByRole('heading', { name: 'Review before granting' })).toBeVisible();
    const summary = page.locator('.lead');
    await expect(summary).toContainText(firstAgent);
    await expect(summary).toContainText('₹500.00');
    await expect(summary).toContainText('₹2,000.00 per week');
    await expect(summary).toContainText('freshmart only');
    await expect(summary).toContainText('₹300.00');

    await page.getByRole('button', { name: 'Grant' }).click();
    await expect(page).toHaveURL(/\/permissions\/[^/]+$/);
    await expect(page.getByRole('heading', { name: firstAgent })).toBeVisible();
    await expect(page.getByText('Version 1')).toBeVisible();
    await expect(page.getByText('₹2,000.00 left of ₹2,000.00 this week')).toBeVisible();
    const detailPath = new URL(page.url()).pathname;

    await page.goto('/permissions');
    const activeRow = page.locator('article').filter({ has: page.getByRole('link', { name: firstAgent }) });
    await expect(activeRow).toBeVisible();
    await expect(activeRow.getByText('₹2,000.00 left of ₹2,000.00 this week')).toBeVisible();

    await page.goto('/agents');
    const firstCard = page.locator('.agent-card').filter({ has: page.getByRole('heading', { name: firstAgent }) });
    const secondCard = page.locator('.agent-card').filter({ has: page.getByRole('heading', { name: secondAgent }) });
    await expect(firstCard.getByRole('link', { name: /per payment · version 1/ })).toBeVisible();
    await expect(secondCard.getByText('No active permissions.')).toBeVisible();

    await page.goto(detailPath);
    await page.getByRole('link', { name: 'Change' }).click();
    await page.getByLabel('Per-payment maximum (INR)').fill('450');
    await page.getByRole('button', { name: 'Save change' }).click();
    await expect(page.getByText('Version 2')).toBeVisible();
    await expect(page.getByText('₹450.00')).toBeVisible();

    await page.getByRole('button', { name: 'Revoke' }).click();
    await page.getByRole('button', { name: 'Confirm revoke' }).click();
    await expect(page.getByRole('heading', { name: 'Permission revoked' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Change' })).toHaveCount(0);

    await page.goto('/permissions?status=revoked');
    await expect(page.getByRole('link', { name: firstAgent })).toBeVisible();
    await page.getByRole('link', { name: firstAgent }).click();
    await expect(page).toHaveURL(/\/permissions\/[^/?]+$/);
    await expect(page.locator('.status')).toHaveText('revoked');
    await expect(page.getByRole('link', { name: 'Change' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Revoke' })).toHaveCount(0);
    await expect(page.getByText('Remaining allowance')).toHaveCount(0);
  });
});

async function registerAgent(page: Page, name: string) {
  await page.getByLabel('Agent name').fill(name);
  await page.getByRole('button', { name: 'Register agent' }).click();
  await expect(page.getByRole('heading', { name })).toBeVisible();
}
