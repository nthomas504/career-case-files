# Career Case Files — Product Brief & Build Guide

**Prepared by:** Nicolas Thomas
**Status:** v0 prototype exists and is in daily use. This document scopes v1 — expanding beyond PNC into a general financial-industry (and adjacent-industry) job-search assistant.

---

## 1. What this is

Career Case Files started as a personal tool to track and compare specific job openings against my own resume — originally scoped to internal roles at PNC, where I currently work. Each "case file" is a researched role with a fit/gap analysis, license and certification requirements, and a verdict on whether it's a realistic near-term move, a longer-term target, or not worth pursuing. A second layer, "arcs," strings multiple case files together into a multi-year career trajectory toward a specific income and seniority goal.

The prototype works and is genuinely useful. The ask now is to take it from a single-company personal tracker to a proper job-search assistant that covers the financial industry broadly, plus adjacent fields that fit my actual background (compliance, banking operations, and journalism/communications).

## 2. The problem this solves

Job searching across scattered company career pages is unstructured — postings live in different tabs, get lost, and there's no consistent way to judge "does this specific job actually fit my specific background" role by role. Spreadsheets can track applications, but they don't hold reasoning: why a role fits, what's missing, what it would take to close the gap, and how it connects to a longer-term plan. This tool is meant to be the place that reasoning lives.

## 3. Who this is for

Primary and currently only user: me. Financial services professional (banking/compliance background, BSA/AML and consumer lending experience) with a journalism degree, currently exploring both banking-track and communications-track roles. Built as a single-player tool — not a multi-user product, at least not yet (see Open Questions).

## 4. What already exists (v0 prototype)

A single self-contained HTML file (no build process, no server) with:

- **Case files** — 19 researched PNC roles, each with: title, team/location, a status stamp (ready / target / blocked), overview, fit bullets, gap bullets, licenses/certifications required, and a verdict. Fully add/edit/delete-able through an in-app form.
- **Suggested arcs** — 10 pre-built multi-stage career paths through PNC, each stage optionally linked to a case file, showing timeframe and rough comp target per stage.
- **Custom arc builder** — a form to build, save, edit, and delete your own arcs from scratch, linking stages to any saved case file.
- **Persistence** — currently browser `localStorage`, tied to one browser on one device. No account, no login, no server.
- **Hosting** — free static hosting (GitHub Pages), makes the page reachable from any device's browser, but each device keeps its own separate local copy of the data (this is the main limitation to solve for in v1 — see §9).
- **Visual design** — a deliberate "case file / dossier" aesthetic (manila-paper tones, typewriter-adjacent mono type for labels, rubber-stamp-style status badges) rather than generic SaaS styling. Worth preserving; it's part of what makes this feel like a personal tool rather than a template.

This file is the reference implementation — treat it as the working prototype and starting point, not a throwaway mockup.

## 5. Where this needs to go (v1 scope)

1. **Multi-employer, not just PNC.** Case files need a `company` field and should support any employer, not just internal postings at one bank.
2. **Industry scope beyond banking.** The tool should accommodate roles in financial services broadly (other banks, wealth management firms, fintech, insurance) and adjacent fields that fit my actual credentials (compliance/risk roles at non-bank financial firms, corporate communications roles, etc.) — not hard-coded to one company's org chart.
3. **Resume-anchored fit analysis.** Every case file's fit/gap write-up should be explicitly benchmarked against my actual resume (skills, certifications, work history) rather than freeform — ideally the resume itself becomes a first-class object in the tool, not just background context.
4. **Arcs that can span employers.** An arc should be able to move from "current role" → "role at Company B" → "role at Company C," not just up one company's ladder.
5. **Cross-device sync.** The single biggest functional gap versus the prototype — see §9 for the tradeoffs involved.
6. **Application-stage tracking (new).** Each case file should be able to move through a status beyond just fit/gap — e.g., Researching → Applied → Interviewing → Offer → Rejected/Withdrawn — with dates, so this becomes a true application tracker, not just a research tool.

## 6. Core feature requirements

- Add, edit, delete case files (already exists — carry forward)
- Add, edit, delete arcs, both suggested/template arcs and fully custom ones (already exists — carry forward)
- Filter/search case files by company, status, or industry
- Link case files to arc stages (already exists — carry forward)
- Attach or reference a resume, and allow the fit/gap write-up per case file to explicitly cite which resume line supports which fit point
- Track application status and key dates per case file
- Free-text notes field per case file (interview prep notes, contact names, follow-up reminders)
- Export/print a single case file or full board (useful before an interview, or to share with a mentor)

## 7. Data model (starting point)

**Case file**
- `id`, `title`, `company`, `industry`, `location`, `source_url`
- `status` (ready / target / blocked) and `application_stage` (researching / applied / interviewing / offer / closed)
- `overview`, `fit[]`, `gaps[]`, `licenses`, `verdict`
- `notes`, `dates` (researched, applied, last contact)

**Arc**
- `id`, `name`, `stages[]` — each stage: `timeframe`, `title`, `company` (if different from current employer), `comp_target`, `desc`, `linked_case_id`

**Resume** (new object)
- Structured skills/certifications/experience list that case-file fit analysis can reference directly, rather than fit bullets being freeform text disconnected from an actual resume record

## 8. Non-functional requirements

- **Free or near-free to run.** This is a personal tool, not a funded product — hosting and any backend costs need to stay minimal. This is a real constraint the PM should weigh explicitly against §9, not something to solve by defaulting to paid infrastructure.
- **Mobile-friendly.** Needs to be genuinely usable on a phone browser, not just a shrunk desktop layout.
- **No login friction if avoidable.** A single-user tool shouldn't require a heavyweight auth system unless cross-device sync makes one unavoidable.
- **Fast.** Static-feeling and instant — this shouldn't feel like a heavyweight web app.

## 9. The core technical tradeoff to resolve

The prototype's `localStorage` approach is free and simple, but data doesn't follow you between devices or browsers — your phone and your laptop each keep a separate copy. Solving that requires an actual backend and database, which introduces cost, complexity, and (usually) a login system. Two honest paths:

- **Stay local-only:** keep the free static-hosting approach, accept that each device has its own data, and treat "the source of truth" as whichever device you use most. Zero cost, zero new complexity.
- **Add real sync:** a lightweight backend with a free-tier database (options like Supabase or Firebase have free tiers suitable for a single user's data volume) plus simple authentication. Still low/no cost at this scale, but a genuinely bigger build — new architecture, not an incremental change.

This is the single most consequential decision in this document. It should be settled explicitly with me before development starts, not assumed either way.

## 10. Design language to preserve

The "case file" concept is intentional, not decorative — it should keep feeling like a personal dossier, not a generic dashboard. Keep: the manila/paper color palette, the serif-headline-plus-monospace-label typographic pairing, the rubber-stamp status badges, and the plain hairline-rule structure. Avoid generic SaaS card-grid styling, gradients, or a corporate-blue palette — that would undercut the entire point of the aesthetic.

## 11. Open questions for the PM and me to resolve together

1. Local-only vs. real sync (§9) — and if sync, what's an acceptable amount of setup complexity and any cost, even if minimal?
2. Is this staying single-user indefinitely, or could it ever become something other job-seekers use? (Affects how much to invest in generalizing vs. keeping it personal.)
3. Should resume parsing/matching be automated eventually (upload a resume, auto-suggest fit bullets), or should fit analysis stay a manual, deliberate write-up per role?
4. How much history/versioning matters — do I need to see how a case file's assessment changed over time, or is the current snapshot always enough?
5. Timeline and priority order across the features in §6 — what's the smallest useful v1?

## 12. Success criteria

I'll know this is working if: I can research a role at any financial-industry (or adjacent) employer and get the same structured fit/gap/verdict treatment the PNC roles already get; my data is available wherever I actually open the tool; and case files that turn into real applications can be tracked through to an outcome without switching to a separate spreadsheet.
