'use client';

import {
  Button,
  Menu,
  MenuContent,
  MenuItem,
  MenuLabel,
  MenuSeparator,
  MenuTrigger,
  useToast,
} from '@booknearbuy/ui';
import { Bookmark, LogIn, SlidersHorizontal, UserRound } from 'lucide-react';

export function AccountMenu() {
  const toast = useToast();
  const notYet = () =>
    toast({
      title: 'Accounts open soon',
      description: 'Until then, everything on BookNearBuy works without signing in.',
    });

  return (
    <Menu>
      <MenuTrigger asChild>
        <Button variant="quiet" size="icon" aria-label="Account">
          <UserRound aria-hidden className="text-ink" />
        </Button>
      </MenuTrigger>
      <MenuContent>
        <MenuLabel>Account</MenuLabel>
        <MenuItem onSelect={notYet}>
          <LogIn aria-hidden />
          Sign in or create an account
        </MenuItem>
        <MenuSeparator />
        <MenuItem disabled>
          <Bookmark aria-hidden />
          Saved books
        </MenuItem>
        <MenuItem disabled>
          <SlidersHorizontal aria-hidden />
          Reading interests
        </MenuItem>
      </MenuContent>
    </Menu>
  );
}
