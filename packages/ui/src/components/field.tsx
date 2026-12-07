'use client';

import { useId, type InputHTMLAttributes, type LabelHTMLAttributes, type ReactNode } from 'react';
import { cn } from '../lib/cn';

export const inputClasses = cn(
  'h-10 w-full rounded-sm border border-rule-strong bg-card px-3 text-base text-ink',
  'placeholder:text-ink-soft transition-colors duration-(--duration-fast)',
  'focus-visible:border-focus focus-visible:outline-2 focus-visible:outline-offset-0',
  'aria-invalid:border-sale-ink disabled:cursor-not-allowed disabled:bg-sunk',
);

export function Label({ className, ...props }: LabelHTMLAttributes<HTMLLabelElement>) {
  return <label className={cn('text-sm font-medium text-ink', className)} {...props} />;
}

export function Input({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={cn(inputClasses, className)} {...props} />;
}

export interface TextFieldProps extends InputHTMLAttributes<HTMLInputElement> {
  label: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
}

/** Label, input, hint and error wired together so screen readers announce all of them. */
export function TextField({ label, hint, error, id, className, ...props }: TextFieldProps) {
  const autoId = useId();
  const inputId = id ?? autoId;
  const hintId = hint ? `${inputId}-hint` : undefined;
  const errorId = error ? `${inputId}-error` : undefined;

  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <Label htmlFor={inputId}>{label}</Label>
      <Input
        id={inputId}
        aria-invalid={error ? true : undefined}
        aria-describedby={[hintId, errorId].filter(Boolean).join(' ') || undefined}
        {...props}
      />
      {hint && (
        <p id={hintId} className="text-sm text-ink-soft">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} className="text-sm text-sale-ink">
          {error}
        </p>
      )}
    </div>
  );
}

export interface CheckboxFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> {
  label: ReactNode;
  error?: ReactNode;
}

/**
 * A native checkbox, coloured with the accent: keyboard, screen readers and forced colours work
 * without extra code. The whole label is the click target (at least 40 px tall on phones).
 */
export function CheckboxField({ label, error, id, className, ...props }: CheckboxFieldProps) {
  const autoId = useId();
  const inputId = id ?? autoId;
  const errorId = error ? `${inputId}-error` : undefined;

  return (
    <div className={cn('flex flex-col gap-1', className)}>
      <label
        htmlFor={inputId}
        className="flex min-h-10 cursor-pointer items-start gap-3 py-1.5 text-sm text-ink sm:min-h-0"
      >
        <input
          id={inputId}
          type="checkbox"
          aria-invalid={error ? true : undefined}
          aria-describedby={errorId}
          className="mt-0.5 size-5 shrink-0 cursor-pointer accent-accent"
          {...props}
        />
        <span>{label}</span>
      </label>
      {error && (
        <p id={errorId} className="pl-8 text-sm text-sale-ink">
          {error}
        </p>
      )}
    </div>
  );
}
