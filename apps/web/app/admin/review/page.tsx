import {
  REVIEW_VIEWS,
  type AgeSource,
  type ReviewFlag,
  type ReviewItem,
  type ReviewView,
} from '@booknearbuy/shared';
import { BookCover, Button, cn, Input } from '@booknearbuy/ui';
import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { bookAgeLabel } from '../../../lib/books';
import { CONTAINER } from '../../../lib/layout';
import { getReviewList, getSignedInAccount } from '../../../lib/session';
import { ReviewActions } from './review-actions';

export const metadata: Metadata = { title: 'Book review' };

const VIEW_LABELS: Record<ReviewView, string> = {
  queue: 'To check',
  reviewed: 'Checked',
  hidden: 'Hidden',
};

const FLAG_LABELS: Record<ReviewFlag, string> = {
  'mature-tag': 'Adult tag in subjects',
  'teen-only': 'Teen only',
  'age-by-rule': 'Age guessed by our rules',
  'wide-age-range': 'Wide age range',
};

const AGE_SOURCES: Record<AgeSource, string> = {
  source: 'from the source record',
  rule: 'guessed by our rules',
  class: 'from the school class',
  editor: 'set by an editor',
};

const dateFormat = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short' });

function param(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function hrefFor(view: ReviewView, q: string | undefined, page = 1) {
  const params = new URLSearchParams({ view });
  if (q) params.set('q', q);
  if (page > 1) params.set('page', String(page));
  return `/admin/review?${params}`;
}

export default async function ReviewPage({ searchParams }: PageProps<'/admin/review'>) {
  const account = await getSignedInAccount();
  if (!account) redirect('/login?next=/admin/review');
  if (!account.isAdmin) {
    return (
      <div className={cn(CONTAINER, 'py-14')}>
        <h1 className="font-display text-2xl tracking-tight">Book review is for editors</h1>
        <p className="mt-3 max-w-prose text-ink-soft">
          Your account can&rsquo;t open this page. If you check books for BookNearBuy, ask the
          person who runs the site to make your account an editor.
        </p>
      </div>
    );
  }

  const query = await searchParams;
  const rawView = param(query.view);
  const view: ReviewView = REVIEW_VIEWS.find((v) => v === rawView) ?? 'queue';
  const q = param(query.q)?.trim().slice(0, 120) || undefined;
  const page = Math.max(1, Math.min(500, Number(param(query.page)) || 1));
  const list = await getReviewList({ view, q, page });
  const lastPage = list ? Math.max(1, Math.ceil(list.total / list.pageSize)) : 1;

  return (
    <div className={cn(CONTAINER, 'py-10')}>
      <p className="label-caps text-ink-soft">Admin · book review</p>
      <h1 className="mt-1 font-display text-2xl tracking-tight">
        Check the books our rules let in
      </h1>
      <p className="mt-3 max-w-prose text-ink-soft">
        Teen-only books and ages our rules guessed come first, and among those the books families
        open most. Hiding a book takes it out of search, shelves and recommendations at once.
      </p>

      <nav aria-label="Lists" className="mt-8 flex flex-wrap gap-x-6 gap-y-2 border-b border-rule">
        {REVIEW_VIEWS.map((v) => (
          <Link
            key={v}
            href={hrefFor(v, q)}
            aria-current={v === view ? 'page' : undefined}
            className={cn(
              '-mb-px border-b-2 py-2 text-sm font-medium',
              v === view
                ? 'border-accent text-ink'
                : 'border-transparent text-ink-soft hover:text-ink',
            )}
          >
            {VIEW_LABELS[v]}
            {v === view && list ? (
              <span className="tabular ml-1.5 text-ink-soft">
                {list.total.toLocaleString('en-IN')}
              </span>
            ) : null}
          </Link>
        ))}
      </nav>

      <form action="/admin/review" className="mt-5 flex max-w-md items-end gap-2" role="search">
        <input type="hidden" name="view" value={view} />
        <label className="sr-only" htmlFor="review-q">
          Find a book by title or author
        </label>
        <Input id="review-q" name="q" defaultValue={q} placeholder="Title or author" />
        <Button type="submit" variant="secondary">
          Find
        </Button>
      </form>

      {!list ? (
        <p className="mt-8 text-ink-soft">
          The review list could not be loaded. Try again shortly.
        </p>
      ) : list.items.length === 0 ? (
        <p className="mt-8 text-ink-soft">
          {q ? `No book matches “${q}” in this list.` : 'Nothing here right now.'}
        </p>
      ) : (
        <ol className="mt-6">
          {list.items.map((book) => (
            <ReviewRow key={book.id} book={book} />
          ))}
        </ol>
      )}

      {list && lastPage > 1 && (
        <nav aria-label="Pages" className="mt-8 flex items-center gap-4 text-sm">
          {page > 1 && <Link href={hrefFor(view, q, page - 1)}>Previous</Link>}
          <span className="tabular text-ink-soft">
            Page {page} of {lastPage}
          </span>
          {page < lastPage && <Link href={hrefFor(view, q, page + 1)}>Next</Link>}
        </nav>
      )}
    </div>
  );
}

function ReviewRow({ book }: { book: ReviewItem }) {
  const lang = book.language === 'en' ? undefined : book.language;
  return (
    <li className="grid grid-cols-[3.5rem_1fr] gap-x-4 gap-y-3 border-b border-rule py-5 md:grid-cols-[3.5rem_1fr_auto]">
      <BookCover
        title={book.title}
        authors={book.authors}
        src={book.cover?.thumb}
        size="thumb"
        decorative
        lang={lang}
      />
      <div className="min-w-0">
        <h2 className="font-display text-lg leading-snug" lang={lang}>
          {book.hiddenAt ? (
            book.title
          ) : (
            <Link href={`/books/${book.slug}`} className="hover:underline">
              {book.title}
            </Link>
          )}
        </h2>
        <p className="text-sm text-ink-soft" lang={lang}>
          {book.authors.join(', ') || 'Author unknown'}
        </p>
        <p className="mt-1 text-sm">
          <span className="font-medium">{bookAgeLabel(book)}</span>{' '}
          <span className="text-ink-soft">{AGE_SOURCES[book.ageSource]}</span>
          <span className="tabular text-ink-soft">
            {' · '}
            {book.recentViews.toLocaleString('en-IN')} opens in 30 days
          </span>
        </p>
        {book.flags.length > 0 && (
          <ul aria-label="Why to check" className="mt-2 flex flex-wrap gap-1.5">
            {book.flags.map((flag) => (
              <li
                key={flag}
                className={cn(
                  'rounded-xs border px-1.5 py-0.5 text-xs',
                  flag === 'mature-tag'
                    ? 'border-stale-ink/45 bg-stale-wash font-semibold text-stale-ink'
                    : 'border-rule-strong text-ink-soft',
                )}
              >
                {FLAG_LABELS[flag]}
              </li>
            ))}
          </ul>
        )}
        {book.subjects.length > 0 && (
          <p className="mt-2 line-clamp-2 text-xs text-ink-soft">
            Tagged: {book.subjects.slice(0, 12).join(' · ')}
          </p>
        )}
        {book.hiddenAt && (
          <p className="mt-2 text-sm">
            Hidden {dateFormat.format(new Date(book.hiddenAt))}: {book.hiddenReason}
          </p>
        )}
        {!book.hiddenAt && book.reviewedAt && (
          <p className="mt-2 text-sm text-ink-soft">
            Checked {dateFormat.format(new Date(book.reviewedAt))}
          </p>
        )}
      </div>
      <div className="col-start-2 md:col-start-3 md:row-start-1">
        <ReviewActions book={book} />
      </div>
    </li>
  );
}
