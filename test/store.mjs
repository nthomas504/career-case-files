/* Career case files — data layer tests.
 *
 * store.js is a browser IIFE with no module system, so the tests load it into a
 * vm context alongside seed.js and a small fake of the four browser things it
 * touches: localStorage, crypto.getRandomValues, setTimeout and console.
 *
 *   node test/store.mjs
 *
 * No network, no deploy, no browser. Covers the company migration (schema 2 -> 3)
 * and the customization foundations, plus a regression pass over the v1
 * behaviour those changes run through: citations, arc unlinking, filters,
 * export/import.
 */

import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const seedSrc = fs.readFileSync(path.join(root, 'seed.js'), 'utf8');
const storeSrc = fs.readFileSync(path.join(root, 'store.js'), 'utf8');

let passed = 0;
const failures = [];

function check(name, fn) {
  try {
    fn();
    passed++;
  } catch (e) {
    failures.push(name + ': ' + e.message);
  }
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg || 'assertion failed');
}

function assertEqual(actual, expected, msg) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) throw new Error((msg || 'not equal') + '\n  actual:   ' + a + '\n  expected: ' + b);
}

/* ---------- harness ---------- */

/* A fresh Store, backed by a fresh fake localStorage. `stored` is what sits
   under the document key before load — pass null for a first run. */
function makeStore(stored) {
  const backing = new Map();
  if (stored) backing.set('career-case-files:doc', JSON.stringify(stored));

  const localStorage = {
    getItem: (k) => (backing.has(k) ? backing.get(k) : null),
    setItem: (k, v) => backing.set(k, String(v)),
    removeItem: (k) => backing.delete(k)
  };

  const sandbox = {
    localStorage,
    console: { error() {}, warn() {}, log() {} },
    setTimeout: () => 0,
    clearTimeout: () => {},
    JSON,
    Date,
    Math,
    Object,
    Array,
    Uint8Array,
    String,
    Number,
    Error
  };
  sandbox.window = sandbox;
  sandbox.crypto = {
    getRandomValues(arr) {
      for (let i = 0; i < arr.length; i++) arr[i] = (i * 37 + 11) % 256;
      return arr;
    }
  };

  const context = vm.createContext(sandbox);
  vm.runInContext(seedSrc, context, { filename: 'seed.js' });
  vm.runInContext(storeSrc, context, { filename: 'store.js' });
  const Store = vm.runInContext('Store', context);
  Store.load();
  return { Store, raw: () => JSON.parse(backing.get('career-case-files:doc')) };
}

/* A v1 document, exactly the shape store.js wrote before companies existed. */
function v1Doc() {
  return {
    schema: 2,
    rev: 4,
    updatedAt: '2026-01-02T03:04:05.000Z',
    profile: { title: 'Career case files', goal: 'Target: $200k+ within 10 years' },
    resume: {
      name: 'Nicolas Thomas',
      headline: 'Branch Banker',
      items: [
        { id: 'r-bsa', kind: 'skill', label: 'BSA/AML', detail: 'Screening', status: '' },
        { id: 'r-nmls', kind: 'certification', label: 'NMLS', detail: '', status: 'held' }
      ]
    },
    cases: [
      {
        id: 'aml-analyst', title: 'AML Analyst', company: 'Capital One',
        industry: 'Risk & Compliance', location: 'McLean, VA', sourceUrl: '',
        subtitle: 'Financial Crimes', tone: 'target', stamp: 'Target',
        stage: 'researching', licenses: 'CAMS preferred',
        overview: 'Transaction monitoring alerts.',
        fit: [{ text: 'BSA/AML screening daily', refs: ['r-bsa'] }],
        gaps: ['No investigations experience'],
        verdict: 'Strong target.', notes: 'Recruiter: none yet.',
        dates: { researched: '2026-01-01', applied: '', lastContact: '' }
      },
      {
        id: 'fraud-analyst', title: 'Fraud Strategy Analyst', company: 'Capital One',
        industry: 'Risk & Compliance', location: 'Remote', sourceUrl: '',
        subtitle: '', tone: 'target', stamp: 'Target', stage: 'applied', licenses: '',
        overview: 'Fraud rules tuning.', fit: [], gaps: [], verdict: 'Maybe.', notes: '',
        dates: { researched: '', applied: '2026-01-05', lastContact: '' }
      },
      {
        id: 'mlo', title: 'Mortgage Loan Officer', company: 'PNC',
        industry: 'Banking', location: 'Baltimore, MD', sourceUrl: '',
        subtitle: '', tone: 'ready', stamp: 'Ready now', stage: 'researching',
        licenses: 'NMLS required', overview: 'Origination.',
        fit: [{ text: 'NMLS already registered', refs: ['r-nmls'] }],
        gaps: [], verdict: 'Fastest start.', notes: '',
        dates: { researched: '', applied: '', lastContact: '' }
      },
      {
        id: 'unattached', title: 'Communications Manager', company: '',
        industry: 'Communications', location: '', sourceUrl: '', subtitle: '',
        tone: 'target', stamp: 'Target', stage: 'researching', licenses: '',
        overview: 'Editorial and content strategy.', fit: [], gaps: [],
        verdict: 'Adjacent.', notes: '',
        dates: { researched: '', applied: '', lastContact: '' }
      }
    ],
    arcs: [
      {
        id: 'arc-fincrime', name: 'Financial crimes', theme: '', template: false,
        stages: [
          { timeframe: 'Now', title: 'Branch Banker', company: 'PNC', comp: '', desc: '', linkedCase: null },
          { timeframe: 'Yr 1', title: 'AML Analyst', company: 'Capital One', comp: '', desc: '', linkedCase: 'aml-analyst' }
        ]
      }
    ]
  };
}

/* ---------- phase B: company migration ---------- */

check('migration creates one company per distinct employer', () => {
  const { Store } = makeStore(v1Doc());
  const names = Store.getCompanies().map((c) => c.name).sort();
  assertEqual(names, ['Capital One', 'PNC'], 'company records');
});

check('migration links every case that names an employer', () => {
  const { Store } = makeStore(v1Doc());
  assertEqual(Store.findCase('aml-analyst').companyId, 'co-capital-one');
  assertEqual(Store.findCase('fraud-analyst').companyId, 'co-capital-one');
  assertEqual(Store.findCase('mlo').companyId, 'co-pnc');
});

check('a case with no employer stays unlinked rather than inventing one', () => {
  const { Store } = makeStore(v1Doc());
  assertEqual(Store.findCase('unattached').companyId, null);
  assertEqual(Store.getCompanies().length, 2);
});

check('migration loses nothing on the case file', () => {
  const before = v1Doc();
  const { Store } = makeStore(before);
  const after = Store.findCase('aml-analyst');
  const source = before.cases[0];
  ['title', 'company', 'industry', 'location', 'subtitle', 'tone', 'stamp',
   'stage', 'licenses', 'overview', 'verdict', 'notes'].forEach((k) => {
    assertEqual(after[k], source[k], 'field ' + k);
  });
  assertEqual(after.fit, source.fit, 'fit and citations');
  assertEqual(after.gaps, source.gaps, 'gaps');
  assertEqual(after.dates, source.dates, 'dates');
});

check('company industry is seeded from the first case that names one', () => {
  const { Store } = makeStore(v1Doc());
  assertEqual(Store.findCompany('co-capital-one').industry, 'Risk & Compliance');
  assertEqual(Store.findCompany('co-pnc').industry, 'Banking');
});

check('a job location is never mistaken for the employer footprint', () => {
  const { Store } = makeStore(v1Doc());
  assertEqual(Store.findCompany('co-capital-one').locations, []);
  assertEqual(Store.findCompany('co-capital-one').headquarters, '');
});

check('migration is deterministic across independent devices', () => {
  const a = makeStore(v1Doc()).raw();
  const b = makeStore(v1Doc()).raw();
  a.updatedAt = b.updatedAt = 'x';
  assertEqual(a, b, 'two devices produced different documents');
});

check('migration is idempotent — a migrated document migrates to itself', () => {
  const once = makeStore(v1Doc()).raw();
  const twice = makeStore(once).raw();
  once.updatedAt = twice.updatedAt = 'x';
  assertEqual(twice, once, 'second pass changed the document');
});

check('a v1 document with no schema field still migrates', () => {
  const doc = v1Doc();
  delete doc.schema;
  const { Store } = makeStore(doc);
  assertEqual(Store.getCompanies().length, 2);
});

check('every seeded case file gets a company on a first run', () => {
  const { Store } = makeStore(null);
  const unlinked = Store.getCases().filter((c) => c.company && !c.companyId);
  assertEqual(unlinked.map((c) => c.id), [], 'seed cases left unlinked');
  assert(Store.getCompanies().length > 0, 'no companies built from the seed');
});

/* ---------- phase B: company records ---------- */

check('renaming a company rewrites the label on its case files', () => {
  const { Store } = makeStore(v1Doc());
  const co = Store.findCompany('co-capital-one');
  Store.upsertCompany(Object.assign({}, co, { name: 'Capital One Financial' }), co.id);
  assertEqual(Store.findCase('aml-analyst').company, 'Capital One Financial');
  assertEqual(Store.findCase('fraud-analyst').company, 'Capital One Financial');
  assertEqual(Store.findCase('aml-analyst').companyId, 'co-capital-one', 'identity should not move');
});

check('a renamed company still filters and searches under its new name', () => {
  const { Store } = makeStore(v1Doc());
  const co = Store.findCompany('co-pnc');
  Store.upsertCompany(Object.assign({}, co, { name: 'PNC Bank' }), co.id);
  assert(Store.companies().indexOf('PNC Bank') > -1, 'filter list missing the new name');
  assert(Store.companies().indexOf('PNC') === -1, 'filter list kept the old name');
});

check('two companies cannot share a name', () => {
  const { Store } = makeStore(v1Doc());
  let threw = false;
  try { Store.upsertCompany({ name: 'PNC' }); } catch (e) { threw = true; }
  assert(threw, 'duplicate name was accepted');
});

check('an alias resolves to the existing company instead of forking it', () => {
  const { Store } = makeStore(v1Doc());
  const co = Store.findCompany('co-pnc');
  Store.upsertCompany(Object.assign({}, co, { aliases: ['PNC Financial Services'] }), co.id);
  Store.upsertCase({ title: 'Teller', company: 'PNC Financial Services', overview: 'x' });
  const added = Store.getCases().filter((c) => c.title === 'Teller')[0];
  assertEqual(added.companyId, 'co-pnc');
  assertEqual(added.company, 'PNC', 'the label should come from the record');
  assertEqual(Store.getCompanies().length, 2, 'an alias forked a second company');
});

check('deleting a company keeps its case files and their employer name', () => {
  const { Store } = makeStore(v1Doc());
  Store.deleteCompany('co-capital-one');
  assertEqual(Store.getCases().length, 4, 'case files were deleted');
  assertEqual(Store.findCase('aml-analyst').companyId, null);
  assertEqual(Store.findCase('aml-analyst').company, 'Capital One', 'employer name was lost');
});

check('a deleted company does not come back on the next load', () => {
  const first = makeStore(v1Doc());
  first.Store.deleteCompany('co-capital-one');
  const { Store } = makeStore(first.raw());
  assertEqual(Store.findCompany('co-capital-one'), null, 'migration resurrected it');
  assertEqual(Store.getCompanies().map((c) => c.name), ['PNC']);
});

check('a new employer typed on a case file becomes a company record', () => {
  const { Store } = makeStore(v1Doc());
  Store.upsertCase({ title: 'KYC Analyst', company: 'Truist', industry: 'Banking', overview: 'x' });
  const co = Store.findCompanyByName('Truist');
  assert(co, 'no company created');
  assertEqual(co.industry, 'Banking');
  assertEqual(Store.casesForCompany(co.id).length, 1);
});

check('a dangling companyId is dropped rather than rendered', () => {
  const doc = v1Doc();
  doc.schema = 3;
  doc.companies = [];
  doc.cases[0].companyId = 'co-gone';
  const { Store } = makeStore(doc);
  assertEqual(Store.findCase('aml-analyst').companyId, null);
  assertEqual(Store.findCase('aml-analyst').company, 'Capital One');
});

check('company usage counts the case files at each employer', () => {
  const { Store } = makeStore(v1Doc());
  const usage = Store.companyUsage();
  assertEqual(usage['co-capital-one'], 2);
  assertEqual(usage['co-pnc'], 1);
});

/* ---------- phase C: custom fields, sections, tags ---------- */

check('a case file carries arbitrary custom fields', () => {
  const { Store } = makeStore(v1Doc());
  Store.upsertCase({
    title: 'AML Analyst', company: 'Capital One', overview: 'x',
    fields: [
      { label: 'CAMS preferred', type: 'boolean', value: 'yes', section: 'Regulatory' },
      { label: 'Monitoring platform', type: 'text', value: 'Actimize', section: 'Systems' },
      { label: 'Investigation caseload', type: 'number', value: '~40 / month', section: 'Systems' }
    ]
  }, 'aml-analyst');
  const c = Store.findCase('aml-analyst');
  assertEqual(c.fields.length, 3);
  assertEqual(c.fields[1].value, 'Actimize');
  assertEqual(c.fields[2].value, '~40 / month', 'a number field must accept a range');
});

check('nothing about custom fields is bank-shaped', () => {
  const { Store } = makeStore(v1Doc());
  Store.upsertCase({
    title: 'Backend Engineer', company: 'Stripe', overview: 'x',
    tags: ['python', 'remote'],
    fields: [
      { label: 'Programming language', type: 'select', value: 'Python', options: ['Python', 'Go'] },
      { label: 'Cloud stack', type: 'text', value: 'AWS' }
    ],
    sections: [{ title: 'Tech stack', body: 'Python, Postgres, AWS.' }]
  });
  const c = Store.getCases().filter((x) => x.title === 'Backend Engineer')[0];
  assertEqual(c.fields[0].options, ['Python', 'Go']);
  assertEqual(c.sections[0].title, 'Tech stack');
  assertEqual(c.tags, ['python', 'remote']);
});

check('a custom field label becomes a reusable definition', () => {
  const { Store } = makeStore(v1Doc());
  Store.upsertCase({
    title: 'AML Analyst', company: 'Capital One', overview: 'x',
    fields: [{ label: 'CAMS preferred', type: 'boolean', value: 'yes' }]
  }, 'aml-analyst');
  const def = Store.getFieldDefinitions('job').filter((d) => d.label === 'CAMS preferred')[0];
  assert(def, 'no definition registered');
  assertEqual(def.id, 'fd-job-cams-preferred', 'definition ids must be derived from the label');
  assertEqual(Store.findCase('aml-analyst').fields[0].defId, def.id);
});

check('the same field on two case files is one definition, counted twice', () => {
  const { Store } = makeStore(v1Doc());
  const field = [{ label: 'CAMS preferred', type: 'boolean', value: 'yes' }];
  Store.upsertCase({ title: 'AML Analyst', company: 'Capital One', overview: 'x', fields: field }, 'aml-analyst');
  Store.upsertCase({ title: 'Fraud Strategy Analyst', company: 'Capital One', overview: 'x', fields: field }, 'fraud-analyst');
  const defs = Store.getFieldDefinitions('job').filter((d) => d.label === 'CAMS preferred');
  assertEqual(defs.length, 1, 'the library grew a duplicate');
  assertEqual(Store.fieldDefinitionUsage()['fd-job-cams-preferred'], 2);
});

check('company fields and job fields do not collide in the library', () => {
  const { Store } = makeStore(v1Doc());
  Store.upsertCase({
    title: 'AML Analyst', company: 'Capital One', overview: 'x',
    fields: [{ label: 'Pay grade', type: 'text', value: 'G8' }]
  }, 'aml-analyst');
  const co = Store.findCompany('co-pnc');
  Store.upsertCompany(Object.assign({}, co, {
    fields: [{ label: 'Pay grade', type: 'text', value: 'internal band' }]
  }), co.id);
  assertEqual(Store.getFieldDefinitions('job').filter((d) => d.label === 'Pay grade').length, 1);
  assertEqual(Store.getFieldDefinitions('company').filter((d) => d.label === 'Pay grade').length, 1);
});

check('tags and option lists are trimmed and de-duplicated', () => {
  const { Store } = makeStore(v1Doc());
  Store.upsertCase({
    title: 'Tagged', company: 'PNC', overview: 'x',
    tags: [' remote ', 'Remote', 'remote', '', 'aml']
  });
  const c = Store.getCases().filter((x) => x.title === 'Tagged')[0];
  assertEqual(c.tags, ['remote', 'aml']);
});

check('an unlabelled field or section is dropped rather than stored empty', () => {
  const { Store } = makeStore(v1Doc());
  Store.upsertCase({
    title: 'Sparse', company: 'PNC', overview: 'x',
    fields: [{ label: '   ', value: 'orphan' }, { label: 'Kept', value: '1' }],
    sections: [{ title: '', body: 'orphan' }]
  });
  const c = Store.getCases().filter((x) => x.title === 'Sparse')[0];
  assertEqual(c.fields.map((f) => f.label), ['Kept']);
  assertEqual(c.sections, []);
});

check('provenance defaults to the user and never fakes a source', () => {
  const { Store } = makeStore(v1Doc());
  Store.upsertCase({
    title: 'Sourced', company: 'PNC', overview: 'x',
    fields: [
      { label: 'Typed by hand', value: '1' },
      { label: 'Guessed', value: '2', provenance: { origin: 'ai-inference', sourceId: 'src-made-up', confidence: 'medium' } }
    ]
  });
  const c = Store.getCases().filter((x) => x.title === 'Sourced')[0];
  assertEqual(c.fields[0].provenance.origin, 'user');
  assertEqual(c.fields[1].provenance.origin, 'ai-inference');
  assertEqual(c.fields[1].provenance.confidence, 'medium');
  assertEqual(c.fields[1].provenance.sourceId, '', 'an inference must not carry a source');
});

check('custom fields, sections and tags survive a reload', () => {
  const first = makeStore(v1Doc());
  first.Store.upsertCase({
    title: 'AML Analyst', company: 'Capital One', overview: 'x',
    tags: ['aml'],
    fields: [{ label: 'CAMS preferred', type: 'boolean', value: 'yes', section: 'Regulatory' }],
    sections: [{ title: 'Investigation duties', body: 'SAR narratives.' }]
  }, 'aml-analyst');
  const { Store } = makeStore(first.raw());
  const c = Store.findCase('aml-analyst');
  assertEqual(c.tags, ['aml']);
  assertEqual(c.fields[0].section, 'Regulatory');
  assertEqual(c.sections[0].body, 'SAR narratives.');
});

/* ---------- v1 regression pass ---------- */

check('fit citations still point at resume lines', () => {
  const { Store } = makeStore(v1Doc());
  assertEqual(Store.resumeUsage(), { 'r-bsa': 1, 'r-nmls': 1 });
});

check('removing a resume line still prunes the citations that referenced it', () => {
  const { Store } = makeStore(v1Doc());
  const resume = Store.getResume();
  Store.saveResume({
    name: resume.name, headline: resume.headline,
    items: resume.items.filter((it) => it.id !== 'r-bsa')
  });
  assertEqual(Store.findCase('aml-analyst').fit[0].refs, [], 'a dangling citation survived');
  assertEqual(Store.findCase('mlo').fit[0].refs, ['r-nmls'], 'an unrelated citation was pruned');
});

check('deleting a case still unlinks it from every arc stage', () => {
  const { Store } = makeStore(v1Doc());
  Store.deleteCase('aml-analyst');
  assertEqual(Store.findArc('arc-fincrime').stages[1].linkedCase, null);
});

check('application stage and dates still round-trip', () => {
  const { Store } = makeStore(v1Doc());
  Store.setCaseStage('aml-analyst', 'applied', 'applied', '2026-02-01');
  const c = Store.findCase('aml-analyst');
  assertEqual(c.stage, 'applied');
  assertEqual(c.dates.applied, '2026-02-01');
});

check('the board filter list still reflects only employers with case files', () => {
  const { Store } = makeStore(v1Doc());
  Store.upsertCompany({ name: 'Chime', industry: 'Fintech' });
  assertEqual(Store.companies(), ['Capital One', 'PNC'], 'an empty employer leaked into the filter');
  assert(Store.companyNames().indexOf('Chime') > -1, 'the picker list should offer it');
});

check('export then replace-import round-trips the whole document', () => {
  const first = makeStore(v1Doc());
  first.Store.upsertCase({
    title: 'AML Analyst', company: 'Capital One', overview: 'x',
    fields: [{ label: 'CAMS preferred', type: 'boolean', value: 'yes' }]
  }, 'aml-analyst');
  const exported = first.Store.exportDoc();

  const second = makeStore(null);
  second.Store.importDoc(exported, 'replace');
  assertEqual(second.Store.getCompanies().map((c) => c.name).sort(), ['Capital One', 'PNC']);
  assertEqual(second.Store.findCase('aml-analyst').fields[0].value, 'yes');
  assertEqual(second.Store.findCase('aml-analyst').companyId, 'co-capital-one');
});

check('merge-import does not fork a company that is already on the board', () => {
  const donor = makeStore(v1Doc());
  donor.Store.upsertCase({ title: 'Teller', company: 'Capital One', overview: 'x' });
  const exported = donor.Store.exportDoc();

  const target = makeStore(v1Doc());
  target.Store.importDoc(exported, 'merge');
  assertEqual(target.Store.getCompanies().map((c) => c.name).sort(), ['Capital One', 'PNC']);
  const teller = target.Store.getCases().filter((c) => c.title === 'Teller')[0];
  assertEqual(teller.companyId, 'co-capital-one', 'the merged case file did not link');
});

check('restoring templates links the restored case files too', () => {
  const { Store } = makeStore(v1Doc());
  const added = Store.restoreTemplates();
  assert(added > 0, 'nothing was restored');
  const unlinked = Store.getCases().filter((c) => c.company && !c.companyId);
  assertEqual(unlinked.map((c) => c.id), [], 'restored case files left unlinked');
});

check('reset returns to the seeded board with its companies intact', () => {
  const { Store } = makeStore(v1Doc());
  Store.resetAll();
  assert(Store.getCases().length > 0, 'no seeded cases');
  const unlinked = Store.getCases().filter((c) => c.company && !c.companyId);
  assertEqual(unlinked.map((c) => c.id), [], 'seeded cases left unlinked');
});

check('the document written to storage declares the current schema', () => {
  const { Store, raw } = makeStore(v1Doc());
  assertEqual(raw().schema, Store.SCHEMA);
  assertEqual(Store.SCHEMA, 3);
});

check('the synced document stays well under the worker body limit', () => {
  const { Store } = makeStore(null);
  const bytes = JSON.stringify(Store.exportDoc()).length;
  assert(bytes < 1000000, 'the seeded document alone is ' + bytes + ' bytes');
});

/* ---------- report ---------- */

if (failures.length) {
  console.error(failures.length + ' failed, ' + passed + ' passed\n');
  failures.forEach((f) => console.error('  FAIL  ' + f + '\n'));
  process.exit(1);
}
console.log(passed + ' checks passed');
