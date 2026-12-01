'use client';

import {
  createContext,
  createElement,
  useContext,
  type AnchorHTMLAttributes,
  type ComponentType,
} from 'react';

type AnchorProps = AnchorHTMLAttributes<HTMLAnchorElement> & { href: string };
export type LinkComponent = ComponentType<AnchorProps> | 'a';

const LinkContext = createContext<LinkComponent>('a');

/**
 * Lets the app supply its router link (Next's `Link`) once, so components in this package can
 * render links without depending on Next. Without a provider they use a plain `<a>`.
 */
export function LinkProvider({
  component,
  children,
}: {
  component: LinkComponent;
  children: React.ReactNode;
}) {
  return <LinkContext.Provider value={component}>{children}</LinkContext.Provider>;
}

/** A link that uses the app's router when a LinkProvider is present. */
export function AppLink(props: AnchorProps) {
  return createElement(useContext(LinkContext), props);
}
