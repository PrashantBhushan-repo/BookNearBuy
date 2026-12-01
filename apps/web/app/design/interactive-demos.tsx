'use client';

import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogTrigger,
  Menu,
  MenuContent,
  MenuItem,
  MenuLabel,
  MenuSeparator,
  MenuTrigger,
  Sheet,
  SheetContent,
  SheetTrigger,
  useToast,
} from '@booknearbuy/ui';
import { ChevronDown } from 'lucide-react';
import { useState } from 'react';

export function OverlayDemos() {
  const toast = useToast();
  return (
    <div className="flex flex-wrap gap-2">
      <Dialog>
        <DialogTrigger asChild>
          <Button variant="secondary">Open dialog</Button>
        </DialogTrigger>
        <DialogContent
          title="Remove this listing?"
          description="Readers will stop seeing Diary of a Wimpy Kid at Ruled Margin Books. You can list it again later."
        >
          <div className="flex justify-end gap-2">
            <DialogClose asChild>
              <Button variant="quiet">Keep it</Button>
            </DialogClose>
            <DialogClose asChild>
              <Button variant="destructive">Remove listing</Button>
            </DialogClose>
          </div>
        </DialogContent>
      </Dialog>
      <Sheet>
        <SheetTrigger asChild>
          <Button variant="secondary">Open sheet</Button>
        </SheetTrigger>
        <SheetContent
          title="Filter results"
          description="Narrow the list without losing your place."
        >
          <p className="text-sm text-ink-soft">Filters go here on small screens.</p>
        </SheetContent>
      </Sheet>
      <Button
        variant="secondary"
        onClick={() =>
          toast({
            title: 'Listing saved',
            description: 'Diary of a Wimpy Kid is now ₹299 at your shop.',
          })
        }
      >
        Show toast
      </Button>
      <Button
        variant="secondary"
        onClick={() =>
          toast({
            tone: 'alert',
            title: '15 rows need attention',
            description: 'Download the error report to see which ISBNs were not recognised.',
          })
        }
      >
        Show alert toast
      </Button>
      <Menu>
        <MenuTrigger asChild>
          <Button variant="secondary">
            Menu <ChevronDown aria-hidden />
          </Button>
        </MenuTrigger>
        <MenuContent align="start">
          <MenuLabel>Sort by</MenuLabel>
          <MenuItem>Nearest first</MenuItem>
          <MenuItem>Cheapest first</MenuItem>
          <MenuSeparator />
          <MenuItem disabled>Recently updated</MenuItem>
        </MenuContent>
      </Menu>
    </div>
  );
}

export function LoadingButtonDemo() {
  const [saving, setSaving] = useState(false);
  return (
    <Button
      loading={saving}
      onClick={() => {
        setSaving(true);
        window.setTimeout(() => setSaving(false), 1500);
      }}
    >
      {saving ? 'Saving…' : 'Save listing'}
    </Button>
  );
}
