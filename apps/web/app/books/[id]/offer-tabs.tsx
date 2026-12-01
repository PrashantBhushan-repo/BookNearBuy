'use client';

import { Tabs, TabsContent, TabsList, TabsTrigger } from '@booknearbuy/ui';
import type { ReactNode } from 'react';

export interface OfferTab {
  value: string;
  label: string;
  count: number;
  content: ReactNode;
}

export function OfferTabs({ tabs }: { tabs: OfferTab[] }) {
  return (
    <Tabs defaultValue={tabs[0]?.value}>
      <TabsList aria-label="Ways to get this book">
        {tabs.map((tab) => (
          <TabsTrigger key={tab.value} value={tab.value} disabled={tab.count === 0}>
            {tab.label}
            <span className="tabular ml-1.5 text-ink-soft">{tab.count}</span>
          </TabsTrigger>
        ))}
      </TabsList>
      {tabs.map((tab) => (
        <TabsContent key={tab.value} value={tab.value}>
          {tab.content}
        </TabsContent>
      ))}
    </Tabs>
  );
}
