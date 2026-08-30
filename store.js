/* Career case files — data layer.
 *
 * Owns the document shape, migration from the v0 localStorage keys, local
 * persistence, and the sync client that talks to the Cloudflare Worker.
 * Knows nothing about the DOM. app.js does all rendering.
 *
 * The document is deliberately one object rather than a spread of keys, so
 * that syncing it is a single read and a single write, and so that a second
 * person's data would be a second document rather than a schema change.
 */

var Store = (function () {
  'use strict';

  var SCHEMA = 3;
  var DOC_KEY = 'career-case-files:doc';
  var SYNC_KEY = 'career-case-files:sync';
  var LEGACY_CASES_KEY = 'career-case-files';
  var LEGACY_ARCS_KEY = 'career-custom-arcs';

  var TONES = ['ready', 'target', 'blocked'];
  var TONE_LABEL = { ready: 'Ready now', target: 'Target', blocked: 'Blocked' };

  var STAGES = ['researching', 'applied', 'interviewing', 'offer', 'closed'];
  var STAGE_LABEL = {
    researching: 'Researching',
    applied: 'Applied',
    interviewing: 'Interviewing',
    offer: 'Offer',
    closed: 'Closed'
  };

  var INDUSTRIES = [
    'Banking',
    'Wealth Management',
    'Risk & Compliance',
    'Insurance',
    'Fintech',
    'Communications',
    'Technology & Product',
    'Other'
  ];

  var RESUME_KINDS = ['experience', 'skill', 'certification', 'education'];
  var RESUME_KIND_LABEL = {
    experience: 'Experience',
    skill: 'Skills',
    certification: 'Licenses & certifications',
    education: 'Education'
  };
  var CERT_STATUSES = ['held', 'in-progress', 'planned', 'none'];
  var CERT_STATUS_LABEL = {
    held: 'Held',
    'in-progress': 'In progress',
    planned: 'Planned',
    none: 'Not held'
  };

  var COMPANY_TYPES = [
    'Bank',
    'Credit union',
    'Wealth & asset management',
    'Insurance',
    'Fintech',
    'Payments',
    'Brokerage',
    'Consulting',
    'Government / public sector',
    'Non-profit',
    'Technology',
    'Media & communications',
    'Other'
  ];

  /* Custom fields are the mechanism that keeps a job case file from being
     bank-shaped. An AML file wants a monitoring platform and a caseload; an MLO
     file wants an NMLS flag and a production goal; a developer file wants a
     stack. `type` only picks the input control and the display — the value is
     always stored as a string, so a "number" field holding "~$85k–$95k" is a
     feature rather than a validation failure. */
  var FIELD_TYPES = ['text', 'longtext', 'number', 'date', 'url', 'select', 'boolean'];
  var FIELD_TYPE_LABEL = {
    text: 'Short text',
    longtext: 'Paragraph',
    number: 'Number',
    date: 'Date',
    url: 'Link',
    select: 'Choice',
    boolean: 'Yes / no'
  };
  var FIELD_SCOPES = ['job', 'company'];

  /* Where a stored value came from. docs/AI_DISCOVERY_ARCHITECTURE.md §14: what
     the AI writes is never displayed as though the user wrote it. `user` renders
     as no badge at all — your own writing needs no label. */
  var ORIGINS = ['user', 'posting', 'resume', 'external', 'ai-inference', 'ai-recommendation'];
  var ORIGIN_LABEL = {
    user: '',
    posting: 'From posting',
    resume: 'From resume',
    external: 'Sourced',
    'ai-inference': 'AI inference',
    'ai-recommendation': 'AI suggestion'
  };
  var CONFIDENCE = ['', 'high', 'medium', 'low'];
  var SOURCE_TYPES = ['posting', 'employer-site', 'filing', 'news', 'aggregator', 'user'];

  var doc = null;
  var listeners = [];
  var pushTimer = null;

  var sync = {
    url: '',
    key: '',
    status: 'off',      // off | idle | syncing | error | conflict
    message: '',
    lastSyncedAt: null,
    dirty: false,
    serverDoc: null     // populated only while status === 'conflict'
  };

  /* ---------- small helpers ---------- */

  function clone(v) { return JSON.parse(JSON.stringify(v)); }

  function nowIso() { return new Date().toISOString(); }

  function str(v) { return typeof v === 'string' ? v : (v == null ? '' : String(v)); }

  function oneOf(v, allowed, fallback) {
    return allowed.indexOf(v) > -1 ? v : fallback;
  }

  function slug(s) {
    return str(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
  }

  /* Trim, drop blanks, drop case-insensitive duplicates, keep order. Used for
     every free-form list: tags, aliases, locations, select options. */
  function strList(v) {
    if (!Array.isArray(v)) return [];
    var seen = {};
    var out = [];
    v.forEach(function (item) {
      var s = str(item).trim();
      if (!s) return;
      var k = s.toLowerCase();
      if (seen[k]) return;
      seen[k] = true;
      out.push(s);
    });
    return out;
  }

  function dedupeById(list) {
    var seen = {};
    return list.filter(function (item) {
      if (!item || seen[item.id]) return false;
      seen[item.id] = true;
      return true;
    });
  }

  function newId(prefix, label) {
    var base = slug(label);
    return (base ? base : prefix) + '-' + Date.now().toString(36) + '-' +
      Math.floor(Math.random() * 1e6).toString(36);
  }

  function randomKey() {
    var bytes = new Uint8Array(24);
    (window.crypto || window.msCrypto).getRandomValues(bytes);
    var out = '';
    for (var i = 0; i < bytes.length; i++) {
      out += ('0' + bytes[i].toString(16)).slice(-2);
    }
    return out;
  }

  /* ---------- normalization ----------
     Everything read from storage, imported from a file, or pulled from the
     server goes through here. Nothing downstream has to defend against a
     missing field or a v0 shape. */

  function normalizeFit(list) {
    if (!Array.isArray(list)) return [];
    return list.map(function (item) {
      if (typeof item === 'string') return { text: item, refs: [] };
      if (!item || typeof item !== 'object') return null;
      return {
        text: str(item.text),
        refs: Array.isArray(item.refs) ? item.refs.map(str).filter(Boolean) : []
      };
    }).filter(function (f) { return f && f.text; });
  }

  function normalizeProvenance(p) {
    p = (p && typeof p === 'object') ? p : {};
    var origin = oneOf(str(p.origin), ORIGINS, 'user');
    return {
      origin: origin,
      confidence: oneOf(str(p.confidence), CONFIDENCE, ''),
      // An "external" claim without a source is not a claim. Anything the model
      // inferred never carries one, so it can never be rendered as sourced fact.
      sourceId: origin === 'external' ? str(p.sourceId) : '',
      model: str(p.model),
      generatedAt: str(p.generatedAt),
      note: str(p.note)
    };
  }

  function normalizeCustomField(f) {
    if (!f || typeof f !== 'object') return null;
    var label = str(f.label).trim();
    if (!label) return null;
    return {
      id: str(f.id) || newId('fld', label),
      defId: str(f.defId) || '',
      label: label,
      type: oneOf(str(f.type), FIELD_TYPES, 'text'),
      value: str(f.value),
      section: str(f.section).trim(),
      options: strList(f.options),
      provenance: normalizeProvenance(f.provenance)
    };
  }

  function normalizeCustomSection(s) {
    if (!s || typeof s !== 'object') return null;
    var title = str(s.title).trim();
    if (!title) return null;
    return {
      id: str(s.id) || newId('sec', title),
      title: title,
      body: str(s.body),
      provenance: normalizeProvenance(s.provenance)
    };
  }

  /* Definition ids are derived from the label, so the same field added by hand
     on eleven mortgage files collapses to one definition — which is what makes
     "which roles actually want CAMS?" a question the board can answer. */
  function fieldDefId(label, scope) {
    var s = slug(label);
    return s ? 'fd-' + scope + '-' + s : '';
  }

  function normalizeFieldDef(d) {
    if (!d || typeof d !== 'object') return null;
    var label = str(d.label).trim();
    if (!label) return null;
    var scope = oneOf(str(d.scope), FIELD_SCOPES, 'job');
    return {
      id: str(d.id) || fieldDefId(label, scope),
      label: label,
      type: oneOf(str(d.type), FIELD_TYPES, 'text'),
      section: str(d.section).trim(),
      options: strList(d.options),
      scope: scope,
      createdAt: str(d.createdAt)
    };
  }

  function normalizeSource(s) {
    if (!s || typeof s !== 'object') return null;
    var url = str(s.url).trim();
    var title = str(s.title).trim();
    if (!url && !title) return null;
    return {
      id: str(s.id) || newId('src', title || 'source'),
      url: url,
      title: title,
      publisher: str(s.publisher).trim(),
      retrievedAt: str(s.retrievedAt),
      publishedAt: str(s.publishedAt),
      sourceType: oneOf(str(s.sourceType), SOURCE_TYPES, 'user')
    };
  }

  function companyIdFor(name) {
    var s = slug(name);
    return s ? 'co-' + s : '';
  }

  function normalizeCompany(c) {
    if (!c || typeof c !== 'object') return null;
    var name = str(c.name).trim();
    if (!name) return null;
    var research = (c.aiResearch && typeof c.aiResearch === 'object') ? c.aiResearch : {};
    var match = (c.aiMatch && typeof c.aiMatch === 'object') ? c.aiMatch : {};
    var tmpl = (c.jobTemplate && typeof c.jobTemplate === 'object') ? c.jobTemplate : {};
    return {
      id: str(c.id) || companyIdFor(name),
      name: name,
      aliases: strList(c.aliases),
      industry: str(c.industry).trim(),
      subIndustry: str(c.subIndustry).trim(),
      website: str(c.website).trim(),
      careersUrl: str(c.careersUrl).trim(),
      headquarters: str(c.headquarters).trim(),
      locations: strList(c.locations),
      description: str(c.description).trim(),
      size: str(c.size).trim(),
      companyType: str(c.companyType).trim(),
      notes: str(c.notes),
      cultureNotes: str(c.cultureNotes),
      benefitsNotes: str(c.benefitsNotes),
      compensationNotes: str(c.compensationNotes),
      hiringNotes: str(c.hiringNotes),
      tags: strList(c.tags),
      fields: Array.isArray(c.fields) ? c.fields.map(normalizeCustomField).filter(Boolean) : [],
      // Employer-specific job fields — a PNC file wants a pay grade and a line of
      // business, a Capital One file wants a requisition id and a job family.
      jobTemplate: { fieldDefs: strList(tmpl.fieldDefs) },
      favorite: c.favorite === true,
      watch: c.watch === true,
      // Shaped now, filled in phase D. Holding the shape means an AI result can
      // land without another schema bump and another migration.
      aiResearch: {
        summary: str(research.summary),
        themes: strList(research.themes),
        sources: strList(research.sources),
        generatedAt: str(research.generatedAt),
        model: str(research.model),
        inputHash: str(research.inputHash)
      },
      aiMatch: {
        bestRoles: strList(match.bestRoles),
        arcFit: strList(match.arcFit),
        reasons: strList(match.reasons),
        generatedAt: str(match.generatedAt),
        model: str(match.model),
        inputHash: str(match.inputHash)
      },
      createdAt: str(c.createdAt),
      updatedAt: str(c.updatedAt)
    };
  }

  function normalizeCase(c) {
    if (!c || typeof c !== 'object') return null;
    var title = str(c.title).trim();
    if (!title) return null;
    var tone = oneOf(c.tone, TONES, 'target');
    var dates = (c.dates && typeof c.dates === 'object') ? c.dates : {};
    return {
      id: str(c.id) || newId('case', title),
      title: title,
      // `companyId` is the identity; `company` is the label, kept equal to the
      // linked company's name so every v1 read path — search, filters, export,
      // print — keeps working untouched, and an unlinked file still shows its
      // employer. See docs/AI_DISCOVERY_ARCHITECTURE.md §7.
      companyId: str(c.companyId) || null,
      company: str(c.company).trim(),
      industry: str(c.industry).trim(),
      location: str(c.location).trim(),
      sourceUrl: str(c.sourceUrl || c.source_url).trim(),
      subtitle: str(c.subtitle).trim(),
      tone: tone,
      stamp: str(c.stamp).trim() || TONE_LABEL[tone],
      stage: oneOf(str(c.stage || c.application_stage), STAGES, 'researching'),
      licenses: str(c.licenses).trim(),
      overview: str(c.overview).trim(),
      fit: normalizeFit(c.fit),
      gaps: Array.isArray(c.gaps) ? c.gaps.map(str).map(function (g) { return g.trim(); }).filter(Boolean) : [],
      verdict: str(c.verdict).trim(),
      notes: str(c.notes),
      tags: strList(c.tags),
      fields: Array.isArray(c.fields) ? c.fields.map(normalizeCustomField).filter(Boolean) : [],
      sections: Array.isArray(c.sections) ? c.sections.map(normalizeCustomSection).filter(Boolean) : [],
      dates: {
        researched: str(dates.researched),
        applied: str(dates.applied),
        lastContact: str(dates.lastContact || dates.last_contact)
      }
    };
  }

  function normalizeStage(s) {
    if (!s || typeof s !== 'object') return null;
    var title = str(s.title).trim();
    if (!title) return null;
    return {
      timeframe: str(s.timeframe).trim(),
      title: title,
      company: str(s.company).trim(),
      comp: str(s.comp).trim(),
      desc: str(s.desc).trim(),
      linkedCase: str(s.linkedCase) || null
    };
  }

  function normalizeArc(a) {
    if (!a || typeof a !== 'object') return null;
    var name = str(a.name || a.title).trim();
    if (!name) return null;
    var stages = Array.isArray(a.stages) ? a.stages.map(normalizeStage).filter(Boolean) : [];
    if (!stages.length) return null;
    return {
      id: str(a.id) || newId('arc', name),
      name: name,
      theme: str(a.theme).trim(),
      template: a.template === true,
      stages: stages
    };
  }

  function normalizeResumeItem(it) {
    if (!it || typeof it !== 'object') return null;
    var label = str(it.label).trim();
    if (!label) return null;
    var kind = oneOf(it.kind, RESUME_KINDS, 'skill');
    return {
      id: str(it.id) || newId('r', label),
      kind: kind,
      label: label,
      detail: str(it.detail).trim(),
      status: kind === 'certification' ? oneOf(it.status, CERT_STATUSES, 'held') : ''
    };
  }

  function normalizeResume(r) {
    r = (r && typeof r === 'object') ? r : {};
    return {
      name: str(r.name).trim(),
      headline: str(r.headline).trim(),
      items: Array.isArray(r.items) ? r.items.map(normalizeResumeItem).filter(Boolean) : []
    };
  }

  /* ---------- company linking ----------
     Deterministic and idempotent, both on purpose. Ids come from the name, not
     from a clock or a random source, so two devices that migrate the same
     document independently produce the same result — which matters, because
     both of them will push it. See docs/AI_DISCOVERY_ARCHITECTURE.md §17. */

  function companyInList(list, id) {
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === id) return list[i];
    }
    return null;
  }

  function companyByNameIn(list, name) {
    var want = slug(name);
    if (!want) return null;
    for (var i = 0; i < list.length; i++) {
      if (slug(list[i].name) === want) return list[i];
      for (var j = 0; j < list[i].aliases.length; j++) {
        if (slug(list[i].aliases[j]) === want) return list[i];
      }
    }
    return null;
  }

  /* Give one case file a company record, creating it if this is the first case
     file at that employer. Nothing on the case is removed — the employer name
     and the industry stay exactly where v1 put them. */
  function linkCaseCompany(d, c) {
    if (c.companyId) return;
    var name = str(c.company).trim();
    if (!name) return;
    var existing = companyByNameIn(d.companies, name);
    if (!existing) {
      var id = companyIdFor(name);
      // A slug collision against a renamed company would silently merge two
      // employers into one. Take a fresh id rather than do that.
      if (!id || companyInList(d.companies, id)) id = newId('co', name);
      existing = normalizeCompany({ id: id, name: name, industry: c.industry });
      d.companies.push(existing);
    } else if (!existing.industry && c.industry) {
      existing.industry = str(c.industry).trim();
    }
    c.companyId = existing.id;
  }

  /* The denormalization contract, enforced on every read of the document:
     a linked case shows its company's current name, and a companyId pointing at
     a company that is gone is dropped while the name string stays. */
  function reconcileCompanies(d) {
    d.cases.forEach(function (c) {
      if (!c.companyId) return;
      var co = companyInList(d.companies, c.companyId);
      if (co) c.company = co.name;
      else c.companyId = null;
    });
  }

  /* Every custom field label becomes a reusable definition, so the library
     builds itself out of ordinary use rather than needing to be curated. */
  function registerFieldDefs(d, fields, scope) {
    fields.forEach(function (f) {
      var id = f.defId || fieldDefId(f.label, scope);
      if (!id) return;
      f.defId = id;
      var found = null;
      for (var i = 0; i < d.fieldDefinitions.length; i++) {
        if (d.fieldDefinitions[i].id === id) { found = d.fieldDefinitions[i]; break; }
      }
      if (!found) {
        d.fieldDefinitions.push(normalizeFieldDef({
          id: id, label: f.label, type: f.type, section: f.section,
          options: f.options, scope: scope
        }));
      } else if (f.options.length && !found.options.length) {
        found.options = f.options.slice();
      }
    });
  }

  function harvestFieldDefs(d) {
    d.cases.forEach(function (c) { registerFieldDefs(d, c.fields, 'job'); });
    d.companies.forEach(function (co) { registerFieldDefs(d, co.fields, 'company'); });
  }

  function normalizeDoc(d) {
    d = (d && typeof d === 'object') ? d : {};
    var profile = (d.profile && typeof d.profile === 'object') ? d.profile : {};
    var incomingSchema = typeof d.schema === 'number' ? d.schema : 1;
    var out = {
      schema: SCHEMA,
      rev: typeof d.rev === 'number' && d.rev >= 0 ? d.rev : 0,
      updatedAt: str(d.updatedAt) || null,
      profile: {
        title: str(profile.title).trim() || 'Career case files',
        goal: str(profile.goal).trim() || 'Target: $200k+ within 10 years'
      },
      resume: normalizeResume(d.resume),
      companies: Array.isArray(d.companies)
        ? dedupeById(d.companies.map(normalizeCompany).filter(Boolean)) : [],
      cases: Array.isArray(d.cases) ? d.cases.map(normalizeCase).filter(Boolean) : [],
      arcs: Array.isArray(d.arcs) ? d.arcs.map(normalizeArc).filter(Boolean) : [],
      fieldDefinitions: Array.isArray(d.fieldDefinitions)
        ? dedupeById(d.fieldDefinitions.map(normalizeFieldDef).filter(Boolean)) : [],
      sources: Array.isArray(d.sources)
        ? dedupeById(d.sources.map(normalizeSource).filter(Boolean)) : []
    };

    // Only documents written before companies existed get migrated. Running it
    // on every load would resurrect a company the user has since deleted.
    if (incomingSchema < 3) {
      out.cases.forEach(function (c) { linkCaseCompany(out, c); });
    }
    reconcileCompanies(out);
    harvestFieldDefs(out);
    return out;
  }

  function seededDoc() {
    return normalizeDoc({
      cases: clone(typeof SEED_CASES !== 'undefined' ? SEED_CASES : []),
      arcs: clone(typeof SEED_ARCS !== 'undefined' ? SEED_ARCS : []),
      resume: clone(typeof SEED_RESUME !== 'undefined' ? SEED_RESUME : {})
    });
  }

  /* ---------- local persistence ---------- */

  function readLocal(key) {
    try {
      var raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      console.error('Could not read ' + key, e);
      return null;
    }
  }

  function writeLocal(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (e) {
      console.error('Could not write ' + key, e);
      return false;
    }
  }

  /* Fold the two v0 keys into a v1 document. The old keys are left in place
     on purpose — if something here is wrong, the original data is still there. */
  function migrateLegacy() {
    var legacyCases = readLocal(LEGACY_CASES_KEY);
    var legacyArcs = readLocal(LEGACY_ARCS_KEY);
    if (!Array.isArray(legacyCases) && !Array.isArray(legacyArcs)) return null;

    var d = seededDoc();
    if (Array.isArray(legacyCases) && legacyCases.length) {
      // The v0 board is authoritative for anything it holds; seeds only fill gaps.
      var byId = {};
      d.cases.forEach(function (c) { byId[c.id] = c; });
      var merged = legacyCases.map(function (c) {
        var norm = normalizeCase(c);
        if (!norm) return null;
        var seed = byId[norm.id];
        if (seed) {
          // Carry the v1-only fields across for untouched seed roles.
          if (!norm.company) norm.company = seed.company;
          if (!norm.industry) norm.industry = seed.industry;
          if (!norm.location) norm.location = seed.location;
        }
        return norm;
      }).filter(Boolean);
      d.cases = merged;
    }
    if (Array.isArray(legacyArcs) && legacyArcs.length) {
      legacyArcs.map(normalizeArc).filter(Boolean).forEach(function (a) {
        a.template = false;
        d.arcs.push(a);
      });
    }
    return d;
  }

  function load() {
    var stored = readLocal(DOC_KEY);
    if (stored) {
      var storedSchema = typeof stored.schema === 'number' ? stored.schema : 1;
      doc = normalizeDoc(stored);
      // Write the migration down straight away, so it is not re-derived on every
      // load and so nothing can push a document still claiming the old schema.
      // `updatedAt` is left alone on purpose — a migration is not an edit, and
      // touching it would make every device look like it had just changed
      // something the moment it opened the app.
      if (storedSchema < SCHEMA) writeLocal(DOC_KEY, doc);
    } else {
      var migrated = migrateLegacy();
      doc = migrated || seededDoc();
      doc.updatedAt = nowIso();
      writeLocal(DOC_KEY, doc);
    }
    loadSyncConfig();
    return doc;
  }

  function persist(options) {
    options = options || {};
    doc.updatedAt = nowIso();
    writeLocal(DOC_KEY, doc);
    if (options.remote !== false) {
      sync.dirty = true;
      schedulePush();
    }
    emit();
  }

  function emit() {
    listeners.forEach(function (fn) {
      try { fn(); } catch (e) { console.error('listener failed', e); }
    });
  }

  function onChange(fn) { listeners.push(fn); }

  /* ---------- sync client ---------- */

  function loadSyncConfig() {
    var cfg = readLocal(SYNC_KEY);
    if (cfg && cfg.url && cfg.key) {
      sync.url = str(cfg.url);
      sync.key = str(cfg.key);
      sync.status = 'idle';
      sync.lastSyncedAt = str(cfg.lastSyncedAt) || null;
    } else {
      sync.url = '';
      sync.key = '';
      sync.status = 'off';
    }
  }

  function saveSyncConfig() {
    if (!sync.url || !sync.key) {
      try { localStorage.removeItem(SYNC_KEY); } catch (e) { /* ignore */ }
      return;
    }
    writeLocal(SYNC_KEY, { url: sync.url, key: sync.key, lastSyncedAt: sync.lastSyncedAt });
  }

  function configureSync(url, key) {
    url = str(url).trim().replace(/\/+$/, '');
    key = str(key).trim();
    if (!url || !key) throw new Error('Both an endpoint and a key are required.');
    if (!/^https?:\/\//i.test(url)) throw new Error('The endpoint must start with https://');
    if (key.length < 32) throw new Error('The key must be at least 32 characters.');
    sync.url = url;
    sync.key = key;
    sync.status = 'idle';
    sync.message = '';
    saveSyncConfig();
    emit();
  }

  function disconnectSync() {
    sync.url = '';
    sync.key = '';
    sync.status = 'off';
    sync.message = '';
    sync.serverDoc = null;
    sync.lastSyncedAt = null;
    saveSyncConfig();
    emit();
  }

  function syncEnabled() { return !!(sync.url && sync.key); }

  function endpoint() { return sync.url + '/doc'; }

  function authHeaders(extra) {
    var h = { 'Authorization': 'Bearer ' + sync.key };
    if (extra) Object.keys(extra).forEach(function (k) { h[k] = extra[k]; });
    return h;
  }

  function setStatus(status, message) {
    sync.status = status;
    sync.message = message || '';
    emit();
  }

  function schedulePush() {
    if (!syncEnabled()) return;
    if (pushTimer) clearTimeout(pushTimer);
    pushTimer = setTimeout(function () {
      pushTimer = null;
      push().catch(function () { /* status already reflects the failure */ });
    }, 1200);
  }

  /* Look at what the key addresses without changing anything.
     Connecting a device has to be explicit: an empty response means either
     "first device" or "you mistyped the key", and only the person typing it
     can tell those apart. Guessing would silently create a second silo that
     reports itself as synced. */
  function probe() {
    if (!syncEnabled()) return Promise.resolve({ state: 'off' });
    setStatus('syncing', 'Checking…');
    return fetch(endpoint(), { method: 'GET', headers: authHeaders() })
      .then(function (res) {
        if (res.status === 404) {
          setStatus('idle', '');
          return { state: 'empty' };
        }
        if (res.status === 401) {
          setStatus('error', 'The sync key was rejected.');
          return { state: 'unauthorized' };
        }
        if (!res.ok) {
          setStatus('error', 'Check failed (' + res.status + ').');
          return { state: 'error' };
        }
        return res.json().then(function (body) {
          var serverDoc = normalizeDoc(body.doc);
          serverDoc.rev = typeof body.rev === 'number' ? body.rev : 0;
          setStatus('idle', '');
          return { state: 'found', doc: serverDoc, rev: serverDoc.rev };
        });
      })
      .catch(function (e) {
        setStatus('error', 'Could not reach the sync endpoint.');
        console.error('probe failed', e);
        return { state: 'unreachable' };
      });
  }

  /* Replace this device's document with one already on the server. */
  function adoptServer(serverDoc) {
    doc = normalizeDoc(serverDoc);
    doc.rev = typeof serverDoc.rev === 'number' ? serverDoc.rev : 0;
    sync.dirty = false;
    sync.serverDoc = null;
    sync.lastSyncedAt = nowIso();
    writeLocal(DOC_KEY, doc);
    saveSyncConfig();
    setStatus('idle', '');
    emit();
  }

  /* Send the local document. `force` overwrites whatever the server holds. */
  function push(force) {
    if (!syncEnabled()) return Promise.resolve(false);
    if (sync.status === 'conflict' && !force) return Promise.resolve(false);
    setStatus('syncing', 'Pushing…');
    var payload = clone(doc);
    return fetch(endpoint(), {
      method: 'PUT',
      headers: authHeaders({ 'Content-Type': 'application/json', 'If-Match': force ? '*' : String(doc.rev) }),
      body: JSON.stringify(payload)
    }).then(function (res) {
      if (res.status === 409) {
        return res.json().then(function (body) {
          sync.serverDoc = normalizeDoc(body && body.doc);
          setStatus('conflict', 'This device and the synced copy have both changed.');
          return false;
        });
      }
      if (res.status === 401) {
        setStatus('error', 'The sync key was rejected.');
        return false;
      }
      if (!res.ok) {
        setStatus('error', 'Push failed (' + res.status + ').');
        return false;
      }
      return res.json().then(function (body) {
        doc.rev = body.rev;
        sync.dirty = false;
        sync.serverDoc = null;
        sync.lastSyncedAt = nowIso();
        writeLocal(DOC_KEY, doc);
        saveSyncConfig();
        setStatus('idle', '');
        return true;
      });
    }).catch(function (e) {
      setStatus('error', 'Could not reach the sync endpoint.');
      console.error('push failed', e);
      return false;
    });
  }

  /* Fetch the server document. `force` discards local changes in its favour. */
  function pull(force) {
    if (!syncEnabled()) return Promise.resolve(false);
    setStatus('syncing', 'Pulling…');
    return fetch(endpoint(), { method: 'GET', headers: authHeaders() })
      .then(function (res) {
        if (res.status === 404) {
          // Nothing stored yet under this key — this device seeds it.
          setStatus('idle', '');
          return push(true);
        }
        if (res.status === 401) {
          setStatus('error', 'The sync key was rejected.');
          return false;
        }
        if (!res.ok) {
          setStatus('error', 'Pull failed (' + res.status + ').');
          return false;
        }
        return res.json().then(function (body) {
          var serverRev = typeof body.rev === 'number' ? body.rev : 0;
          var serverDoc = normalizeDoc(body.doc);
          serverDoc.rev = serverRev;

          if (!force && sync.dirty && serverRev !== doc.rev) {
            sync.serverDoc = serverDoc;
            setStatus('conflict', 'This device and the synced copy have both changed.');
            return false;
          }
          if (force || serverRev > doc.rev) {
            doc = serverDoc;
            sync.dirty = false;
            sync.serverDoc = null;
            sync.lastSyncedAt = nowIso();
            writeLocal(DOC_KEY, doc);
            saveSyncConfig();
            setStatus('idle', '');
            emit();
            return true;
          }
          if (sync.dirty) return push();
          sync.lastSyncedAt = nowIso();
          saveSyncConfig();
          setStatus('idle', '');
          return true;
        });
      })
      .catch(function (e) {
        setStatus('error', 'Could not reach the sync endpoint.');
        console.error('pull failed', e);
        return false;
      });
  }

  function resolveConflict(choice) {
    if (choice === 'server') {
      sync.status = 'idle';
      return pull(true);
    }
    sync.status = 'idle';
    sync.serverDoc = null;
    return push(true);
  }

  /* ---------- mutations ---------- */

  function getDoc() { return doc; }
  function getCases() { return doc.cases; }
  function getArcs() { return doc.arcs; }
  function getResume() { return doc.resume; }
  function getProfile() { return doc.profile; }

  function findCase(id) {
    for (var i = 0; i < doc.cases.length; i++) {
      if (doc.cases[i].id === id) return doc.cases[i];
    }
    return null;
  }

  /* Resolve a case file's employer to a company record, creating one the first
     time an employer is typed in. The name string is then taken from the record,
     so the two can never drift. */
  function attachCompany(entry) {
    if (entry.companyId) {
      var linked = companyInList(doc.companies, entry.companyId);
      if (linked) {
        entry.company = linked.name;
        return entry;
      }
      entry.companyId = null;
    }
    if (!entry.company) return entry;
    linkCaseCompany(doc, entry);
    var co = companyInList(doc.companies, entry.companyId);
    if (co) entry.company = co.name;
    return entry;
  }

  function upsertCase(input, existingId) {
    var entry = normalizeCase(input);
    if (!entry) throw new Error('A case file needs a title.');
    attachCompany(entry);
    registerFieldDefs(doc, entry.fields, 'job');
    if (existingId) {
      entry.id = existingId;
      var i = doc.cases.findIndex(function (c) { return c.id === existingId; });
      if (i > -1) doc.cases[i] = entry; else doc.cases.push(entry);
    } else {
      entry.id = newId('case', entry.title);
      doc.cases.push(entry);
    }
    persist();
    return entry;
  }

  function deleteCase(id) {
    doc.cases = doc.cases.filter(function (c) { return c.id !== id; });
    // Unlink the deleted case from any arc stage that pointed at it.
    doc.arcs.forEach(function (a) {
      a.stages.forEach(function (s) { if (s.linkedCase === id) s.linkedCase = null; });
    });
    persist();
  }

  function setCaseStage(id, stage, dateField, dateValue) {
    var c = findCase(id);
    if (!c) return;
    c.stage = oneOf(stage, STAGES, c.stage);
    if (dateField) c.dates[dateField] = str(dateValue);
    persist();
  }

  function upsertArc(input, existingId) {
    var arc = normalizeArc(input);
    if (!arc) throw new Error('An arc needs a name and at least one stage.');
    arc.template = false;
    if (existingId) {
      arc.id = existingId;
      var i = doc.arcs.findIndex(function (a) { return a.id === existingId; });
      if (i > -1) {
        arc.template = doc.arcs[i].template;
        doc.arcs[i] = arc;
      } else {
        doc.arcs.push(arc);
      }
    } else {
      arc.id = newId('arc', arc.name);
      doc.arcs.push(arc);
    }
    persist();
    return arc;
  }

  function deleteArc(id) {
    doc.arcs = doc.arcs.filter(function (a) { return a.id !== id; });
    persist();
  }

  function findArc(id) {
    for (var i = 0; i < doc.arcs.length; i++) {
      if (doc.arcs[i].id === id) return doc.arcs[i];
    }
    return null;
  }

  /* ---------- companies ---------- */

  function getCompanies() { return doc.companies; }

  function findCompany(id) { return companyInList(doc.companies, id); }

  function findCompanyByName(name) { return companyByNameIn(doc.companies, name); }

  function upsertCompany(input, existingId) {
    var entry = normalizeCompany(input);
    if (!entry) throw new Error('A company needs a name.');
    var clash = findCompanyByName(entry.name);
    if (clash && clash.id !== existingId) {
      throw new Error('“' + entry.name + '” is already on the board.');
    }
    entry.updatedAt = nowIso();
    if (existingId) {
      var i = doc.companies.findIndex(function (c) { return c.id === existingId; });
      entry.id = existingId;
      if (i > -1) {
        entry.createdAt = doc.companies[i].createdAt || entry.createdAt;
        doc.companies[i] = entry;
      } else {
        doc.companies.push(entry);
      }
    } else {
      var id = companyIdFor(entry.name);
      if (!id || findCompany(id)) id = newId('co', entry.name);
      entry.id = id;
      entry.createdAt = entry.createdAt || nowIso();
      doc.companies.push(entry);
    }
    registerFieldDefs(doc, entry.fields, 'company');
    // A rename has to reach the case files, or the label and the identity drift.
    reconcileCompanies(doc);
    persist();
    return entry;
  }

  /* Deleting a company deletes the research, never the case files. Each one
     keeps the employer name it always had and simply stops being linked. */
  function deleteCompany(id) {
    doc.companies = doc.companies.filter(function (c) { return c.id !== id; });
    doc.cases.forEach(function (c) { if (c.companyId === id) c.companyId = null; });
    persist();
  }

  function casesForCompany(id) {
    return doc.cases.filter(function (c) { return c.companyId === id; });
  }

  function saveResume(input) {
    doc.resume = normalizeResume(input);
    // Drop citations pointing at resume lines that no longer exist.
    var live = {};
    doc.resume.items.forEach(function (it) { live[it.id] = true; });
    doc.cases.forEach(function (c) {
      c.fit.forEach(function (f) {
        f.refs = f.refs.filter(function (r) { return live[r]; });
      });
    });
    persist();
  }

  function saveProfile(input) {
    doc.profile.title = str(input.title).trim() || 'Career case files';
    doc.profile.goal = str(input.goal).trim();
    persist();
  }

  function restoreTemplates() {
    var have = {};
    doc.cases.forEach(function (c) { have[c.id] = true; });
    var added = 0;
    (typeof SEED_CASES !== 'undefined' ? SEED_CASES : []).forEach(function (c) {
      if (!have[c.id]) {
        var restored = attachCompany(normalizeCase(clone(c)));
        registerFieldDefs(doc, restored.fields, 'job');
        doc.cases.push(restored);
        added++;
      }
    });
    var haveArcs = {};
    doc.arcs.forEach(function (a) { haveArcs[a.id] = true; });
    (typeof SEED_ARCS !== 'undefined' ? SEED_ARCS : []).forEach(function (a) {
      if (!haveArcs[a.id]) {
        doc.arcs.push(normalizeArc(clone(a)));
        added++;
      }
    });
    persist();
    return added;
  }

  function resetAll() {
    var rev = doc.rev;
    doc = seededDoc();
    doc.rev = rev;
    persist();
  }

  /* ---------- import / export ---------- */

  function exportDoc() {
    var out = clone(doc);
    delete out.rev;
    out.exportedAt = nowIso();
    return out;
  }

  function importDoc(parsed, mode) {
    var incoming = normalizeDoc(parsed);
    if (mode === 'merge') {
      // Companies first, so an imported case file links to the imported record
      // rather than growing a second one under a slightly different name.
      var haveCos = {};
      doc.companies.forEach(function (co) { haveCos[co.id] = true; });
      incoming.companies.forEach(function (co) {
        if (!haveCos[co.id] && !findCompanyByName(co.name)) doc.companies.push(co);
      });
      var have = {};
      doc.cases.forEach(function (c) { have[c.id] = true; });
      incoming.cases.forEach(function (c) { if (!have[c.id]) doc.cases.push(attachCompany(c)); });
      var haveArcs = {};
      doc.arcs.forEach(function (a) { haveArcs[a.id] = true; });
      incoming.arcs.forEach(function (a) { if (!haveArcs[a.id]) doc.arcs.push(a); });
      var haveDefs = {};
      doc.fieldDefinitions.forEach(function (f) { haveDefs[f.id] = true; });
      incoming.fieldDefinitions.forEach(function (f) { if (!haveDefs[f.id]) doc.fieldDefinitions.push(f); });
      var haveSrc = {};
      doc.sources.forEach(function (s) { haveSrc[s.id] = true; });
      incoming.sources.forEach(function (s) { if (!haveSrc[s.id]) doc.sources.push(s); });
      if (!doc.resume.items.length) doc.resume = incoming.resume;
      reconcileCompanies(doc);
      harvestFieldDefs(doc);
    } else {
      var rev = doc.rev;
      doc = incoming;
      doc.rev = rev;
    }
    persist();
  }

  /* ---------- derived reads ---------- */

  function companies() {
    var seen = {};
    doc.cases.forEach(function (c) { if (c.company) seen[c.company] = true; });
    return Object.keys(seen).sort();
  }

  /* Every employer that has a record, whether or not a case file cites it yet.
     `companies()` above stays case-derived on purpose: it feeds the board filter,
     and an option that can never match anything is not a useful filter. */
  function companyNames() {
    var seen = {};
    doc.companies.forEach(function (co) { seen[co.name] = true; });
    doc.cases.forEach(function (c) { if (c.company) seen[c.company] = true; });
    return Object.keys(seen).sort();
  }

  function companyUsage() {
    var counts = {};
    doc.cases.forEach(function (c) {
      if (c.companyId) counts[c.companyId] = (counts[c.companyId] || 0) + 1;
    });
    return counts;
  }

  /* How many case files carry each custom field. The first real cross-case
     question the board can answer, and the shape phase L's ROI view reads. */
  function fieldDefinitionUsage() {
    var counts = {};
    function tally(fields) {
      fields.forEach(function (f) {
        if (f.defId) counts[f.defId] = (counts[f.defId] || 0) + 1;
      });
    }
    doc.cases.forEach(function (c) { tally(c.fields); });
    doc.companies.forEach(function (co) { tally(co.fields); });
    return counts;
  }

  function getFieldDefinitions(scope) {
    if (!scope) return doc.fieldDefinitions;
    return doc.fieldDefinitions.filter(function (f) { return f.scope === scope; });
  }

  function industriesInUse() {
    var seen = {};
    doc.cases.forEach(function (c) { if (c.industry) seen[c.industry] = true; });
    return Object.keys(seen).sort();
  }

  /* How many fit bullets cite a given resume line — shown on the resume panel
     so it is obvious which parts of the resume are actually carrying weight. */
  function resumeUsage() {
    var counts = {};
    doc.cases.forEach(function (c) {
      c.fit.forEach(function (f) {
        f.refs.forEach(function (r) { counts[r] = (counts[r] || 0) + 1; });
      });
    });
    return counts;
  }

  return {
    SCHEMA: SCHEMA,
    TONES: TONES,
    TONE_LABEL: TONE_LABEL,
    STAGES: STAGES,
    STAGE_LABEL: STAGE_LABEL,
    INDUSTRIES: INDUSTRIES,
    RESUME_KINDS: RESUME_KINDS,
    RESUME_KIND_LABEL: RESUME_KIND_LABEL,
    CERT_STATUSES: CERT_STATUSES,
    CERT_STATUS_LABEL: CERT_STATUS_LABEL,
    COMPANY_TYPES: COMPANY_TYPES,
    FIELD_TYPES: FIELD_TYPES,
    FIELD_TYPE_LABEL: FIELD_TYPE_LABEL,
    ORIGINS: ORIGINS,
    ORIGIN_LABEL: ORIGIN_LABEL,
    CONFIDENCE: CONFIDENCE,

    load: load,
    onChange: onChange,
    persist: persist,

    getDoc: getDoc,
    getCases: getCases,
    getArcs: getArcs,
    getResume: getResume,
    getProfile: getProfile,
    findCase: findCase,
    findArc: findArc,

    getCompanies: getCompanies,
    findCompany: findCompany,
    findCompanyByName: findCompanyByName,
    upsertCompany: upsertCompany,
    deleteCompany: deleteCompany,
    casesForCompany: casesForCompany,
    getFieldDefinitions: getFieldDefinitions,

    upsertCase: upsertCase,
    deleteCase: deleteCase,
    setCaseStage: setCaseStage,
    upsertArc: upsertArc,
    deleteArc: deleteArc,
    saveResume: saveResume,
    saveProfile: saveProfile,
    restoreTemplates: restoreTemplates,
    resetAll: resetAll,

    exportDoc: exportDoc,
    importDoc: importDoc,

    companies: companies,
    companyNames: companyNames,
    companyUsage: companyUsage,
    fieldDefinitionUsage: fieldDefinitionUsage,
    industriesInUse: industriesInUse,
    resumeUsage: resumeUsage,

    sync: sync,
    syncEnabled: syncEnabled,
    configureSync: configureSync,
    disconnectSync: disconnectSync,
    pull: pull,
    push: push,
    probe: probe,
    adoptServer: adoptServer,
    resolveConflict: resolveConflict,
    randomKey: randomKey
  };
})();
