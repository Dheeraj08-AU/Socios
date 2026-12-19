/** Development stand-in for A's API. Removed once the real `/v1` routes exist. */
export function mocksEnabled(): boolean {
  return process.env.HIAB_WEB_MOCKS === '1' || process.env.NODE_ENV !== 'production';
}

/** Loads fixture-backed mock handlers only when mocks are on, so production does not import them. */
export async function loadMocks() {
  if (!mocksEnabled()) return null;
  return import('./api.ts');
}
