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
| `docs/` | [`AI_DISCOVERY_ARCHITECTURE.md`](docs/AI_DISCOVERY_ARCHITECTURE.md) — the plan for turning the board into a discovery engine. |
| `test/` | Node tests for the data layer. |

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

## What v2 added

Groundwork for AI-assisted discovery. The plan of record is
[`docs/AI_DISCOVERY_ARCHITECTURE.md`](docs/AI_DISCOVERY_ARCHITECTURE.md); this is what is
built so far.

- **Employers are records, not strings.** An employer used to be a word typed on a case file,
  which meant `PNC`, `PNC Bank` and `PNC Financial Services` were three employers and there was
  nowhere to put research. Now each one is a record with a careers link, hiring, compensation,
  benefits and culture notes, aliases, locations, tags and its own custom fields. The
  **employers** panel in the footer lists them; a case file's employer name is a link straight
  into the record.

  Renaming an employer updates every case file that points at it. Deleting the record deletes
  the research and nothing else — the case files stay, and keep the employer name they had.

- **Case files carry whatever a role actually needs.** Custom fields (short text, paragraph,
  number, date, link, choice, yes/no), custom sections and tags, all per case file. An AML file
  can carry a monitoring platform and an investigation caseload where a mortgage file carries an
  NMLS flag and a production goal, without either shape being wired into the app. Search covers
  all of it.

  Reusing a field name across case files registers it once in a shared library, so the board
  can later answer "how many of these roles actually want CAMS?" rather than just showing it.

- **Provenance is in the model.** Every custom field and section records where its value came
  from — you, the posting, the resume, a cited external source, or an AI inference or
  suggestion. Anything the app produced is badged; what you typed is not. Nothing writes a
  non-`user` origin yet, which is the point: the display rule exists before the thing it
  governs.

Your existing board migrates on first load: employers become records, case files link to them,
and nothing on a case file is changed or removed. The migration derives ids from the employer
name rather than a clock, so two devices that migrate the same board independently produce the
same result.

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
node test/store.mjs
```

39 checks over the data layer, loading `store.js` and `seed.js` into a `vm` context with a fake
`localStorage`. Covers the company migration — that it is deterministic, idempotent and loses
nothing off a case file — company records, custom fields, sections, tags and provenance, plus a
regression pass over the v1 behaviour those changes run through: resume citations and their
garbage collection, arc unlinking, stage tracking, filters and export/import.

```bash
node worker/test/contract.mjs
```

20 checks over the sync endpoint: auth, revisions, conflict responses, body limits, CORS scoping,
and that the raw key is never used as a storage key. Runs against an in-memory KV — no network,
no deploy, no Wrangler.

The UI has no test suite; it is verified by driving the real page.

## Decisions worth knowing

- **Sync via a key, not an account.** §8 of the brief asked for no login friction. A secret key
  in a password manager is the smallest thing that makes two devices agree. The trade: the key is
  the only credential — anyone with it has the data, and losing it loses the synced copy. Each
  device keeps its own local copy regardless.
- **Fit citations are manual.** Open question 3 in the brief asked whether resume matching should
  be automated. It is not. Ticking the resume lines that back a point takes a few seconds and
  keeps the reasoning yours. When AI does propose matches, it will propose *these* — a fit point
  that cites nothing is an assertion, and the whole premise is that assertions point at
  something real.
- **The employer name stays on the case file.** `companyId` is the identity; `company` is still
  the label, kept equal to the record's name. The redundancy is deliberate: every read path —
  search, filters, export, print — keeps working untouched, an unlinked case file still shows
  its employer, and an export opened by an older build still reads.
- **No history or versioning.** Open question 4. A case file holds its current assessment only.
  Adding history later is a schema addition, not a rewrite.
- **Tenant-shaped, single-user.** The document is one object, so a second person would be a
  second document rather than a schema change. Nothing beyond that is built for multi-user.
- **`localStorage` remains the source of truth on each device.** Sync copies that document
  around; it is not a live database. The app works fully offline and pushes when it can.
