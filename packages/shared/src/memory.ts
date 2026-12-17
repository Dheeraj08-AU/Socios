import type { PaymentIntent } from './intent.ts';

/** Implemented by C in packages/memory. Results are untrusted and can never allow a payment. */
export interface Memory {
  recallContext(personId: string, query: string): Promise<{ available: boolean; items: string[] }>;
  /** false on error or timeout. */
  unusualHint(personId: string, intent: PaymentIntent): Promise<boolean>;
}

/** Stand-in until C's implementation exists, and the behaviour when memory is switched off. */
export const nullMemory: Memory = {
  recallContext: () => Promise.resolve({ available: false, items: [] }),
  unusualHint: () => Promise.resolve(false),
};
