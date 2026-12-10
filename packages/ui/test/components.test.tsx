import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { Badge } from '../src/components/badge';
import { BookCover, COVER_PALETTES, typographicCoverStyle } from '../src/components/book-cover';
import { BookShelf, ShelfBook } from '../src/components/book-shelf';
import { Button } from '../src/components/button';
import { CheckboxField, TextField } from '../src/components/field';
import { NavTabs } from '../src/components/nav-tabs';
import { SearchField } from '../src/components/search-field';
import { FreshnessTag, PriceTag } from '../src/components/tags';
import { ThemeToggle } from '../src/components/theme-toggle';
import { applyThemeChoice, readThemeChoice, THEME_STORAGE_KEY } from '../src/theme';

const now = new Date('2026-12-02T12:00:00Z');

describe('BookCover', () => {
  it('draws a typographic cover when there is no image', () => {
    render(<BookCover title="Idgah" authors={['Premchand']} />);

    expect(screen.getByRole('img', { name: 'Cover of Idgah' })).toBeInTheDocument();
    expect(screen.getByTestId('typographic-cover')).toHaveTextContent('Idgah');
    expect(screen.getByTestId('typographic-cover')).toHaveTextContent('Premchand');
  });

  it('falls back to the typographic cover when the image fails', async () => {
    const { container } = render(
      <BookCover title="Wonder" authors={['R. J. Palacio']} src="/covers/missing.webp" />,
    );
    const img = container.querySelector('img');
    expect(img).not.toBeNull();
    expect(screen.queryByTestId('typographic-cover')).toBeNull();

    if (img) fireEvent.error(img);

    expect(await screen.findByTestId('typographic-cover')).toBeInTheDocument();
    expect(container.querySelector('img')).toBeNull();
  });

  it('gives the same book the same design every time', () => {
    const first = typographicCoverStyle('Wings of Fire', ['A. P. J. Abdul Kalam']);
    const second = typographicCoverStyle('Wings of Fire', ['A. P. J. Abdul Kalam']);

    expect(second).toEqual(first);
    expect(COVER_PALETTES).toContain(first.palette);
  });

  it('is hidden from screen readers when decorative', () => {
    const { container } = render(
      <BookCover title="The Gruffalo" authors={['Julia Donaldson']} decorative />,
    );

    expect(container.firstElementChild).toHaveAttribute('aria-hidden', 'true');
    expect(screen.queryByRole('img')).toBeNull();
  });
});

describe('SearchField', () => {
  it('focuses when "/" is pressed outside a text field', async () => {
    const user = userEvent.setup();
    render(<SearchField shortcut />);

    await user.keyboard('/');

    expect(screen.getByRole('searchbox', { name: 'Search books' })).toHaveFocus();
    expect(screen.getByRole('searchbox')).toHaveValue('');
  });

  it('leaves "/" alone while the reader is typing elsewhere', async () => {
    const user = userEvent.setup();
    render(
      <>
        <TextField label="Note" />
        <SearchField shortcut />
      </>,
    );

    await user.click(screen.getByLabelText('Note'));
    await user.keyboard('a/b');

    expect(screen.getByLabelText('Note')).toHaveValue('a/b');
    expect(screen.getByRole('searchbox')).not.toHaveFocus();
  });

  it('submits as a GET form to the search page', () => {
    render(<SearchField />);

    const form = screen.getByRole('search');
    expect(form).toHaveAttribute('action', '/search');
    expect(form).toHaveAttribute('method', 'get');
    expect(screen.getByRole('searchbox')).toHaveAttribute('name', 'q');
  });
});

describe('BookShelf', () => {
  it('is a labelled, focusable region with its books as links', () => {
    render(
      <BookShelf title="First chapter books" why="For children starting to read on their own">
        <ShelfBook href="/books/matilda" title="Matilda" authors={['Roald Dahl']} />
        <ShelfBook
          href="/books/blue-umbrella"
          title="The Blue Umbrella"
          authors={['Ruskin Bond']}
        />
      </BookShelf>,
    );

    expect(screen.getByRole('region', { name: 'First chapter books' })).toBeInTheDocument();
    const shelf = screen.getByRole('group', { name: /First chapter books: books/ });
    expect(shelf).toHaveAttribute('tabindex', '0');
    expect(screen.getByRole('heading', { name: 'First chapter books' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Matilda/ })).toHaveAttribute('href', '/books/matilda');
  });

  it('marks a Hindi book so screen readers read it in Hindi', () => {
    render(
      <BookShelf title="Indian stories" why="Hindi and English">
        <ShelfBook href="/books/idgah" title="ईदगाह" authors={['प्रेमचंद']} lang="hi" />
      </BookShelf>,
    );

    // The title appears twice: on the cover and under it. Both must be marked.
    const copies = [...screen.getAllByText('ईदगाह'), ...screen.getAllByText('प्रेमचंद')];
    expect(copies).toHaveLength(4);
    for (const copy of copies) expect(copy.closest('[lang]')).toHaveAttribute('lang', 'hi');
  });

  it('scrolls with the arrow keys', async () => {
    const user = userEvent.setup();
    render(
      <BookShelf title="Shelf">
        <ShelfBook href="/a" title="A" authors={['X']} />
      </BookShelf>,
    );
    const shelf = screen.getByRole('group');
    const calls: unknown[] = [];
    shelf.scrollBy = ((options: ScrollToOptions) => calls.push(options)) as typeof shelf.scrollBy;

    shelf.focus();
    await user.keyboard('{ArrowRight}{ArrowLeft}');

    expect(calls).toHaveLength(2);
  });
});

describe('Badge, PriceTag and FreshnessTag', () => {
  it('labels an acquisition type in words', () => {
    render(<Badge kind="borrow" />);
    expect(screen.getByText('Borrow')).toBeInTheDocument();
  });

  it('shows free loans as Free', () => {
    render(<PriceTag amount={0} />);
    expect(screen.getByText('Free')).toBeInTheDocument();
  });

  it('says when data may be out of date', () => {
    render(
      <FreshnessTag
        updatedAt={new Date(now.getTime() - 3 * 86_400_000)}
        staleAfterHours={48}
        now={now}
      />,
    );
    expect(screen.getByText('updated 3 days ago · may have changed')).toBeInTheDocument();
  });

  it('stays quiet when data is fresh', () => {
    render(
      <FreshnessTag
        updatedAt={new Date(now.getTime() - 7_200_000)}
        staleAfterHours={24}
        now={now}
      />,
    );
    expect(screen.getByText('updated 2 h ago')).toBeInTheDocument();
  });
});

describe('Button', () => {
  it('is disabled and busy while loading', () => {
    render(<Button loading>Save listing</Button>);
    const button = screen.getByRole('button', { name: 'Save listing' });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute('aria-busy', 'true');
  });
});

describe('theme', () => {
  it('stores the choice and sets it on <html>', () => {
    applyThemeChoice('dark');

    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
    expect(readThemeChoice()).toBe('dark');
  });

  it('returns to the device setting', () => {
    applyThemeChoice('light');
    applyThemeChoice('system');

    expect(document.documentElement.dataset.theme).toBeUndefined();
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBeNull();
  });

  it('switches from the menu', async () => {
    const user = userEvent.setup();
    render(<ThemeToggle />);

    await user.click(screen.getByRole('button', { name: 'Theme: Match this device' }));
    await user.click(await screen.findByRole('menuitemradio', { name: 'Night reading' }));

    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(screen.getByRole('button', { name: 'Theme: Night reading' })).toBeInTheDocument();
  });
});

describe('CheckboxField', () => {
  it('is a labelled checkbox whose label toggles it, with its error announced', async () => {
    const user = userEvent.setup();
    render(<CheckboxField label="I am 18 or over" error="Please confirm" />);

    const box = screen.getByRole('checkbox', { name: 'I am 18 or over' });
    expect(box).not.toBeChecked();
    expect(box).toHaveAttribute('aria-invalid', 'true');
    expect(box).toHaveAccessibleDescription('Please confirm');

    await user.click(screen.getByText('I am 18 or over'));
    expect(box).toBeChecked();
  });
});

describe('NavTabs', () => {
  it('is a labelled list of links with the current one marked', () => {
    render(
      <NavTabs
        label="Age"
        tabs={[
          { href: '/?age=7', label: '7', current: false },
          { href: '/?age=8', label: '8', current: true },
        ]}
      />,
    );

    expect(screen.getByRole('navigation', { name: 'Age' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '8' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: '7' })).not.toHaveAttribute('aria-current');
    expect(screen.getByRole('link', { name: '7' })).toHaveAttribute('href', '/?age=7');
  });
});
