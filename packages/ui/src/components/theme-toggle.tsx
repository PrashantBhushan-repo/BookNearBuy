'use client';

import { Monitor, Moon, Sun } from 'lucide-react';
import { useSyncExternalStore } from 'react';
import {
  applyThemeChoice,
  readThemeChoice,
  subscribeToThemeChoice,
  type ThemeChoice,
} from '../theme';
import { Button } from './button';
import { Menu, MenuContent, MenuLabel, MenuRadioGroup, MenuRadioItem, MenuTrigger } from './menu';

const SYSTEM_OPTION = { value: 'system', label: 'Match this device', Icon: Monitor } as const;
const OPTIONS: { value: ThemeChoice; label: string; Icon: typeof Sun }[] = [
  { value: 'light', label: 'Reading room', Icon: Sun },
  { value: 'dark', label: 'Night reading', Icon: Moon },
  SYSTEM_OPTION,
];

export function useThemeChoice(): ThemeChoice {
  return useSyncExternalStore(subscribeToThemeChoice, readThemeChoice, () => 'system');
}

export function ThemeToggle() {
  const choice = useThemeChoice();
  const current = OPTIONS.find((option) => option.value === choice) ?? SYSTEM_OPTION;

  return (
    <Menu>
      <MenuTrigger asChild>
        <Button variant="quiet" size="icon" aria-label={`Theme: ${current.label}`}>
          <current.Icon aria-hidden className="text-ink" />
        </Button>
      </MenuTrigger>
      <MenuContent>
        <MenuLabel>Theme</MenuLabel>
        <MenuRadioGroup
          value={choice}
          onValueChange={(value) => applyThemeChoice(value as ThemeChoice)}
        >
          {OPTIONS.map(({ value, label, Icon }) => (
            <MenuRadioItem key={value} value={value}>
              <Icon aria-hidden />
              {label}
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuContent>
    </Menu>
  );
}
