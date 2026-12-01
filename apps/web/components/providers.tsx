'use client';

import { LinkProvider, MotionProvider, ToastProvider } from '@booknearbuy/ui';
import Link from 'next/link';
import type { ReactNode } from 'react';

export function Providers({ children }: { children: ReactNode }) {
  return (
    <LinkProvider component={Link}>
      <MotionProvider>
        <ToastProvider>{children}</ToastProvider>
      </MotionProvider>
    </LinkProvider>
  );
}
