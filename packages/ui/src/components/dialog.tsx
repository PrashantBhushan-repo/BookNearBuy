'use client';

import { X } from 'lucide-react';
import { Dialog as RadixDialog } from 'radix-ui';
import type { ReactNode } from 'react';
import { cn } from '../lib/cn';

export const Dialog = RadixDialog.Root;
export const DialogTrigger = RadixDialog.Trigger;
export const DialogClose = RadixDialog.Close;
export const Sheet = RadixDialog.Root;
export const SheetTrigger = RadixDialog.Trigger;
export const SheetClose = RadixDialog.Close;

interface PanelProps {
  title: string;
  /** Read out when the panel opens. Keep it to one sentence. */
  description?: string;
  children?: ReactNode;
  className?: string;
}

function Overlay() {
  return (
    <RadixDialog.Overlay className="fixed inset-0 z-(--z-overlay) bg-[rgb(20_18_15/0.45)] animate-fade-in" />
  );
}

function Heading({ title, description }: Pick<PanelProps, 'title' | 'description'>) {
  return (
    <>
      <RadixDialog.Title className="pr-10 font-display text-xl text-ink">{title}</RadixDialog.Title>
      {description ? (
        <RadixDialog.Description className="mt-1 text-sm text-ink-soft">
          {description}
        </RadixDialog.Description>
      ) : (
        <RadixDialog.Description className="sr-only">{title}</RadixDialog.Description>
      )}
    </>
  );
}

function CloseButton() {
  return (
    <RadixDialog.Close
      aria-label="Close"
      className="absolute top-4 right-4 grid size-8 place-items-center rounded-xs text-ink-soft hover:bg-sunk hover:text-ink"
    >
      <X aria-hidden className="size-4" />
    </RadixDialog.Close>
  );
}

export function DialogContent({ title, description, children, className }: PanelProps) {
  return (
    <RadixDialog.Portal>
      <Overlay />
      <RadixDialog.Content
        className={cn(
          'fixed top-[12vh] left-1/2 z-(--z-dialog) w-[min(32rem,calc(100vw-2rem))] -translate-x-1/2',
          'max-h-[76vh] overflow-y-auto rounded-sm border border-rule bg-card p-6 shadow-overlay',
          'animate-rise-in',
          className,
        )}
      >
        <Heading title={title} description={description} />
        <div className="mt-5">{children}</div>
        <CloseButton />
      </RadixDialog.Content>
    </RadixDialog.Portal>
  );
}

const SIDES = {
  right: 'inset-y-0 right-0 w-[min(22rem,88vw)] border-l animate-sheet-in-right',
  left: 'inset-y-0 left-0 w-[min(22rem,88vw)] border-r animate-sheet-in-left',
  bottom: 'inset-x-0 bottom-0 max-h-[85dvh] rounded-t-sm border-t animate-sheet-in-bottom',
} as const;

/** A panel that slides in from an edge: the mobile menu, filters on small screens. */
export function SheetContent({
  side = 'right',
  title,
  description,
  children,
  className,
}: PanelProps & { side?: keyof typeof SIDES }) {
  return (
    <RadixDialog.Portal>
      <Overlay />
      <RadixDialog.Content
        className={cn(
          'fixed z-(--z-dialog) overflow-y-auto border-rule bg-card p-6 shadow-overlay',
          SIDES[side],
          className,
        )}
      >
        <Heading title={title} description={description} />
        <div className="mt-5">{children}</div>
        <CloseButton />
      </RadixDialog.Content>
    </RadixDialog.Portal>
  );
}
