'use client';

import { useSyncExternalStore } from 'react';
import { formatWhen } from '../lib/format.ts';

const noSubscribe = () => () => undefined;

/** Shows a UTC timestamp in the browser's time zone. The server render uses UTC to avoid a mismatch. */
export function LocalTime({ iso }: { iso: string }) {
  const zone = useSyncExternalStore(
    noSubscribe,
    () => Intl.DateTimeFormat().resolvedOptions().timeZone,
    () => 'UTC',
  );
  return <time dateTime={iso}>{formatWhen(iso, zone)}</time>;
}
