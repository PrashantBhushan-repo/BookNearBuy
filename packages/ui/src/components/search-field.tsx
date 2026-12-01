'use client';

import { Search } from 'lucide-react';
import { useEffect, useId, useRef } from 'react';
import { cn } from '../lib/cn';

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
}

export interface SearchFieldProps {
  /** Where the form submits (GET). */
  action?: string;
  name?: string;
  defaultValue?: string;
  placeholder?: string;
  /** Visually hidden label for screen readers. */
  label?: string;
  /** Focus this field when the reader presses "/". Give it to one field per page. */
  shortcut?: boolean;
  size?: 'md' | 'lg';
  className?: string;
}

export function SearchField({
  action = '/search',
  name = 'q',
  defaultValue,
  placeholder = 'Title, author or ISBN',
  label = 'Search books',
  shortcut = false,
  size = 'md',
  className,
}: SearchFieldProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const id = useId();

  useEffect(() => {
    if (!shortcut) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.defaultPrevented || isTypingTarget(event.target)) return;
      event.preventDefault();
      inputRef.current?.focus();
      inputRef.current?.select();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [shortcut]);

  return (
    <form role="search" action={action} method="get" className={cn('relative', className)}>
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <Search
        aria-hidden
        className={cn(
          'pointer-events-none absolute top-1/2 -translate-y-1/2 text-ink-soft',
          size === 'lg' ? 'left-4 size-5' : 'left-3 size-4',
        )}
      />
      <input
        ref={inputRef}
        id={id}
        name={name}
        type="search"
        defaultValue={defaultValue}
        placeholder={placeholder}
        autoComplete="off"
        enterKeyHint="search"
        aria-keyshortcuts={shortcut ? '/' : undefined}
        className={cn(
          'peer w-full rounded-sm border border-rule-strong bg-card text-ink',
          'placeholder:text-ink-soft focus-visible:border-focus focus-visible:outline-2',
          'focus-visible:outline-offset-0 [&::-webkit-search-cancel-button]:hidden',
          size === 'lg' ? 'h-14 pr-4 pl-12 text-lg' : 'h-10 pr-10 pl-9 text-base',
        )}
      />
      {shortcut && (
        <kbd
          aria-hidden
          className={cn(
            'pointer-events-none absolute top-1/2 right-3 hidden -translate-y-1/2 rounded-xs',
            'border border-rule-strong px-1.5 font-mono text-xs text-ink-soft',
            'peer-focus:opacity-0 md:block',
          )}
        >
          /
        </kbd>
      )}
    </form>
  );
}
