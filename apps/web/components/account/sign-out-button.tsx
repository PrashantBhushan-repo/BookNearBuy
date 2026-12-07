'use client';

import { Button } from '@booknearbuy/ui';
import { LogOut } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { postAuth } from '../../lib/auth-client';

export function SignOutButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <Button
      variant="secondary"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        await postAuth('logout');
        router.replace('/');
        router.refresh();
      }}
    >
      <LogOut aria-hidden />
      {busy ? 'Signing out…' : 'Sign out'}
    </Button>
  );
}
