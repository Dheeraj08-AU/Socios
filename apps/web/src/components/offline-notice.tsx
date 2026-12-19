'use client';

import { useEffect, useState } from 'react';

/** Offline is a notice only. No action is queued. */
export function OfflineNotice() {
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    const update = () => {
      setOffline(!navigator.onLine);
    };
    update();
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);

  if (!offline) return null;
  return (
    <p className="notice offline-notice" role="status">
      You are offline. Nothing was sent. Try again when you are back online.
    </p>
  );
}
