import type { Page } from '@playwright/test';

/** Adds a Chromium virtual authenticator and registers a passkey for a new account. */
export async function registerWithPasskey(page: Page, displayName: string, email: string): Promise<void> {
  const client = await page.context().newCDPSession(page);
  await client.send('WebAuthn.enable');
  await client.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  await page.goto('/signin');
  await page.getByRole('button', { name: 'Create an account' }).click();
  await page.getByLabel('Name').fill(displayName);
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Create account with a passkey' }).click();
  await page.waitForURL('/');
}
