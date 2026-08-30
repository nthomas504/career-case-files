# Career case files

Researched job openings, benchmarked against a resume, tracked through to an outcome.

Each **case file** is one role at one employer with a fit/gap analysis, licensing requirements
and a verdict. **Arcs** string case files together into a multi-year trajectory. The fit points
cite specific lines of your resume, so "this fits" always points at something real.

This is v1. It carries forward the v0 prototype's 19 researched PNC roles and 10 arc templates,
and generalises the tool to any employer and industry. The v0 file is kept as
[`v0-prototype.html`](v0-prototype.html) for reference.

## Running it

No build step, no dependencies, no bundler. Open `index.html`, or serve the folder:

```bash
npx serve .
```

Deployed the same way it always was — push to GitHub Pages and the folder is the site.

## Layout

| File | What it is |
| --- | --- |
| `index.html` | Page shell. Markup only. |
| `styles.css` | All styling, including the mobile and print rules. |
| `seed.js` | The 19 researched case files, 10 arc templates and the starting resume. |
| `store.js` | Data model, migration from v0, localStorage, sync client. No DOM. |
| `app.js` | All rendering and event handling. Reads and writes through `Store`. |
| `worker/` | Optional Cloudflare Worker for cross-device sync. Not needed to run the app. |

v0 was one 1,261-line HTML file. v1 is roughly twice the size, so it is split — but still with no
build step, so the constraint that made the single file attractive is intact.

## What v1 added

- **Any employer, any industry.** Case files carry `company`, `industry`, `location` and a link
  to the posting. Filter and free-text search across all of it.
- **Resume as a real object.** Skills, certifications, experience and education are stored
  records. Each fit point ticks the resume lines that back it, and the card renders those as
  citations. The resume panel shows which lines are actually carrying weight and which are
  uncited.
- **Application tracking.** Researching → Applied → Interviewing → Offer → Closed, changeable
  straight from the card, with researched/applied/last-contact dates. Moving to Applied stamps
  today's date if one is not already set.
- **Arcs that cross employers.** Every stage has its own employer, so an arc can run
  PNC → Truist → Chime. The arc header says how many employers it spans.
- **Notes** per case file, for prep notes, contacts and follow-ups.
- **Print and export.** Print the whole board or one case file (the rest are hidden, and every
  collapsed section is opened first). JSON export/import, with import offering merge or replace.
- **Cross-device sync.** Optional. See below.

## Sync

`worker/` is a Cloudflare Worker holding **one document per secret key** — no accounts, no login
screen, no user table. Deploy it once, paste the endpoint and key on each device. Free tier
covers this use comfortably; expected cost is $0. Setup is in
[`worker/README.md`](worker/README.md).

Without it the app is exactly as it was: local to each browser, free, instant.

**How conflicts are handled.** Every write carries the revision the device last saw. If the
server has moved on, the write is refused and you get a banner naming both copies — how many case
files each has and when each was last edited — and you choose. Nothing is overwritten silently.

Connecting a device is deliberate for the same reason. If the key addresses nothing, the app asks
whether this is your first device or whether the key is mistyped, because those look identical
over the wire and only you can tell them apart. If the key already holds data, it asks which copy
should win. The alternative — guessing — silently creates a second silo that reports itself as
happily synced.

## Your data

- Local copy: `localStorage`, one document under `career-case-files:doc`.
- The v0 keys (`career-case-files`, `career-custom-arcs`) are read once on first load and folded
  into the new document. **They are deliberately left in place**, so the original data survives
  even if the migration got something wrong.
- Synced copy: only if you set up the Worker, only under your key.
- Nothing else leaves the browser. There is no analytics, no third-party call at runtime except
  Google Fonts.

## Tests

```bash
node worker/test/contract.mjs
```

20 checks over the sync endpoint: auth, revisions, conflict responses, body limits, CORS scoping,
and that the raw key is never used as a storage key. Runs against an in-memory KV — no network,
no deploy, no Wrangler.

The app itself has no test suite; it was verified by driving the real page.

## Decisions worth knowing

- **Sync via a key, not an account.** §8 of the brief asked for no login friction. A secret key
  in a password manager is the smallest thing that makes two devices agree. The trade: the key is
  the only credential — anyone with it has the data, and losing it loses the synced copy. Each
  device keeps its own local copy regardless.
- **Fit citations are manual.** Open question 3 in the brief asked whether resume matching should
  be automated. It is not. Ticking the resume lines that back a point takes a few seconds and
  keeps the reasoning yours.
- **No history or versioning.** Open question 4. A case file holds its current assessment only.
  Adding history later is a schema addition, not a rewrite.
- **Tenant-shaped, single-user.** The document is one object, so a second person would be a
  second document rather than a schema change. Nothing beyond that is built for multi-user.
- **`localStorage` remains the source of truth on each device.** Sync copies that document
  around; it is not a live database. The app works fully offline and pushes when it can.
