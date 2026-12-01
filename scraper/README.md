# `scraper/` — Google Sites content mirror

A small Python tool that pulls every public page of
`https://sites.google.com/view/refugiodelsatiro/`, strips the Sites chrome, rewrites
internal links, rehosts images locally, and writes a static mirror to
`frontend/public/content-mirror/`. Caddy serves that directory at `/` so the
VPS looks and behaves like the Sites-hosted original, minus the Google
branding.

This is Decision 1 Option 1 from
`tasks/lending-redesign/decisions.md`. Editors keep editing Sites; we mirror
on a nightly cron plus an on-demand admin button.

## Run it

```bash
# Full scrape to frontend/public/content-mirror/
python -m scraper

# Dry run: walk + strip + show what would change, no writes, no downloads
python -m scraper run --dry-run

# Enumerate URLs only (what would be scraped)
python -m scraper list-urls

# Optional source override (the direct Google Sites URL is the safe default)
REFUGIO_CONTENT_SOURCE_ORIGIN=https://sites.google.com/view/refugiodelsatiro \
  python -m scraper list-urls

# Via the main CLI (equivalent)
refugio content run
refugio content list-urls
```

Exit code 2 indicates at least one page failed. Exit code 0 covers both the
"new content" and "nothing changed" cases (check `_manifest.json` for the
diff).

## What it emits

```
frontend/public/content-mirror/
├── _assets/
│   ├── content.css                 # Baseline stylesheet, bundled from scraper/template/
│   └── <content-sha1>.<ext>        # Re-hosted images (content-addressed, stable)
├── _manifest.json                  # Per-page hash + asset references
├── index.html                      # /
├── calendario/index.html           # /calendario
├── eventos/index.html              # /eventos
├── eventos/24h-mesa/index.html     # /eventos/24h-mesa
└── …                               # one folder per canonical path
```

Every page is wrapped in a minimal shell (`scraper/template.py`) that loads
`/_assets/content.css` and renders the extracted content inside
`<main class="content-page">`. The shell is deliberately bare — the real
nav/footer get layered in later by the React app / site-wide templates.

Google Sites disclosure cards keep their original markup and CSS, but the
Sites runtime that normally handles them is stripped. The local site-shell
bundle restores card toggling for the existing header image/text and the
expand/collapse controls, including keyboard activation. This works on future
cards added by a content sync without changing the generated HTML.

## How it works

`orchestrator.run()` ties the pipeline together:

1. **Enumerate** (`enumerator.py`). BFS from `/`, depth ≤ 4, following only
   links belonging to the direct Google Site or its apex, `www`, and `test`
   custom hosts. Google Sites' `/view/refugiodelsatiro` mount prefix is
   removed from canonical paths and added only through the source origin.
   Skip `/inicio`, `/socios/ludoteca`,
   `/Validacion-Membresia` (handled by Caddy 301s). Required paths are derived
   at run time from the live nav on the homepage (`nav_extractor.extract_nav`)
   rather than hardcoded; assert every one was reached, force-add any that
   weren't. Source paths (with accents) are preserved separately from
   canonical paths (deaccented, lowercased).
2. **Fetch** (`fetcher.py`). `httpx.AsyncClient` with exponential-backoff
   retries on 5xx / network errors. No HTTP/2 (h2 not in deps; Sites serves
   fast enough over HTTP/1.1 for 19 pages).
3. **Strip** (`stripper.py`). Check that `div[jsname="ZBtY8b"]` — the Sites
   content shell — exists, then remove scripts and `noscript` elements from
   the full document. Keep the remaining page markup and styles, and collect
   the referenced image URLs.
4. **Rehost assets** (`asset_fetcher.py`). For each image URL pointing at
   `googleusercontent.com`, `ggpht.com`, or Google Sites'
   `sitesv-images-rt` endpoint, download once, save as
   `<content-sha1>.<ext>` under `_assets/`. Content-addressed so Sites'
   per-request URL rotation doesn't cause filename churn.
   If any required Google image cannot be downloaded, the scraper preserves
   the prior mirrored page rather than publishing an image-broken replacement.
5. **Rewrite** (`orchestrator._process_content_html` + `linker.py`).
   `<a href>` pointing at our hosts → canonical relative path. External
   links → add `target="_blank" rel="noopener noreferrer"`. `<img src>` and
   `srcset` and inline `background-image: url(…)` → rehosted path.
6. **Write** (`writer.py`). Wrap in the template, write to the canonical
   output path. Update `_manifest.json`. Purge stale pages (guarded by a
   deletion-ratio safety net) and orphan assets.

## Extending

Add a new page → nothing to do; the BFS will find it. Required-page
enforcement is automatic too: any path in the live homepage nav (top-level or
L2 child) is required, so if Sites ever stops serving it, the scrape fails
loudly with no config change needed.

Sites renamed the content-shell class and the sanity check fails →
update `SANITY_CONTENT_SELECTOR` in `scraper/config.py` to whatever div
wraps all the page sections today. A quick inspection ritual:

```bash
curl -s -H "User-Agent: Mozilla/5.0" \
  https://sites.google.com/view/refugiodelsatiro/ > /tmp/home.html
python -c "
import re
html = open('/tmp/home.html').read()
for pat in [r'jsname=\"([A-Za-z0-9_-]+)\"', r'role=\"main\"']:
    print(pat, set(m.group(0) for m in re.finditer(pat, html)))
"
```

Want to start stripping something Sites ships (e.g. the Report-abuse
trailer) → add a CSS selector to `STRIP_SELECTORS` in
`scraper/config.py`. Today it's empty — we mirror Sites 1:1.

Google-hosted image URL shapes are matched in `asset_fetcher.should_rehost()`
by their stable host and path families. Add a new family there, with a test,
if Sites changes it again.

## Triggers

- **CLI (persist to repo)**: `python -m scraper run` locally, then commit
  the diff under `frontend/public/content-mirror/`. This is how content
  changes enter the repo; nothing automated commits for us.
- **Admin button (ephemeral VPS refresh)**: `POST /api/admin/content/resync`
  (admin-only) in the lending React app, at `/ludoteca/admin/content`.
  Streams progress via SSE at `GET /api/admin/content/events`. The button
  writes to the VPS `content-cache` volume that Caddy serves — it does
  **not** touch the git checkout. Useful for editors who want to see their
  Sites edits on the live VPS immediately without waiting for a dev to run
  the CLI + commit. On the next deploy the VPS cache is re-seeded from the
  most recent git commit, so anything that didn't make it into git is lost.

## Known gotchas

- **Runs can produce diffs without editorial changes.** Source markup includes
  per-request metadata that may change between fetches. Review the content
  before committing a scrape; the Google Sites scripts themselves are removed.
- **Per-request image URLs.** Google Sites rotates `googleusercontent.com`
  URLs per fetch. We content-address assets so the files-on-disk set is
  stable across runs — image filenames only change when the image bytes do.
- **Calendar iframe and Google styles.** `/calendario` embeds Google Calendar,
  which remains an external embed. Google Fonts and the Sites stylesheet are
  also retained, so those resources are requested from Google when a page loads.
- **Local navigation and disclosure behavior.** Google Sites scripts are
  removed because their runtime can send visitors back to the upstream site.
  The local site-shell provides navigation, and its embedded bundle restores
  expand/collapse behavior for mirrored disclosure cards.
- **Deletion guard.** If more than 50 % of previously mirrored pages would
  disappear in a single run, the writer aborts. Pass
  `python -m scraper run --force-delete` to override — e.g. if Sites
  legitimately removed many pages at once.
- **Accented URLs.** `/juegos-de-rol/campañas` is mirrored at
  `/juegos-de-rol/campanas`. Caddy 301s the accented form.
- **Every run re-downloads every image**, because we need to hash the
  bytes to know the filename. Cheap for ~170 images; would need tuning
  if the site grows an order of magnitude.
