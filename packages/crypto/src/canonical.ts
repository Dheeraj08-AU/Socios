import { sha256 } from './hash.ts';

/**
 * JSON with a single text form for each value, following RFC 8785 (JSON Canonicalization Scheme):
 * object keys sorted by UTF-16 code units, no whitespace, numbers in their shortest form.
 * Used wherever two parties must hash the same data and get the same bytes: request, intent and
 * audit hashes.
 *
 * Accepts only plain JSON data. Throws on `undefined`, non-finite numbers, bigints, functions,
 * symbols, class instances such as `Date`, lone surrogates and cycles, rather than silently
 * dropping or converting them.
 */
export function canonicalJson(value: unknown): string {
  return write(value, new Set());
}

/** SHA-256 of the canonical JSON form. */
export function hashCanonical(value: unknown): Buffer {
  return sha256(canonicalJson(value));
}

function text(value: string): string {
  if (!value.isWellFormed()) throw new TypeError('canonical JSON cannot hold a lone surrogate');
  return JSON.stringify(value);
}

function write(value: unknown, path: Set<object>): string {
  if (value === null) return 'null';
  switch (typeof value) {
    case 'boolean':
      return value ? 'true' : 'false';
    case 'string':
      return text(value);
    case 'number':
      if (!Number.isFinite(value)) throw new TypeError('canonical JSON cannot hold NaN or Infinity');
      // ECMAScript number-to-string is the serialisation RFC 8785 requires; -0 becomes 0.
      return JSON.stringify(value);
    case 'object':
      break;
    default:
      throw new TypeError(`canonical JSON cannot hold a ${typeof value}`);
  }

  if (path.has(value)) throw new TypeError('canonical JSON cannot hold a cycle');
  path.add(value);
  try {
    if (Array.isArray(value)) {
      // Array.from turns holes into undefined, which is rejected like any other undefined.
      return `[${Array.from(value as unknown[], (item) => write(item, path)).join(',')}]`;
    }
    const prototype: unknown = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) {
      throw new TypeError('canonical JSON holds only plain objects and arrays');
    }
    const record = value as Record<string, unknown>;
    const members = Object.keys(record)
      .sort()
      .map((key) => `${text(key)}:${write(record[key], path)}`);
    return `{${members.join(',')}}`;
  } finally {
    path.delete(value);
  }
}
