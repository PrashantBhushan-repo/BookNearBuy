import {
  Badge,
  BookCover,
  BookShelf,
  BookShelfSkeleton,
  Button,
  DistanceTag,
  EmptyState,
  ErrorState,
  FreshnessTag,
  PriceTag,
  ProviderCard,
  ProviderCardSkeleton,
  SearchField,
  SearchResultSkeleton,
  Select,
  ShelfBook,
  NavTabs,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  TextField,
  CheckboxField,
  Wordmark,
  cn,
} from '@booknearbuy/ui';
import { BookX, Navigation, RotateCw } from 'lucide-react';
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { works } from '../../fixtures/sample-data';
import { CONTAINER } from '../../lib/layout';
import { LoadingButtonDemo, OverlayDemos } from './interactive-demos';

export const metadata: Metadata = { title: 'Design system' };
export const dynamic = 'force-dynamic';

const COLOURS = [
  ['paper', 'Page background'],
  ['card', 'Index cards, menus, dialogs'],
  ['sunk', 'Inputs, skeletons, shelf'],
  ['ink', 'Text'],
  ['ink-soft', 'Secondary text'],
  ['rule', 'Hairlines (decorative)'],
  ['rule-strong', 'Control borders'],
  ['accent', 'Primary action'],
  ['accent-ink', 'Green text, links'],
  ['sale', 'Best price, alerts'],
  ['sale-ink', 'Vermilion text'],
  ['stale-ink', 'Stale data'],
] as const;

const TYPE_SCALE = [
  ['3xl', '56', 'text-3xl font-display', 'Matilda'],
  ['2xl', '40', 'text-2xl font-display', 'Which book are you after?'],
  ['xl', '28', 'text-xl font-display', 'Where to get it'],
  ['lg', '20', 'text-lg font-display', 'Lamplight Lending Library'],
  ['base', '16', 'text-base', '2 copies on the shelf at Sitabuldi, 1.4 km away.'],
  ['sm', '14', 'text-sm', 'Membership ₹300 a year · updated 3 h ago'],
  ['xs', '12', 'text-xs label-caps', 'Within 2 km'],
] as const;

/** Each example is drawn twice, in both themes, side by side on wide screens. */
function Specimen({
  title,
  note,
  children,
}: {
  title: string;
  note?: string;
  children: ReactNode;
}) {
  return (
    <section className="border-t border-rule-strong pt-6" aria-label={title}>
      <h2 className="font-display text-xl tracking-tight">{title}</h2>
      {note && <p className="mt-1 max-w-2xl text-sm text-ink-soft">{note}</p>}
      <div className="mt-5 grid gap-4 xl:grid-cols-2">
        {(['light', 'dark'] as const).map((theme) => (
          <div
            key={theme}
            data-theme={theme}
            className="min-w-0 rounded-xs border border-rule bg-paper p-5 text-ink"
          >
            <p className="label-caps mb-4 text-ink-soft">
              {theme === 'light' ? 'Reading room' : 'Night reading'}
            </p>
            {children}
          </div>
        ))}
      </div>
    </section>
  );
}

export default function DesignPage() {
  const now = new Date();
  const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000);
  const shelf = works.slice(0, 6);

  return (
    <div className={cn(CONTAINER, 'py-10')}>
      <p className="label-caps text-ink-soft">BookNearBuy design system</p>
      <h1 className="mt-1 font-display text-2xl tracking-tight">The Reading Room</h1>
      <p className="mt-3 max-w-2xl text-ink-soft">
        Every component in every state, in both themes. The rules behind these choices are in{' '}
        <code className="font-mono text-sm">docs/DESIGN.md</code>.
      </p>

      <div className="mt-10 flex flex-col gap-14">
        <Specimen
          title="Colour"
          note="One accent (library green). Vermilion only marks the best price and alerts. Amber only marks stale data."
        >
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {COLOURS.map(([token, use]) => (
              <li key={token} className="flex items-center gap-3">
                <span
                  className="size-9 shrink-0 rounded-xs border border-rule"
                  style={{ background: `var(--${token})` }}
                />
                <span className="min-w-0">
                  <span className="block font-mono text-xs">--{token}</span>
                  <span className="block text-xs text-ink-soft">{use}</span>
                </span>
              </li>
            ))}
          </ul>
        </Specimen>

        <Specimen
          title="Type"
          note="Fraunces for titles and headings, IBM Plex Sans for the interface, IBM Plex Mono for ISBNs. Hindi falls back to Noto Devanagari."
        >
          <ul className="flex flex-col gap-3">
            {TYPE_SCALE.map(([name, px, classes, sample]) => (
              <li key={name} className="grid grid-cols-[4.5rem_1fr] items-baseline gap-3">
                <span className="font-mono text-xs text-ink-soft">
                  {name} {px}
                </span>
                <span className={cn(classes, 'truncate')}>{sample}</span>
              </li>
            ))}
            <li className="grid grid-cols-[4.5rem_1fr] items-baseline gap-3">
              <span className="font-mono text-xs text-ink-soft">mono</span>
              <span className="font-mono text-sm">ISBN 9781449373320</span>
            </li>
            <li className="grid grid-cols-[4.5rem_1fr] items-baseline gap-3">
              <span className="font-mono text-xs text-ink-soft">hindi</span>
              <span lang="hi" className="font-display text-lg">
                ईदगाह · प्रेमचंद
              </span>
            </li>
            <li className="grid grid-cols-[4.5rem_1fr] items-baseline gap-3">
              <span className="font-mono text-xs text-ink-soft">logo</span>
              <Wordmark className="text-xl" />
            </li>
          </ul>
        </Specimen>

        <Specimen title="Buttons">
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center gap-2">
              <Button>Show where to get it</Button>
              <Button variant="secondary">Save for later</Button>
              <Button variant="quiet">See all editions</Button>
              <Button variant="destructive">Remove listing</Button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant="secondary">
                <Navigation aria-hidden />
                Directions
              </Button>
              <Button size="lg">Find</Button>
              <Button disabled>Disabled</Button>
              <Button loading>Saving…</Button>
              <LoadingButtonDemo />
            </div>
          </div>
        </Specimen>

        <Specimen title="Fields">
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              label="PIN code"
              placeholder="440012"
              hint="Six digits, from your address."
              inputMode="numeric"
            />
            <TextField label="Price (₹)" defaultValue="-40" error="A price can't be below zero." />
            <TextField label="Shop name" defaultValue="Ruled Margin Books" disabled />
            <CheckboxField label="I am 18 or over and this child's parent or guardian" />
            <CheckboxField
              label="I accept the terms and privacy notice"
              error="Please accept to continue."
            />
            <Select
              label="Condition"
              placeholder="Choose condition"
              options={[
                { value: 'new', label: 'New' },
                { value: 'good', label: 'Good, light marks' },
                { value: 'fair', label: 'Fair, well read' },
              ]}
            />
          </div>
          <SearchField className="mt-5" />
          <SearchField className="mt-3" size="lg" defaultValue="desinging data intensve" />
        </Specimen>

        <Specimen title="Tabs">
          <Tabs defaultValue="all">
            <TabsList aria-label="Ways to get this book">
              <TabsTrigger value="all">
                All <span className="tabular ml-1 text-ink-soft">6</span>
              </TabsTrigger>
              <TabsTrigger value="borrow">
                Borrow <span className="tabular ml-1 text-ink-soft">1</span>
              </TabsTrigger>
              <TabsTrigger value="used">
                Buy used <span className="tabular ml-1 text-ink-soft">2</span>
              </TabsTrigger>
              <TabsTrigger value="rent" disabled>
                Rent <span className="tabular ml-1 text-ink-soft">0</span>
              </TabsTrigger>
            </TabsList>
            <TabsContent value="all" className="text-sm text-ink-soft">
              Six ways to get Harry Potter and the Philosopher's Stone.
            </TabsContent>
            <TabsContent value="borrow" className="text-sm text-ink-soft">
              One library has it.
            </TabsContent>
            <TabsContent value="used" className="text-sm text-ink-soft">
              Two used copies, from ₹180.
            </TabsContent>
          </Tabs>
        </Specimen>

        <Specimen title="NavTabs">
          <NavTabs
            label="Whose books"
            tabs={[
              { href: '/design#asha', label: 'Asha, 8', current: true },
              { href: '/design#kabir', label: 'Kabir, 12', current: false },
              { href: '/design#age', label: 'Browse by age', current: false },
            ]}
          />
          <p className="mt-3 text-sm text-ink-soft">
            Tabs that are links: each one is its own address. The home page uses them to switch
            between children and ages.
          </p>
        </Specimen>

        <Specimen
          title="Badges and tags"
          note="Badges always pair an icon with a word, so colour is never the only signal."
        >
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap gap-2">
              <Badge kind="borrow" />
              <Badge kind="new" />
              <Badge kind="used" />
              <Badge kind="rent" />
              <Badge kind="stale" />
            </div>
            <div className="flex flex-wrap items-baseline gap-x-6 gap-y-2">
              <PriceTag amount={0} />
              <PriceTag amount={420} best />
              <PriceTag amount={199} suffix="for 30 days" />
              <PriceTag amount={124999} size="lg" />
            </div>
            <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
              <DistanceTag km={0.65} />
              <DistanceTag km={1.44} minutes={6} />
              <DistanceTag km={12.4} minutes={65} />
            </div>
            <div className="flex flex-col gap-1.5">
              <FreshnessTag updatedAt={hoursAgo(0.1)} staleAfterHours={24} now={now} />
              <FreshnessTag updatedAt={hoursAgo(3)} staleAfterHours={24} now={now} />
              <FreshnessTag updatedAt={hoursAgo(90)} staleAfterHours={72} now={now} />
            </div>
          </div>
        </Specimen>

        <Specimen
          title="Book covers"
          note="Without a stored cover image, each book gets a typographic cover. The same book always gets the same one."
        >
          <div className="flex flex-wrap items-end gap-4">
            <BookCover
              title="Harry Potter and the Philosopher's Stone"
              authors={['J. K. Rowling']}
              size="large"
            />
            <BookCover title="ईदगाह" authors={['प्रेमचंद']} lang="hi" size="card" />
            <BookCover title="Diary of a Wimpy Kid" authors={['Jeff Kinney']} size="card" />
            <BookCover title="Wings of Fire" authors={['A. P. J. Abdul Kalam']} size="thumb" />
            <BookCover
              title="Broken image falls back"
              authors={['Any author']}
              src="/covers/does-not-exist.webp"
              size="thumb"
            />
          </div>
        </Specimen>

        <Specimen title="Shelf">
          <BookShelf
            title="First chapter books for ages 7 to 9"
            why="Short chapters and big type, for children just starting to read on their own."
          >
            {shelf.map((work) => (
              <ShelfBook
                key={work.id}
                href={`/books/${work.id}`}
                title={work.title}
                authors={work.authors}
                meta="Borrow free · 1.4 km"
              />
            ))}
          </BookShelf>
        </Specimen>

        <Specimen
          title="Provider cards"
          note="Laid out like a library catalogue card: ruled lines, a catalogue number, the rod hole at the bottom."
        >
          <div className="grid gap-4">
            <ProviderCard
              providerName="Lamplight Lending Library"
              category="library"
              area="Sitabuldi, Nagpur"
              offerType="borrow"
              price={0}
              distanceKm={1.4}
              travelMinutes={6}
              copiesAvailable={2}
              membershipNote="Membership ₹300 a year"
              catalogueNumber="9781449373320"
              updatedAt={hoursAgo(3)}
              staleAfterHours={48}
              now={now}
              action={
                <Button size="sm" variant="secondary">
                  <Navigation aria-hidden />
                  Directions
                </Button>
              }
            />
            <ProviderCard
              providerName="Corner Shelf Book Stall"
              category="stall"
              area="Itwari, Nagpur"
              offerType="used"
              price={420}
              distanceKm={3.2}
              travelMinutes={14}
              condition="Good, light pencil marks"
              copiesAvailable={1}
              catalogueNumber="9781449373320"
              updatedAt={hoursAgo(30)}
              staleAfterHours={168}
              now={now}
              flag="Cheapest to own"
              action={
                <Button size="sm" variant="secondary">
                  <Navigation aria-hidden />
                  Directions
                </Button>
              }
            />
            <ProviderCard
              providerName="Readwell Rentals"
              category="rental"
              area="Sadar, Nagpur"
              offerType="rent"
              price={199}
              priceNote="for 30 days"
              deposit={500}
              distanceKm={6.1}
              travelMinutes={22}
              catalogueNumber="9781449373320"
              updatedAt={hoursAgo(90)}
              staleAfterHours={72}
              now={now}
            />
          </div>
        </Specimen>

        <Specimen
          title="Loading"
          note="Skeletons have the same shape as what replaces them, so nothing jumps."
        >
          <div className="flex flex-col gap-6">
            <BookShelfSkeleton count={4} />
            <ProviderCardSkeleton />
            <SearchResultSkeleton />
          </div>
        </Specimen>

        <Specimen title="Empty and error states">
          <EmptyState
            icon={BookX}
            title="Nobody within 10 km has this edition"
            action={
              <Button variant="secondary" size="sm">
                Show online sellers
              </Button>
            }
          >
            <p>Two shops have the 3rd edition. Online, the cheapest copy is ₹700 delivered.</p>
          </EmptyState>
          <ErrorState
            reference="req_7f3a9c"
            action={
              <Button variant="secondary" size="sm">
                <RotateCw aria-hidden />
                Try again
              </Button>
            }
          />
        </Specimen>

        <section className="border-t border-rule-strong pt-6">
          <h2 className="font-display text-xl tracking-tight">Dialog, sheet, toast and menu</h2>
          <p className="mt-1 text-sm text-ink-soft">
            Overlays open in the page theme. Switch it with the theme button in the top bar.
          </p>
          <div className="mt-5">
            <OverlayDemos />
          </div>
        </section>
      </div>
    </div>
  );
}
