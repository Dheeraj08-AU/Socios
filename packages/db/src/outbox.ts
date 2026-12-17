import { eventDataSchemas, type EventData, type EventKind } from '#shared';
import type { Tx } from './client.ts';
import { outboxEvents } from './schema.ts';

export type NewEvent<K extends EventKind> = {
  kind: K;
  personId: string;
  /** Identifies this occurrence, so a retry does not queue it twice. */
  dedupeKey: string;
  data: EventData<K>;
};

export const outbox = {
  /**
   * Queues an event in the caller's transaction: it exists only if the change commits.
   * Returns false if the same dedupeKey is already queued.
   */
  async add<K extends EventKind>(tx: Tx, event: NewEvent<K>): Promise<boolean> {
    const payload = eventDataSchemas[event.kind].parse(event.data);
    const inserted = await tx
      .insert(outboxEvents)
      .values({ kind: event.kind, personId: event.personId, dedupeKey: event.dedupeKey, payload })
      .onConflictDoNothing({ target: outboxEvents.dedupeKey })
      .returning({ id: outboxEvents.id });
    return inserted.length > 0;
  },
};
