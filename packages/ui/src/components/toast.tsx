'use client';

import { X } from 'lucide-react';
import { Toast } from 'radix-ui';
import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react';
import { cn } from '../lib/cn';

export interface ToastMessage {
  title: string;
  description?: string;
  /** "alert" is announced immediately and edged in vermilion. */
  tone?: 'default' | 'alert';
}

type ShowToast = (message: ToastMessage) => void;

const ToastContext = createContext<ShowToast | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<(ToastMessage & { id: number })[]>([]);
  const nextId = useRef(0);

  const show = useCallback<ShowToast>((message) => {
    nextId.current += 1;
    const id = nextId.current;
    setToasts((current) => [...current.slice(-2), { ...message, id }]);
  }, []);

  const remove = (id: number) => setToasts((current) => current.filter((t) => t.id !== id));

  return (
    <ToastContext.Provider value={show}>
      <Toast.Provider swipeDirection="right" duration={5000} label="Notification">
        {children}
        {toasts.map((toast) => (
          <Toast.Root
            key={toast.id}
            type={toast.tone === 'alert' ? 'foreground' : 'background'}
            onOpenChange={(open) => !open && remove(toast.id)}
            className={cn(
              'relative rounded-sm border border-rule bg-card py-3 pr-10 pl-4 text-ink shadow-overlay',
              'animate-rise-in data-[swipe=move]:translate-x-(--radix-toast-swipe-move-x)',
              toast.tone === 'alert' && 'border-l-2 border-l-sale',
            )}
          >
            <Toast.Title className="text-sm font-semibold">{toast.title}</Toast.Title>
            {toast.description && (
              <Toast.Description className="mt-0.5 text-sm text-ink-soft">
                {toast.description}
              </Toast.Description>
            )}
            <Toast.Close
              aria-label="Dismiss"
              className="absolute top-2.5 right-2.5 grid size-7 place-items-center rounded-xs text-ink-soft hover:bg-sunk hover:text-ink"
            >
              <X aria-hidden className="size-4" />
            </Toast.Close>
          </Toast.Root>
        ))}
        <Toast.Viewport className="fixed right-4 bottom-4 z-(--z-toast) flex w-[min(24rem,calc(100vw-2rem))] flex-col gap-2 outline-none" />
      </Toast.Provider>
    </ToastContext.Provider>
  );
}

/** Returns a function that shows a short message. Needs a ToastProvider above it. */
export function useToast(): ShowToast {
  const show = useContext(ToastContext);
  if (!show) throw new Error('useToast must be used inside <ToastProvider>');
  return show;
}
