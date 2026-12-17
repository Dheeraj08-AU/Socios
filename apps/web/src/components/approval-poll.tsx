'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

/** Approvals are polled every 5 seconds while the app is open. */
export function ApprovalPoll() {
  const router = useRouter();
  useEffect(() => {
    const timer = window.setInterval(() => {
      router.refresh();
    }, 5000);
    return () => {
      window.clearInterval(timer);
    };
  }, [router]);
  return null;
}
