'use client';

import { Check, ChevronDown } from 'lucide-react';
import { Select as RadixSelect } from 'radix-ui';
import { useId } from 'react';
import { cn } from '../lib/cn';

export interface SelectOption {
  value: string;
  label: string;
}

export interface SelectProps {
  label: string;
  options: SelectOption[];
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  placeholder?: string;
  name?: string;
  disabled?: boolean;
  /** Hide the label visually (it is still read out). */
  hideLabel?: boolean;
  className?: string;
}

export function Select({
  label,
  options,
  placeholder = 'Choose…',
  hideLabel = false,
  className,
  ...rootProps
}: SelectProps) {
  const labelId = useId();

  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <span id={labelId} className={cn('text-sm font-medium text-ink', hideLabel && 'sr-only')}>
        {label}
      </span>
      <RadixSelect.Root {...rootProps}>
        <RadixSelect.Trigger
          aria-labelledby={labelId}
          className={cn(
            'inline-flex h-10 w-full items-center justify-between gap-2 rounded-sm border',
            'border-rule-strong bg-card px-3 text-left text-base text-ink',
            'focus-visible:border-focus data-placeholder:text-ink-soft',
            'disabled:cursor-not-allowed disabled:bg-sunk',
          )}
        >
          <RadixSelect.Value placeholder={placeholder} />
          <RadixSelect.Icon>
            <ChevronDown aria-hidden className="size-4 text-ink-soft" />
          </RadixSelect.Icon>
        </RadixSelect.Trigger>
        <RadixSelect.Portal>
          <RadixSelect.Content
            position="popper"
            sideOffset={4}
            className={cn(
              'z-(--z-overlay) max-h-(--radix-select-content-available-height)',
              'min-w-(--radix-select-trigger-width) overflow-hidden rounded-sm border',
              'border-rule bg-card text-ink shadow-overlay animate-fade-in',
            )}
          >
            <RadixSelect.Viewport className="p-1">
              {options.map((option) => (
                <RadixSelect.Item
                  key={option.value}
                  value={option.value}
                  className={cn(
                    'relative flex cursor-default items-center rounded-xs py-2 pr-3 pl-8',
                    'text-sm outline-none select-none data-highlighted:bg-sunk',
                    'data-disabled:opacity-50',
                  )}
                >
                  <RadixSelect.ItemIndicator className="absolute left-2 inline-flex">
                    <Check aria-hidden className="size-4 text-accent-ink" />
                  </RadixSelect.ItemIndicator>
                  <RadixSelect.ItemText>{option.label}</RadixSelect.ItemText>
                </RadixSelect.Item>
              ))}
            </RadixSelect.Viewport>
          </RadixSelect.Content>
        </RadixSelect.Portal>
      </RadixSelect.Root>
    </div>
  );
}
