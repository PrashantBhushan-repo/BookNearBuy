'use client';

import { Button, Dialog, DialogClose, DialogContent, DialogTrigger } from '@booknearbuy/ui';
import { Trash2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { callApi } from '../../../../../lib/auth-client';

export function DeleteChild({ id, nickname }: { id: string; nickname: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="secondary">
          <Trash2 aria-hidden />
          Delete {nickname}&rsquo;s profile
        </Button>
      </DialogTrigger>
      <DialogContent
        title={`Delete ${nickname}'s profile?`}
        description="The profile and your consent for it are removed straight away. This cannot be undone."
      >
        <div className="mt-6 flex flex-wrap gap-3">
          <Button
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              await callApi('DELETE', `children/${id}`);
              router.replace('/account');
              router.refresh();
            }}
          >
            {busy ? 'Deleting…' : 'Delete profile'}
          </Button>
          <DialogClose asChild>
            <Button variant="quiet">Keep it</Button>
          </DialogClose>
        </div>
      </DialogContent>
    </Dialog>
  );
}
