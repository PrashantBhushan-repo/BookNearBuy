/**
 * SAMPLE DATA for layout previews until the real catalogue (F3) and providers (N1-N5) exist.
 *
 * - Books, authors, publishers, years, page counts and ISBN-13s are real. Each ISBN was looked
 *   up on Open Library on 2026-12-02 and its checksum is tested in test/sample-data.test.ts.
 * - Every provider is FICTIONAL. Names are invented; areas are real Nagpur neighbourhoods.
 * - Prices, distances and stock are invented. The UI labels all of it as sample data.
 * - BookNearBuy is for readers aged 6 to 14, so every sample book is a children's book.
 *   Reading ages are our own estimates, not publisher data.
 * - No cover images: covers come through the F3 pipeline, so these use typographic covers.
 */
import type { BadgeKind, ProviderCategory } from '@booknearbuy/ui';

export interface SampleEdition {
  isbn13: string;
  label: string;
  publisher: string;
  year: number;
  pages?: number;
  format: 'Paperback' | 'Hardcover';
  language: 'English' | 'Hindi';
}

export interface SampleWork {
  id: string;
  title: string;
  /** Transliteration for non-Latin titles, used in search. */
  titleLatin?: string;
  subtitle?: string;
  authors: string[];
  /** Transliterated author names for non-Latin authors, used in search. */
  authorsLatin?: string[];
  /** Youngest and oldest reader the book suits, in years, within 6 to 14. */
  ages: [from: number, to: number];
  subjects: string[];
  editions: SampleEdition[];
}

export interface SampleProvider {
  id: string;
  name: string;
  category: ProviderCategory;
  area?: string;
  /** Hours after which this provider's data is shown as possibly out of date. */
  staleAfterHours: number;
  membershipNote?: string;
}

export interface SampleOffer {
  workId: string;
  isbn13: string;
  providerId: string;
  type: Exclude<BadgeKind, 'stale'>;
  price: number;
  priceNote?: string;
  deposit?: number;
  condition?: string;
  copies?: number;
  distanceKm?: number;
  travelMinutes?: number;
  deliveryNote?: string;
  /** For online offers: price plus delivery, used to rank them. */
  totalPayable?: number;
  updatedHoursAgo: number;
}

export const SAMPLE_AREA = 'Sitabuldi, Nagpur';

export const works: SampleWork[] = [
  {
    id: 'harry-potter-philosophers-stone',
    title: "Harry Potter and the Philosopher's Stone",
    authors: ['J. K. Rowling'],
    ages: [9, 14],
    subjects: ['Fantasy', 'School stories'],
    editions: [
      {
        isbn13: '9781408855652',
        label: 'Bloomsbury paperback',
        publisher: 'Bloomsbury',
        year: 2014,
        pages: 332,
        format: 'Paperback',
        language: 'English',
      },
    ],
  },
  {
    id: 'harry-potter-chamber-of-secrets',
    title: 'Harry Potter and the Chamber of Secrets',
    authors: ['J. K. Rowling'],
    ages: [9, 14],
    subjects: ['Fantasy', 'School stories'],
    editions: [
      {
        isbn13: '9781408855669',
        label: 'Bloomsbury paperback',
        publisher: 'Bloomsbury',
        year: 2014,
        pages: 360,
        format: 'Paperback',
        language: 'English',
      },
    ],
  },
  {
    id: 'the-blue-umbrella',
    title: 'The Blue Umbrella',
    authors: ['Ruskin Bond'],
    ages: [8, 12],
    subjects: ['Indian writing', 'Short novel'],
    editions: [
      {
        isbn13: '9788129124548',
        label: 'Illustrated edition',
        publisher: 'Red Turtle (Rupa)',
        year: 2013,
        pages: 56,
        format: 'Paperback',
        language: 'English',
      },
      {
        isbn13: '9788171673407',
        label: 'Rupa paperback',
        publisher: 'Rupa Publications',
        year: 1992,
        pages: 88,
        format: 'Paperback',
        language: 'English',
      },
    ],
  },
  {
    id: 'the-room-on-the-roof',
    title: 'The Room on the Roof',
    authors: ['Ruskin Bond'],
    ages: [12, 14],
    subjects: ['Indian writing', 'Coming of age'],
    editions: [
      {
        isbn13: '9780143333388',
        label: 'Penguin India paperback',
        publisher: 'Penguin Books India',
        year: 2014,
        pages: 208,
        format: 'Paperback',
        language: 'English',
      },
    ],
  },
  {
    id: 'grandmas-bag-of-stories',
    title: "Grandma's Bag of Stories",
    authors: ['Sudha Murty'],
    ages: [7, 11],
    subjects: ['Indian writing', 'Short stories'],
    editions: [
      {
        isbn13: '9780143333623',
        label: 'Puffin India paperback',
        publisher: 'Penguin Books India',
        year: 2015,
        pages: 192,
        format: 'Paperback',
        language: 'English',
      },
    ],
  },
  {
    id: 'idgah',
    title: 'ईदगाह',
    titleLatin: 'Idgah',
    authors: ['प्रेमचंद'],
    authorsLatin: ['Premchand'],
    ages: [8, 14],
    subjects: ['Hindi stories', 'Classics'],
    editions: [
      {
        isbn13: '9789388304160',
        label: 'Paperback',
        publisher: 'Maple Press',
        year: 2018,
        pages: 152,
        format: 'Paperback',
        language: 'Hindi',
      },
    ],
  },
  {
    id: 'matilda',
    title: 'Matilda',
    authors: ['Roald Dahl'],
    ages: [7, 11],
    subjects: ['Funny stories', 'School stories'],
    editions: [
      {
        isbn13: '9780141365466',
        label: 'Puffin paperback',
        publisher: 'Puffin',
        year: 2016,
        pages: 256,
        format: 'Paperback',
        language: 'English',
      },
    ],
  },
  {
    id: 'charlie-and-the-chocolate-factory',
    title: 'Charlie and the Chocolate Factory',
    authors: ['Roald Dahl'],
    ages: [7, 11],
    subjects: ['Funny stories', 'Adventure'],
    editions: [
      {
        isbn13: '9780141365374',
        label: 'Puffin paperback',
        publisher: 'Puffin',
        year: 2016,
        pages: 208,
        format: 'Paperback',
        language: 'English',
      },
    ],
  },
  {
    id: 'diary-of-a-wimpy-kid',
    title: 'Diary of a Wimpy Kid',
    authors: ['Jeff Kinney'],
    ages: [8, 12],
    subjects: ['Funny stories', 'Diary'],
    editions: [
      {
        isbn13: '9780141324906',
        label: 'Puffin paperback',
        publisher: 'Puffin',
        year: 2007,
        pages: 217,
        format: 'Paperback',
        language: 'English',
      },
    ],
  },
  {
    id: 'wonder',
    title: 'Wonder',
    authors: ['R. J. Palacio'],
    ages: [9, 13],
    subjects: ['Friendship', 'School stories'],
    editions: [
      {
        isbn13: '9780552565974',
        label: 'Corgi paperback',
        publisher: 'Corgi (Penguin Random House)',
        year: 2014,
        pages: 320,
        format: 'Paperback',
        language: 'English',
      },
    ],
  },
  {
    id: 'five-on-a-treasure-island',
    title: 'Five on a Treasure Island',
    authors: ['Enid Blyton'],
    ages: [7, 11],
    subjects: ['Adventure', 'Mystery'],
    editions: [
      {
        isbn13: '9781444935011',
        label: 'Hodder paperback',
        publisher: "Hachette Children's Group",
        year: 2017,
        pages: 192,
        format: 'Paperback',
        language: 'English',
      },
    ],
  },
  {
    id: 'the-gruffalo',
    title: 'The Gruffalo',
    authors: ['Julia Donaldson', 'Axel Scheffler'],
    ages: [6, 7],
    subjects: ['Picture book', 'Rhyming story'],
    editions: [
      {
        isbn13: '9780142403877',
        label: 'Puffin paperback',
        publisher: 'Puffin Books',
        year: 2006,
        pages: 32,
        format: 'Paperback',
        language: 'English',
      },
    ],
  },
  {
    id: 'wings-of-fire',
    title: 'Wings of Fire',
    subtitle: 'An Autobiography',
    authors: ['A. P. J. Abdul Kalam', 'Arun Tiwari'],
    ages: [12, 14],
    subjects: ['Autobiography', 'Science'],
    editions: [
      {
        isbn13: '9788173711466',
        label: 'Paperback',
        publisher: 'Universities Press',
        year: 2002,
        pages: 222,
        format: 'Paperback',
        language: 'English',
      },
    ],
  },
];

export const providers: SampleProvider[] = [
  {
    id: 'lamplight',
    name: 'Lamplight Lending Library',
    category: 'library',
    area: 'Sitabuldi, Nagpur',
    staleAfterHours: 48,
    membershipNote: 'Membership ₹300 a year',
  },
  {
    id: 'ruled-margin',
    name: 'Ruled Margin Books',
    category: 'bookstore',
    area: 'Dharampeth, Nagpur',
    staleAfterHours: 72,
  },
  {
    id: 'corner-shelf',
    name: 'Corner Shelf Book Stall',
    category: 'stall',
    area: 'Itwari, Nagpur',
    staleAfterHours: 168,
  },
  {
    id: 'second-reading',
    name: 'Second Reading',
    category: 'stall',
    area: 'Mahal, Nagpur',
    staleAfterHours: 168,
  },
  {
    id: 'readwell',
    name: 'Readwell Rentals',
    category: 'rental',
    area: 'Sadar, Nagpur',
    staleAfterHours: 72,
  },
  { id: 'inkpot', name: 'Inkpot Books Online', category: 'online-new', staleAfterHours: 24 },
  { id: 'parcel-pages', name: 'Parcel Pages', category: 'online-used', staleAfterHours: 24 },
];

export const offers: SampleOffer[] = [
  // Harry Potter and the Philosopher's Stone: one of every kind, for the book page preview.
  {
    workId: 'harry-potter-philosophers-stone',
    isbn13: '9781408855652',
    providerId: 'lamplight',
    type: 'borrow',
    price: 0,
    copies: 2,
    distanceKm: 1.4,
    travelMinutes: 6,
    updatedHoursAgo: 3,
  },
  {
    workId: 'harry-potter-philosophers-stone',
    isbn13: '9781408855652',
    providerId: 'corner-shelf',
    type: 'used',
    price: 180,
    condition: 'Good, light pencil marks',
    copies: 1,
    distanceKm: 3.2,
    travelMinutes: 14,
    updatedHoursAgo: 30,
  },
  {
    workId: 'harry-potter-philosophers-stone',
    isbn13: '9781408855652',
    providerId: 'ruled-margin',
    type: 'new',
    price: 399,
    copies: 1,
    distanceKm: 4.8,
    travelMinutes: 18,
    updatedHoursAgo: 5,
  },
  {
    workId: 'harry-potter-philosophers-stone',
    isbn13: '9781408855652',
    providerId: 'readwell',
    type: 'rent',
    price: 49,
    priceNote: 'for 14 days',
    deposit: 200,
    distanceKm: 6.1,
    travelMinutes: 22,
    updatedHoursAgo: 90,
  },
  {
    workId: 'harry-potter-philosophers-stone',
    isbn13: '9781408855652',
    providerId: 'parcel-pages',
    type: 'used',
    price: 210,
    priceNote: '+ ₹60 delivery',
    totalPayable: 270,
    condition: 'Very good',
    deliveryNote: 'Delivers in 4 to 6 days',
    updatedHoursAgo: 20,
  },
  {
    workId: 'harry-potter-philosophers-stone',
    isbn13: '9781408855652',
    providerId: 'inkpot',
    type: 'new',
    price: 359,
    priceNote: '+ ₹40 delivery',
    totalPayable: 399,
    deliveryNote: 'Delivers by Fri, 5 Dec',
    updatedHoursAgo: 8,
  },
  // A few offers on other books, so shelves and search rows have something to say.
  {
    workId: 'the-blue-umbrella',
    isbn13: '9788129124548',
    providerId: 'lamplight',
    type: 'borrow',
    price: 0,
    copies: 1,
    distanceKm: 1.4,
    travelMinutes: 6,
    updatedHoursAgo: 10,
  },
  {
    workId: 'the-blue-umbrella',
    isbn13: '9788171673407',
    providerId: 'second-reading',
    type: 'used',
    price: 60,
    condition: 'Fair, cover creased',
    copies: 1,
    distanceKm: 2.7,
    travelMinutes: 12,
    updatedHoursAgo: 52,
  },
  {
    workId: 'grandmas-bag-of-stories',
    isbn13: '9780143333623',
    providerId: 'lamplight',
    type: 'borrow',
    price: 0,
    copies: 3,
    distanceKm: 1.4,
    travelMinutes: 6,
    updatedHoursAgo: 6,
  },
  {
    workId: 'diary-of-a-wimpy-kid',
    isbn13: '9780141324906',
    providerId: 'corner-shelf',
    type: 'used',
    price: 120,
    condition: 'Good',
    copies: 4,
    distanceKm: 3.2,
    travelMinutes: 14,
    updatedHoursAgo: 26,
  },
  {
    workId: 'diary-of-a-wimpy-kid',
    isbn13: '9780141324906',
    providerId: 'ruled-margin',
    type: 'new',
    price: 299,
    copies: 6,
    distanceKm: 4.8,
    travelMinutes: 18,
    updatedHoursAgo: 4,
  },
  {
    workId: 'wonder',
    isbn13: '9780552565974',
    providerId: 'readwell',
    type: 'rent',
    price: 49,
    priceNote: 'for 14 days',
    deposit: 300,
    distanceKm: 6.1,
    travelMinutes: 22,
    updatedHoursAgo: 12,
  },
  {
    workId: 'idgah',
    isbn13: '9789388304160',
    providerId: 'lamplight',
    type: 'borrow',
    price: 0,
    copies: 2,
    distanceKm: 1.4,
    travelMinutes: 6,
    updatedHoursAgo: 14,
  },
  {
    workId: 'wings-of-fire',
    isbn13: '9788173711466',
    providerId: 'second-reading',
    type: 'used',
    price: 110,
    condition: 'Good',
    copies: 2,
    distanceKm: 2.7,
    travelMinutes: 12,
    updatedHoursAgo: 40,
  },
  {
    workId: 'matilda',
    isbn13: '9780141365466',
    providerId: 'lamplight',
    type: 'borrow',
    price: 0,
    copies: 1,
    distanceKm: 1.4,
    travelMinutes: 6,
    updatedHoursAgo: 20,
  },
  {
    workId: 'five-on-a-treasure-island',
    isbn13: '9781444935011',
    providerId: 'ruled-margin',
    type: 'new',
    price: 250,
    copies: 2,
    distanceKm: 4.8,
    travelMinutes: 18,
    updatedHoursAgo: 9,
  },
];
