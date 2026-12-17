import { asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { reason } from '#shared';
import { outbox } from '../src/outbox.ts';
import { outboxEvents, paymentEvents, payments } from '../src/schema.ts';
import { createPayment, InvalidTransitionError, StaleStateError, transition } from '../src/transition.ts';
import { pgErrorCode, withTx } from '../src/tx.ts';
import { createTestDb, paymentFixture, seedAgent, type TestDatabase } from './harness.ts';

let database: TestDatabase;
let owner: { personId: string; agentId: string };
beforeAll(async () => {
  database = await createTestDb();
  owner = await seedAgent(database);
});
afterAll(async () => {
  await database.drop();
});

const newPayment = () => withTx(database.db, (tx) => createPayment(tx, paymentFixture(owner), 'test'));
const stateOf = async (id: string) =>
  (await database.db.select().from(payments).where(eq(payments.id, id)))[0]?.state;
const historyOf = (id: string) =>
  database.db
    .select()
    .from(paymentEvents)
    .where(eq(paymentEvents.paymentId, id))
    .orderBy(asc(paymentEvents.createdAt), asc(paymentEvents.id));

describe('payment state changes', () => {
  it('records creation and each change', async () => {
    const id = await newPayment();
    await withTx(database.db, (tx) => transition(tx, id, 'AUTHORIZED', 'SUBMITTING', { source: 'worker' }));
    await withTx(database.db, (tx) =>
      transition(tx, id, 'SUBMITTING', 'FAILED', {
        source: 'worker',
        detail: { providerCode: 'E1' },
        reasons: [reason('OVER_BUDGET')],
      }),
    );
    await expect(stateOf(id)).resolves.toBe('FAILED');
    const history = await historyOf(id);
    expect(history.map((event) => [event.fromState, event.toState])).toEqual([
      [null, 'AUTHORIZED'],
      ['AUTHORIZED', 'SUBMITTING'],
      ['SUBMITTING', 'FAILED'],
    ]);
    const [row] = await database.db.select().from(payments).where(eq(payments.id, id));
    expect(row?.reasons).toEqual([reason('OVER_BUDGET')]);
  });

  it('refuses a transition the state machine does not allow', async () => {
    const id = await newPayment();
    const skip = withTx(database.db, (tx) => transition(tx, id, 'AUTHORIZED', 'SUCCEEDED', { source: 'test' }));
    await expect(skip).rejects.toThrow(InvalidTransitionError);
    await expect(stateOf(id)).resolves.toBe('AUTHORIZED');
  });

  it('refuses to create a payment that is already in progress', async () => {
    const payment = { ...paymentFixture(owner), state: 'SUCCEEDED' as 'AUTHORIZED' };
    await expect(withTx(database.db, (tx) => createPayment(tx, payment, 'test'))).rejects.toThrow(
      InvalidTransitionError,
    );
  });

  it('lets only one of two competing changes win', async () => {
    const id = await newPayment();
    const results = await Promise.allSettled([
      withTx(database.db, (tx) => transition(tx, id, 'AUTHORIZED', 'SUBMITTING', { source: 'worker' })),
      withTx(database.db, (tx) => transition(tx, id, 'AUTHORIZED', 'CANCELLED', { source: 'stop' })),
    ]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const lost = results.find((result) => result.status === 'rejected');
    expect(lost?.status === 'rejected' && lost.reason).toBeInstanceOf(StaleStateError);
    await expect(historyOf(id)).resolves.toHaveLength(2);
  });
});

describe('outbox', () => {
  const queued = (dedupeKey: string) =>
    database.db.select().from(outboxEvents).where(eq(outboxEvents.dedupeKey, dedupeKey));
  const event = (dedupeKey: string, paymentId: string) => ({
    kind: 'payment.authorized' as const,
    personId: owner.personId,
    dedupeKey,
    data: { paymentId },
  });

  it('queues an event once', async () => {
    const id = await newPayment();
    await expect(withTx(database.db, (tx) => outbox.add(tx, event(`a:${id}`, id)))).resolves.toBe(true);
    await expect(withTx(database.db, (tx) => outbox.add(tx, event(`a:${id}`, id)))).resolves.toBe(false);
    await expect(queued(`a:${id}`)).resolves.toHaveLength(1);
  });

  it('discards the event when the transaction fails', async () => {
    const id = await newPayment();
    const failing = withTx(database.db, async (tx) => {
      await outbox.add(tx, event(`b:${id}`, id));
      throw new Error('power cut');
    });
    await expect(failing).rejects.toThrow('power cut');
    await expect(queued(`b:${id}`)).resolves.toHaveLength(0);
  });

  it('rejects event data that does not match its kind', async () => {
    const bad = { ...event('c', 'x'), data: { paymentId: 'x', email: 'a@b.test' } };
    await expect(withTx(database.db, (tx) => outbox.add(tx, bad))).rejects.toThrow();
    await expect(queued('c')).resolves.toHaveLength(0);
  });
});

describe('withTx', () => {
  const failing = (code: string, times: number) => {
    let calls = 0;
    const run = withTx(database.db, () => {
      calls++;
      if (calls <= times) return Promise.reject(Object.assign(new Error('aborted'), { code }));
      return Promise.resolve(calls);
    });
    return { run, calls: () => calls };
  };

  it.each(['40001', '40P01'])('retries after %s', async (code) => {
    await expect(failing(code, 2).run).resolves.toBe(3);
  });

  it('gives up after three attempts', async () => {
    const attempt = failing('40001', 10);
    await expect(attempt.run).rejects.toThrow('aborted');
    expect(attempt.calls()).toBe(3);
  });

  it('does not retry other errors', async () => {
    const attempt = failing('23505', 10);
    await expect(attempt.run).rejects.toThrow('aborted');
    expect(attempt.calls()).toBe(1);
  });

  it('reads the code of a wrapped database error', () => {
    const cause = Object.assign(new Error('dup'), { code: '23505' });
    expect(pgErrorCode(new Error('query failed', { cause }))).toBe('23505');
    expect(pgErrorCode(new Error('plain'))).toBeUndefined();
    expect(pgErrorCode('text')).toBeUndefined();
  });
});
