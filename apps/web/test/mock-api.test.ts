import { describe, expect, it } from 'vitest';
import { mockRegisterAgent } from '../src/mocks/api.ts';

describe('mockRegisterAgent', () => {
  it('rejects invisible direction characters in agent names', () => {
    const result = mockRegisterAgent('Agent\u202ename');

    expect(result).toHaveProperty('error');
  });
});
