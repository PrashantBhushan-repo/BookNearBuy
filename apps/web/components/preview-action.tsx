'use client';

import { Button, useToast, type ButtonProps } from '@booknearbuy/ui';

/** A button on a preview page: says plainly what it will do once that part is built. */
export function PreviewAction({ message, children, ...props }: ButtonProps & { message: string }) {
  const toast = useToast();
  return (
    <Button {...props} onClick={() => toast({ title: 'Preview only', description: message })}>
      {children}
    </Button>
  );
}
