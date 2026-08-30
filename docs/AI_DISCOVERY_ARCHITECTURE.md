# AI discovery architecture

How Career Case Files becomes an opportunity discovery engine without stopping being the
thing it already is: a hand-curated board of researched roles, each one benchmarked against
a real resume.

This document is the plan of record. It describes the code as it exists today, the models
that replace or extend it, and the order the work happens in. Sections 1–5 are an audit of
the shipped v1. Sections 6–19 are design.

**Status:** Phase A complete (this document). Phase B complete (first-class companies).
Phase C foundations complete (custom fields, custom sections, tags, field definitions).
Phases D onward are designed here, not built.

---

## 1. Existing company architecture

There isn't one. That is the single largest gap.

A company today is a **string on a case file** — `case.company` — plus two derived reads in
`store.js`:

```js
function companies() {        // distinct non-empty case.company, sorted
function industriesInUse() {  // distinct non-empty case.industry, sorted
```

Consequences of the string model:

- Nowhere to hang company-level knowledge: culture, benefits, comp bands, hiring patterns,
  careers URL, research sources.
- No identity. `PNC`, `PNC Bank` and `PNC Financial Services` are three employers.
- Renaming an employer means editing every case file by hand.
- Company-to-company reasoning ("similar employers", "who else hires this role") has no
  object to attach to and no stable id to reference.
- `industry` is stored per case, so two roles at the same employer can disagree about what
  industry that employer is in.

The filter pickers in `app.js` (`renderBoard` → `syncPicker`) are built from
`Store.companies()`, and they self-heal when a value disappears. Any replacement must keep
returning a sorted list of display names for that code path.

## 2. Existing case file architecture

`normalizeCase` in `store.js` is the schema. Every path into the app — localStorage, import,
sync pull, seed — passes through it, and it is total: it never throws, it drops what it
cannot understand, and it fills every field. That property is worth preserving exactly.

```js
Case {
  id, title, company, industry, location, sourceUrl, subtitle,
  tone,        // ready | target | blocked      -> the rubber stamp
  stamp,       // free text, defaults to TONE_LABEL[tone]
  stage,       // researching | applied | interviewing | offer | closed
  licenses,    // one free-text line
  overview,    // prose
  fit: [ { text, refs: [resumeItemId] } ],
  gaps: [ string ],
  verdict, notes,
  dates: { researched, applied, lastContact }
}
```

What is fixed and what is free:

- **Fixed:** the section list. Overview, Where you fit, Gaps, Notes, Verdict. Rendered by
  `cardHtml` as a hardcoded run of `<details>` blocks.
- **Fixed:** `licenses` as a single string. An AML role needs CAMS-preferred, a monitoring
  platform and a caseload; an MLO role needs NMLS, a production goal and a commission
  structure. One string cannot carry either.
- **Free:** `fit`, `gaps`, `notes` are unbounded lists/prose.
- **Missing:** tags, custom fields, custom sections, requirements as structured records,
  provenance, compensation, work arrangement.

The citation mechanism is the load-bearing idea in the codebase and constrains everything
after it: `fit[].refs` holds resume item ids, `saveResume` garbage-collects refs whose resume
line is gone, and `resumeUsage()` counts citations per resume line. **Any AI-produced claim of
fit must use this same mechanism** — an AI fit point with no `refs` is an assertion, and the
app's entire premise is that assertions point at something real.

## 3. Existing resume architecture

```js
Resume {
  name, headline,
  items: [ { id, kind, label, detail, status } ]
}
```

`kind` is one of `experience | skill | certification | education`. `status` is only meaningful
on certifications: `held | in-progress | planned | none`. That `none` value is doing real work
— it records a license the user knows they need and does not have, which is exactly the input
a gap engine wants.

Limits for matching purposes: no dates, no employer/duration on experience items, no
proficiency on skills, no free-form aliases. A skill is a label and a paragraph of detail.
Requirement matching therefore has to be **evidence-based rather than string-based**: the AI
proposes which resume items back a requirement, and the user confirms. This is a feature, not
a workaround — see §13.

## 4. Existing career arc architecture

```js
Arc {
  id, name, theme, template: bool,
  stages: [ { timeframe, title, company, comp, desc, linkedCase } ]
}
```

Arcs are **narrative, not analytical**. `timeframe` and `comp` are display strings ("Yr 3–6",
"~$109k–$200k") — not parseable, deliberately. `linkedCase` is the only structural edge in the
whole document: arc stage → case file, one direction, nulled by `deleteCase`.

`template: true` marks the ten seeded PNC arcs; the arc tabs split on this flag, and
`upsertArc` forces user-saved arcs to `false` while preserving the flag when editing an
existing one. AI-suggested arcs must not be a third state on this flag — they live in a
separate suggestion list until saved (§11 pattern, applied to arcs).

For arc-aware discovery, stages need optional structured companions to the display strings:
a role family reference, a target comp range in numbers, and the gaps that stage is meant to
close. Added additively; the display strings stay authoritative for rendering.

## 5. Existing sync model

One document per secret key, in Workers KV, keyed by `SHA-256(key)` so the namespace never
holds the credential. Routes: `GET /doc`, `PUT /doc` (If-Match carries the last-seen rev,
`*` forces), `DELETE /doc`. A 409 returns the server document so the client can show both
sides.

Client (`store.js`): `probe` / `pull` / `push` / `adoptServer` / `resolveConflict`, with a
1200 ms debounce on push after any `persist()`. Conflict resolution is whole-document — the
user picks a side. There is no merge, and none is planned.

Two hard constraints for everything below:

1. **`MAX_BODY_BYTES = 1_000_000`.** The whole document, including every AI analysis and every
   discovered job, must fit in 1 MB of JSON. This is the binding constraint on the AI cache
   design (§15) and the reason discovered jobs are capped and prunable (§11).
2. **`normalizeDoc` drops unknown top-level keys.** A device running older code that pulls a
   newer document will silently strip the new containers and push the stripped version back.
   Mitigation: `schema` is bumped with every container addition, and new containers are added
   to `normalizeDoc` *before* any code writes them. See §19.

---

## 6. Best AI integration points

Ranked by value per unit of risk. The rule that orders them: AI is most useful where it
proposes structure over text the user already trusts, and least useful where it would assert
facts about the world.

| # | Integration point | Input | Output | Risk |
|---|---|---|---|---|
| 1 | **Requirement extraction** | pasted job description | structured requirements | Low — the posting is the source |
| 2 | **Evidence proposal** | requirements + resume items | candidate `fit[].refs` | Low — user confirms each |
| 3 | **Gap identification** | requirements minus evidence | gap list + severity | Low — derived from 1 and 2 |
| 4 | **Field/section suggestion** | requirements + job family | proposed `fields` / `sections` | Low — user accepts or ignores |
| 5 | **Role family inference** | title + requirements | family + aliases | Medium — normalization judgment |
| 6 | **Search strategy generation** | profile + arc + filters | search queries | Medium — cheap to be wrong |
| 7 | **Adjacent / stepping-stone reasoning** | families + gaps + arcs | ranked suggestions | Medium — labelled inference |
| 8 | **Cross-corpus gap ROI** | all stored requirements | skill → opportunity counts | Low — arithmetic over stored data |
| 9 | **Company research** | company name | sourced summaries | **High — requires real sources** |
| 10 | **Live job discovery** | queries | job records | **High — requires a real provider** |

Points 1–8 are reasoning over data the user already holds and are safe to build first.
Points 9–10 assert things about the world and are gated on a retrieval path with citations
(§14). Nothing in 9–10 ships as unsourced model recall.

**Non-goals for AI, permanently:** writing resume lines, writing fit points that cite nothing,
setting `stage` or dates, deleting anything, or being the last writer of any field the user
has edited.

## 7. Proposed company model

```js
Company {
  id,                  // "co-" + slug(name), deterministic — see §17
  name,
  aliases: [],         // "PNC Bank", "PNC Financial Services Group"
  industry, subIndustry,
  website, careersUrl,
  headquarters,
  locations: [],
  description,
  size,                // free text: "50k+ employees"
  companyType,         // Bank | Credit union | Fintech | Insurer | Agency | ...

  notes, cultureNotes, benefitsNotes, compensationNotes, hiringNotes,

  tags: [],
  fields: [ CustomField ],        // per-company custom fields
  jobTemplate: { fieldDefs: [] }, // employer-specific job fields (brief §31)

  favorite, watch,

  aiResearch: { summary, themes: [], sources: [sourceId], generatedAt, model, inputHash },
  aiMatch:    { bestRoles: [], arcFit: [], reasons: [], generatedAt, model, inputHash },

  createdAt, updatedAt
}
```

**Denormalization contract.** `case.company` stays on the case file as the display name and is
kept equal to `company.name` whenever the case is linked. This is deliberate redundancy:

- every existing read path (`companies()`, search, filters, export, print) keeps working
  untouched;
- an unlinked case (`companyId === null`) still shows its employer;
- an export opened by an older build still shows employer names.

`companyId` is the identity; `company` is the label. `Store.upsertCompany` rewrites both when
a name changes.

**Deletion never cascades.** Deleting a company nulls `companyId` on its cases and leaves the
name string in place. Research is lost; case files are not.

## 8. Proposed customizable job model

Additive to §2. Nothing is removed or renamed.

```js
Case {
  ...everything in §2 unchanged...

  companyId,                 // null when unlinked
  tags: [],
  fields:   [ CustomField ],
  sections: [ CustomSection ],

  // Phase E onward
  requirements: [ Requirement ],
  compensation: { min, max, currency, period, basis, source },
  arrangement: { mode, days, relocation },   // remote | hybrid | onsite
  roleFamilyId,
  jobSource: JobSource,
  availability: { status, firstSeen, lastSeen, lastChecked },
  feedback: [ { verdict, at, note } ],
  favorite,
  ai: { analysis, match, generatedAt, model, inputHash }
}

CustomField {
  id, defId,               // defId links to a reusable FieldDefinition, or null
  label,
  type,                    // text | longtext | number | date | url | select | boolean
  value,                   // always stored as a string; type drives input and display
  section,                 // free-text group heading, "" = ungrouped
  options: [],             // select only
  provenance: Provenance
}

CustomSection { id, title, body, provenance }

FieldDefinition { id, label, type, section, options: [], scope, createdAt }
```

Why a **flat `fields` array with a `section` string** rather than nested sections: fields and
sections are edited independently and often, a flat array survives partial edits without
orphaning, and grouping is a render-time `reduce`. Nesting would make every add and remove a
tree operation for no gain.

Why `value` is **always a string**: it round-trips through JSON, through the sync document,
through export/import and through an `<input>` with no coercion layer, and `type` is only ever
a hint for the input control and the display. A number field holding `"~$85k–$95k"` is a
feature — the user is not blocked by the type they picked earlier.

`FieldDefinition` exists so that "NMLS required" is the *same* field across eleven mortgage
case files: it makes cross-case questions ("which roles want CAMS?") answerable, and it is the
hook that role templates (brief §32) and AI field suggestions (brief §29) both attach to.

## 9. Proposed AI provider interface

```js
AIProvider {
  analyzeJob({ description, title, company })  -> JobAnalysis
  compareResume({ requirements, resume })      -> MatchResult
  recommendJobs({ profile, context, filters }) -> Recommendation[]
  recommendCompanies({ profile, context })     -> CompanyRecommendation[]
  analyzeCareerArc({ arc, profile })           -> ArcAnalysis
  researchCompany({ name, questions })         -> ResearchResult   // requires retrieval
  suggestFields({ analysis })                  -> FieldDefinition[]
  suggestRoleFamilies({ titles })              -> RoleFamily[]
}
```

Implementations: `AI.remote` (the Worker proxy, §16) and `AI.null` (returns empty results with
`available: false`, so every call site is written once and the app runs unchanged with no AI
configured). The null provider is not a stub — it is the permanent offline mode, and the UI
must be legible with it active.

Every method returns `{ ok, data, error, meta: { model, generatedAt, inputHash, cached } }`.
Nothing in the UI reads a raw model response.

## 10. Proposed job provider interface

```js
JobProvider {
  id, name, capabilities: { search, fetchOne, freshness },
  search(query, filters) -> { jobs: [RawJob], nextCursor }
  getJob(externalId)     -> RawJob
  normalize(raw)         -> DiscoveredJob
}
```

Registered in a map so sources are additive. Planned order: `manual` (paste a URL or a
description — works with no infrastructure and is the honest default), then a public
structured feed, then employer career sites.

The AI is **not** a job provider. A model listing "current openings" from recall is
fabrication. `AIProvider.recommendJobs` returns *hypotheses to search for* — titles, families,
companies, queries — never job records.

## 11. Proposed discovery inbox

```js
DiscoveredJob {
  id, title, companyName, companyId,   // companyId resolved on promotion, not on discovery
  location, arrangement, compSummary, snippet, url,
  source: JobSource,
  discoveredVia: { kind, refId },      // arc | case | company | query | watchlist
  match: { current, potential, arcValue, readiness, reasons: [], gaps: [] },
  status,                              // new | interested | dismissed | saved | applied
  dedupeKey,
  availability: { status, firstSeen, lastSeen, lastChecked },
  createdAt
}

JobSource { provider, sourceUrl, discoveredAt, lastChecked, externalId }
```

Discovered jobs live in `doc.discoveredJobs`, **never** in `doc.cases`. Promotion to a case
file is an explicit user action that copies fields across and sets `case.jobSource`. Dismissed
entries are kept as tombstones (id + dedupeKey + verdict only) so the same job is not
rediscovered forever; the full record is pruned. Given the 1 MB document ceiling (§5), the
inbox is capped and prunes oldest-dismissed-first.

Dedupe key: normalized `externalId`, else normalized `url`, else
`slug(company) + '|' + slug(title) + '|' + slug(location)`.

## 12. Proposed role family model

```js
RoleFamily {
  id, name,
  aliases: [],          // titles that mean this
  relatedRoles: [],     // ids — same function, different level or specialism
  adjacentRoles: [],    // ids — different function, transferable skills
  typicalRequirements: [ { label, kind, weight } ],
  seedSkills: [],
  source                // user | ai | seed
}
```

The point of families is that employers name the same job differently: AML Analyst, BSA
Analyst, Financial Crimes Analyst, KYC Analyst, Financial Intelligence Analyst. Without
normalization every count, every "same role elsewhere" and every ROI number is wrong.

Bootstrapped from the titles already on the board, extended by AI suggestion, always editable.
A family is a **user-owned taxonomy**, not a fixed ontology.

## 13. Proposed recommendation model

Five separate scores. Never one blended number — a single "87% match" hides which of five
different things is true, and the user cannot act on it.

```js
Recommendation {
  id, kind,                        // job | company | role | arc | action
  refId,
  scores: {
    currentFit,        // 0-100, evidence held today
    potentialFit,      // 0-100, counting in-progress and planned items
    arcValue,          // 0-100, movement along a saved arc
    readiness,         // 0-100, can this be credibly applied to this week
    strategicValue     // 0-100, what it unlocks beyond itself
  },
  reasons: [ { text, kind, refs: [] } ],   // kind: evidence | inference | recommendation
  gaps:    [ { label, severity, blocking } ],
  confidence,                       // high | medium | low
  provenance: Provenance,
  generatedAt, model, inputHash
}
```

`reasons[].refs` carries resume item ids, so a recommendation's evidence renders with the same
citation chips as a fit point (§2). A reason with `kind: 'evidence'` and no refs is invalid and
is rejected by the validator — that rule is what keeps the feature honest.

## 14. Provenance and source model

```js
Source { id, url, title, publisher, retrievedAt, publishedAt, sourceType }
// sourceType: posting | employer-site | filing | news | aggregator | user

Provenance {
  origin,        // user | posting | resume | external | ai-inference | ai-recommendation
  confidence,    // high | medium | low | ''
  sourceId,      // -> doc.sources[]
  model, generatedAt, note
}
```

Every AI-written field carries a `Provenance`. The UI renders origin as a visible marker, and
`origin: 'user'` renders as nothing at all — the user's own writing needs no badge.

**The rule:** `external` requires a `sourceId`. `ai-inference` and `ai-recommendation` never
get one and are never displayed as fact. A company research claim with no source is not
stored.

Sources are stored once in `doc.sources` and referenced by id, because the same posting backs
many claims and 1 MB is not a lot of room.

## 15. AI caching strategy

Each AI result stores `inputHash` — a cheap stable digest of exactly the inputs that produced
it (resume revision + job description + prompt version). A cached result is reused whenever the
hash matches. Re-analysis happens on: hash change, an explicit refresh button, or a stored
`promptVersion` bump. Never on render, never on load, never on a timer.

Results are stored **structured, not as prose**, so a cached analysis can be re-rendered,
filtered and counted without another call. Cross-case work (gap ROI, prioritization) is
computed locally from stored analyses — one pass over the document, zero API calls.

Batching: one call per job for extraction and matching together, not one per requirement.
Cost target is a handful of calls per newly added case file and effectively zero at rest.

## 16. Security model

- **No API key ever reaches the browser.** The existing sync Worker gains an `/ai` route; the
  key lives in a Worker secret. The client sends a task name and a payload, never a raw prompt
  with credentials attached.
- The sync Bearer key authenticates AI calls too — same credential, same failure mode, no
  second account system.
- **Payload minimization.** Requests carry only the fields the task needs. Name, employer
  history and contact details are stripped unless the task genuinely requires them; resume
  items go as `{ id, kind, label, detail }`. A discovery query does not need to know who the
  user is.
- Server-side rate limiting and a per-request size cap, so a loop in the client cannot become
  a bill.
- Three data planes stay separate and are labelled as such in code: **local** (localStorage,
  everything), **synced** (the KV document, everything), **AI request** (a minimized
  projection, built by an explicit `project*` function per task — never `clone(doc)`).

## 17. Migration plan

Deterministic and idempotent, run inside `normalizeDoc` so it applies to localStorage loads,
imports and sync pulls identically.

```
for each case with a non-empty company string and no companyId:
    id = "co-" + slug(company)
    company = find(id) or create { id, name: case.company, industry: case.industry }
    case.companyId = company.id
```

- **Deterministic:** ids derive from the name, not from a clock or a random source. Two devices
  migrating the same document independently produce byte-identical results, which matters
  because both may push.
- **Idempotent:** already-linked cases are skipped; existing companies are reused. Running the
  migration on its own output changes nothing.
- **Lossless:** no case field is removed. `case.company` and `case.industry` stay exactly as
  they were.
- **Reversible in effect:** deleting every company object leaves a working v1 document.

Company `industry` is seeded from the first case that names one. Nothing else is inferred —
notably not `locations`, because a job's location is not the employer's footprint.

Legacy v0 keys stay untouched, as they were in v1.

## 18. Implementation phases

| Phase | Scope | State |
|---|---|---|
| A | Architecture audit, this document | **done** |
| B | Companies first-class, migration, company panel | **done** |
| C | Custom fields, custom sections, tags, field definitions | **foundations done** |
| D | AI provider interface, Worker `/ai` route, output schemas and validation | next |
| E | Requirement extraction, evidence proposal, gap detection | |
| F | Role families, aliases, adjacency | |
| G | Discovery inbox, search strategy generation | |
| H | Company scout, similar employers | |
| I | Arc-aware discovery, stepping stones, suggested arcs | |
| J | Feedback loop, exclusions, favorites | |
| K | Watchlists, staleness tracking | |
| L | Intelligence dashboard, gap ROI, prioritization | |
| M | Regression pass: migration, sync, export/import, print, mobile | |

The app is fully working at the end of every phase. No phase leaves a half-migrated document.

## 19. Regression risks

| Risk | Why it bites | Mitigation |
|---|---|---|
| Old build pulls a new document | `normalizeDoc` drops unknown top-level keys, then pushes the stripped copy back — silent data loss across devices | Bump `SCHEMA` with every container; add containers to `normalizeDoc` before anything writes them; deploy all devices from one URL |
| 1 MB sync ceiling | AI analyses and discovered jobs are the first things large enough to matter | Structured not prose; sources deduplicated by id; inbox capped and pruned; document size surfaced in the sync panel |
| Company / case name drift | `case.company` is denormalized; an edit in one place leaves the other stale | Single writer: `upsertCompany` updates both; company deletion nulls `companyId` and keeps the string |
| Filters break on renamed companies | `syncPicker` falls back to "all" when a value vanishes — correct but surprising mid-session | Existing self-healing kept; filters key on display name, unchanged |
| Migration running twice on two devices | Both push; a non-deterministic id would fork the company list | Slug-derived ids (§17) |
| Citation garbage collection | `saveResume` prunes `fit[].refs`; new ref-holders (`requirements`, `reasons`) must be pruned too or they rot into dangling ids | Every new structure holding resume ids joins the same sweep |
| AI overwriting user edits | The worst failure this product can have — it destroys trust in the record | AI writes to `ai.*` and to *proposals*; promotion into user fields is always an explicit accept; `provenance.origin === 'user'` is never overwritten |
| Print layout | New sections and fields land inside `.card`; `print-one` opens all `<details>` | New blocks reuse the existing `<details>` / `.section-body` structure so print rules apply unchanged |
