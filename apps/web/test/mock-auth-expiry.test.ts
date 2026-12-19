import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  mockFinishLogin,
  mockFinishRegistration,
  mockLoginOptions,
  mockRegistrationOptions,
} from '../src/mocks/auth.ts';

const request = new Request('https://example.test');

function responseFor(challenge: string, id: string) {
  const clientDataJSON = Buffer.from(JSON.stringify({ challenge })).toString('base64url');
  return { id, response: { clientDataJSON } };
}

function registrationChallenge(email: string, displayName: string): string {
  const result = mockRegistrationOptions(request, { email, displayName });
  if (!('options' in result) || typeof result.options.challenge !== 'string') {
    throw new Error('Expected registration options');
  }
  return result.options.challenge;
}

afterEach(() => {
  vi.useRealTimers();
});

describe('mock auth challenge expiry', () => {
  it('rejects expired registration challenges', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-19T12:00:00.000Z'));

    const email = 'registration-expiry@example.test';
    const displayName = 'Registration Expiry';
    const challenge = registrationChallenge(email, displayName);
    vi.advanceTimersByTime(300_001);

    expect(
      mockFinishRegistration(request, {
        email,
        displayName,
        response: responseFor(challenge, 'expired-registration'),
      }),
    ).toMatchObject({ status: 401 });
  });

  it('rejects expired login challenges', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-19T12:00:00.000Z'));

    const email = 'login-expiry@example.test';
    const displayName = 'Login Expiry';
    const registerChallenge = registrationChallenge(email, displayName);
    expect(
      mockFinishRegistration(request, {
        email,
        displayName,
        response: responseFor(registerChallenge, 'login-expiry-credential'),
      }),
    ).toHaveProperty('me');

    const loginChallenge = mockLoginOptions(request).challenge;
    if (typeof loginChallenge !== 'string') throw new Error('Expected login challenge');
    vi.advanceTimersByTime(300_001);

    expect(mockFinishLogin(responseFor(loginChallenge, 'login-expiry-credential'))).toMatchObject({ status: 401 });
  });
});
