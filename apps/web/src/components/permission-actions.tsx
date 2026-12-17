'use client';

import Link from 'next/link';
import { useState } from 'react';
import { RevokePanel } from './revoke-panel.tsx';

export function PermissionActions({ permissionId }: { permissionId: string }) {
  const [revoked, setRevoked] = useState(false);
  return (
    <div className="actions">
      {revoked ? null : (
        <Link href={`/permissions/${permissionId}/change`} className="button button-secondary">
          Change
        </Link>
      )}
      <RevokePanel permissionId={permissionId} onRevoked={() => { setRevoked(true); }} />
    </div>
  );
}
