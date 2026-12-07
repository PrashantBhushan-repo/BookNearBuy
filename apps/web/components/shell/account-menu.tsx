'use client';

import type { Account } from '@booknearbuy/shared';
import {
  Button,
  Menu,
  MenuContent,
  MenuItem,
  MenuLabel,
  MenuSeparator,
  MenuTrigger,
} from '@booknearbuy/ui';
import { LogIn, LogOut, UserPlus, UserRound } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { postAuth } from '../../lib/auth-client';

/** Signed in: the parent's name, account page and sign out. Signed out: sign in or create. */
export function AccountMenu({ account }: { account: Account | null }) {
  const router = useRouter();

  return (
    <Menu>
      <MenuTrigger asChild>
        <Button
          variant="quiet"
          size="icon"
          aria-label={account ? `Account: ${account.email}` : 'Account'}
        >
          <UserRound aria-hidden className={account ? 'text-accent-ink' : 'text-ink'} />
        </Button>
      </MenuTrigger>
      <MenuContent>
        {account ? (
          <>
            <MenuLabel>{account.displayName ?? account.email}</MenuLabel>
            <MenuItem onSelect={() => router.push('/account')}>
              <UserRound aria-hidden />
              Your account
            </MenuItem>
            <MenuSeparator />
            <MenuItem
              onSelect={async () => {
                await postAuth('logout');
                router.replace('/');
                router.refresh();
              }}
            >
              <LogOut aria-hidden />
              Sign out
            </MenuItem>
          </>
        ) : (
          <>
            <MenuLabel>Parents and guardians</MenuLabel>
            <MenuItem onSelect={() => router.push('/login')}>
              <LogIn aria-hidden />
              Sign in
            </MenuItem>
            <MenuItem onSelect={() => router.push('/signup')}>
              <UserPlus aria-hidden />
              Create a parent account
            </MenuItem>
          </>
        )}
      </MenuContent>
    </Menu>
  );
}
