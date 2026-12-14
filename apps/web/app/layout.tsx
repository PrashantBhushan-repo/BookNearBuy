import '@booknearbuy/ui/fonts';
import { themeInitScript } from '@booknearbuy/ui';
import type { Metadata, Viewport } from 'next';
import { headers } from 'next/headers';
import type { ReactNode } from 'react';
import { Providers } from '../components/providers';
import { SiteFooter } from '../components/shell/site-footer';
import { SiteHeader } from '../components/shell/site-header';
import './globals.css';

export const metadata: Metadata = {
  title: { default: 'BookNearBuy', template: '%s · BookNearBuy' },
  description:
    'Books for children aged 6 to 14, and the nearest, cheapest way to get each one: libraries, bookshops, stalls, rentals and online sellers in one search.',
};

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#f4efe6' },
    { media: '(prefers-color-scheme: dark)', color: '#1c1a17' },
  ],
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  // The Content-Security-Policy runs only scripts with this request's nonce (proxy.ts, N8).
  const nonce = (await headers()).get('x-nonce') ?? undefined;
  return (
    // The theme script may set data-theme before React loads, so that attribute can differ.
    <html lang="en-IN" suppressHydrationWarning>
      <head>
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body className="paper-grain flex min-h-dvh flex-col">
        <Providers>
          <SiteHeader />
          <main id="main" className="flex-1">
            {children}
          </main>
          <SiteFooter />
        </Providers>
      </body>
    </html>
  );
}
