# Feature A: Book review tool

Branch `feature/admin-book-review`. Owner chose "A first, then R3" on 2026-12-07.

## Why
Reading ages come from rules over Open Library's subject tags. Rules get some books wrong
(City of Glass for age 8; adult romances shelved as young adult). An editor must be able to
correct an age or hide a book, and that decision must stick.

## Plan
1. Migration 0008: `works.hidden_at`, `hidden_reason`, `reviewed_at`; age source `editor`;
   `accounts.is_admin`; `book_reviews` audit table.
2. Hidden books leave every public read (lists, search, ISBN, book page, related, trending,
   recommendations, the ML catalogue). Imports keep editor ages and never unhide or delete a
   reviewed book.
3. API: review queue and actions for editors (session) or the admin token; the token alone
   grants the editor role. Each review queues one de-duplicated rebuild of the lists.
4. Web: `/admin/review` with three lists, search, and approve / change age / hide / show again.

## Done when
- [x] Hiding removes a book from search, lists and its page at once, and an import does not bring it back
- [x] An editor's age survives a re-import
- [x] Every change is in the audit trail with who (editor or admin token) and why
- [x] Only editors and the admin token get in; cross-site requests refused
- [x] Tests, lint, type-check, e2e with axe pass
