# Data sources

Every outside source BookNearBuy uses: what we take, the permission basis, limits and how we
credit it. Update this file before adding a source.

## Open Library (Internet Archive)
| | |
|---|---|
| What we take | Book metadata (title, authors, subjects, languages, editions, ISBNs, publishers, years) and cover images |
| How | Search API (`/search.json`), edition and work records (`/isbn/{isbn}.json`, `/works/{id}.json`), Covers API by cover id (`covers.openlibrary.org/b/id/{id}-L.jpg`) |
| Permission | Open Library data is open; the APIs are public and free. Covers are uploaded by users with varying licences: fine for this portfolio project with credit; for a public launch prefer covers supplied by publishers or partner shops (see `docs/CONTEXT.md`, "Legal") |
| Limits we follow | About one request a second per worker process (`OPEN_LIBRARY_MIN_INTERVAL_MS`); a User-Agent naming the app (`CATALOG_USER_AGENT`, add a contact for heavy use); covers fetched by id, once, then served from our storage. Bulk needs beyond this should use the monthly dumps instead |
| Credit | Each book page says "Book details from Open Library" with a link to the record |
| Stored | Raw answers in object storage under `raw/open-library/`; clean rows in Postgres with `source = 'open-library'`, `source_ref` (work or edition key), `fetched_at` |
| First used | 2026-12-02 (stage F3) |

## NCERT textbook list
| | |
|---|---|
| What we take | Titles, class, subject and language of NCERT textbooks for classes 1 to 9 (906 books, 23 languages). No book content, no PDFs, no images |
| How | `scripts/build-ncert-csv.mjs` reads the public page https://ncert.nic.in/textbook.php once and writes `seed/catalog/ncert-textbooks.csv`, which is imported like any catalogue CSV |
| Permission | Public government information; the site has no robots.txt. We take facts only (titles and classes) and link every book back to its NCERT page |
| Limits we follow | One request per rebuild; rebuild only when NCERT publishes new books |
| Credit | Book pages say "Book details from NCERT" and link to the textbook's page |
| Stored | `source = 'ncert'`, `source_ref` = NCERT's book code (for example `fegp1`, Ganita Prakash, Class 6) |
| First used | 2026-12-02 (stage F3) |

## goodbooks-10k
| | |
|---|---|
| What we take | Books (title, authors, ISBN) and about 6 million ratings and "to read" marks from about 53,000 anonymous readers |
| How | `pnpm ml:data` downloads books.csv, ratings.csv and to_read.csv once from github.com/zygmuntz/goodbooks-10k into the git-ignored `data/raw/`; SHA-256 of each file goes in the manifest |
| Permission | Creative Commons Attribution-ShareAlike 4.0 (the repository's LICENSE file). Credit: Zygmunt Zając, goodbooks-10k. Derived data files stay under the same licence if shared; we do not commit or publish them |
| Use | Offline training and evaluation of recommenders (R stages). From R4, also "readers who liked this also read": the daily content job counts how many goodbooks readers read both of two books (totals only, no reader kept) into `work_also_read`, and book pages show the top books from it, crediting goodbooks-10k in the shelf's explanation and the privacy notice. Only books matched to our 6-to-14 catalogue are used. Readers are adults on a public site, not BookNearBuy users. If we ever publish the `work_also_read` table itself as a dataset, it must carry CC BY-SA 4.0 |
| First used | 2026-12-07 (stage R1) |

## multilingual-e5-small (embedding model)
| | |
|---|---|
| What we take | The pretrained model `intfloat/multilingual-e5-small` (about 470 MB), not data |
| How | Downloaded once by `sentence-transformers` from Hugging Face into the local model cache, the first time the ML service embeds books (`uv sync --group embed`). Never called at view time; CI never downloads it |
| Permission | MIT licence (model card). Credit: Wang et al., "Multilingual E5 Text Embeddings" (2024) |
| Use | Turns each book's own text (title, subtitle, authors, kind, subjects) into a vector for "more like this" (stage R3). No user or child data is ever embedded |
| First used | 2026-12-07 (stage R3) |

## Not used (yet)
| Source | Why not |
|---|---|
| Google Books API | Needs an API key and its terms limit caching; add when Open Library gaps hurt (planned optional fallback) |
| Open Library monthly dumps | Several GB; the search API is enough for a seed of thousands. Use the dumps if the catalogue grows past tens of thousands |
| Amazon, Flipkart | Only through their affiliate APIs if accepted; never scraped |
| UCSD Goodreads children's subset | Larger, but no licence is stated and it was gathered from a site whose terms forbid it |
