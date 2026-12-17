import { randomBytes } from 'node:crypto';
import { inspect } from 'node:util';
import { describe, expect, it } from 'vitest';
import {
  CryptoConfigError,
  canonicalJson,
  constantTimeEqual,
  createKeyedHasher,
  hashCanonical,
  sha256,
} from '../src/index.ts';

describe('sha256', () => {
  it('matches the published test vector', () => {
    expect(sha256('abc').toString('hex')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
});

describe('constantTimeEqual', () => {
  it('compares bytes, including different lengths', () => {
    expect(constantTimeEqual(Buffer.from('abc'), Buffer.from('abc'))).toBe(true);
    expect(constantTimeEqual(Buffer.from('abc'), Buffer.from('abd'))).toBe(false);
    expect(constantTimeEqual(Buffer.from('abc'), Buffer.from('abcd'))).toBe(false);
  });
});

describe('keyed hash', () => {
  const key = randomBytes(32);
  const hasher = createKeyedHasher(key);

  it('is stable, so it can back a unique index', () => {
    expect(hasher.hash('email', 'a@b.test')).toEqual(hasher.hash('email', 'a@b.test'));
    expect(hasher.hash('email', 'a@b.test')).toHaveLength(32);
  });

  it('differs by purpose, by key and by value', () => {
    const base = hasher.hash('email', 'a@b.test');
    expect(base.equals(hasher.hash('phone', 'a@b.test'))).toBe(false);
    expect(base.equals(createKeyedHasher(randomBytes(32)).hash('email', 'a@b.test'))).toBe(false);
    expect(base.equals(hasher.hash('email', 'a@b.tesu'))).toBe(false);
  });

  it('cannot be confused by moving bytes between purpose and value', () => {
    expect(hasher.hash('email', 'x').equals(hasher.hash('emailx', ''))).toBe(false);
  });

  it('is not a plain hash of the value', () => {
    expect(hasher.hash('email', 'a@b.test').equals(sha256('a@b.test'))).toBe(false);
  });

  it('checks its key and purpose', () => {
    expect(() => createKeyedHasher(randomBytes(16))).toThrow(CryptoConfigError);
    expect(() => hasher.hash('Email', 'x')).toThrow(TypeError);
    expect(() => hasher.hash('', 'x')).toThrow(TypeError);
  });

  it('never shows its key when logged', () => {
    const shown = `${JSON.stringify(hasher)} ${inspect(hasher, { showHidden: true, depth: 5 })}`;
    expect(shown).not.toContain(key.toString('base64'));
    expect(shown).not.toContain(key.toString('hex'));
  });
});

describe('canonical JSON', () => {
  it('sorts keys at every level and drops whitespace', () => {
    expect(canonicalJson({ b: 1, a: { d: [3, { f: true, e: null }], c: 'x' } })).toBe(
      '{"a":{"c":"x","d":[3,{"e":null,"f":true}]},"b":1}',
    );
  });

  it('gives the same text and hash however the keys were ordered', () => {
    const one = { amount: { value: 4000, currency: 'INR' }, merchant: 'freshmart' };
    const two = { merchant: 'freshmart', amount: { currency: 'INR', value: 4000 } };
    expect(canonicalJson(one)).toBe(canonicalJson(two));
    expect(hashCanonical(one)).toEqual(hashCanonical(two));
  });

  it('sorts keys by UTF-16 code units, as RFC 8785 requires', () => {
    expect(canonicalJson({ '€': 1, '\r': 2, '😀': 3, '1': 4, a: 5 })).toBe(
      '{"\\r":2,"1":4,"a":5,"€":1,"😀":3}',
    );
  });

  it('writes numbers in their shortest form', () => {
    expect(canonicalJson([1.0, -0, 1e21, 0.1, 1e-7, 4000])).toBe('[1,0,1e+21,0.1,1e-7,4000]');
  });

  it('keeps text exactly, including Indian scripts and joiners', () => {
    const text = 'क्‍ष "quote" \\ \n';
    expect(JSON.parse(canonicalJson({ text })) as unknown).toEqual({ text });
  });

  it('refuses values JSON would silently change or drop', () => {
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    const bad: unknown[] = [
      undefined,
      { a: undefined },
      [undefined],
      // eslint-disable-next-line no-sparse-arrays
      [1, , 2],
      Number.NaN,
      Number.POSITIVE_INFINITY,
      10n,
      () => 1,
      Symbol('s'),
      new Date(0),
      new Map(),
      '\uD800',
      { '\uDC00': 1 },
      cyclic,
    ];
    for (const value of bad) expect(() => canonicalJson(value)).toThrow(TypeError);
  });

  it('allows the same object twice when it is not a cycle', () => {
    const shared = { a: 1 };
    expect(canonicalJson([shared, shared])).toBe('[{"a":1},{"a":1}]');
  });

  it('accepts objects without a prototype', () => {
    const bare = Object.create(null) as Record<string, unknown>;
    bare.z = 1;
    bare.a = 2;
    expect(canonicalJson(bare)).toBe('{"a":2,"z":1}');
  });
});
