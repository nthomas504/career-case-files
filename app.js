/* Career case files — UI.
 *
 * All rendering and event handling. Reads and writes through Store; never
 * touches localStorage or the sync endpoint directly.
 */

(function () {
  'use strict';

  /* ---------- state ---------- */

  var ui = {
    arcTab: 'templates',
    tone: 'all',
    stage: 'all',
    company: 'all',
    industry: 'all',
    q: '',
    panel: null,            // 'case' | 'company' | 'resume' | 'sync' | 'profile' | null
    editingCaseId: null,
    caseDraft: null,
    editingCompanyId: null,
    companyDraft: null,     // non-null means the employer panel shows the form
    editingArcId: null,
    arcDraft: { name: '', stages: [] }
  };

  var el = {};

  /* ---------- helpers ---------- */

  function escapeHtml(s) {
    var d = document.createElement('div');
    d.textContent = s == null ? '' : String(s);
    return d.innerHTML;
  }

  function attr(s) { return escapeHtml(s).replace(/"/g, '&quot;'); }

  function $(id) { return document.getElementById(id); }

  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }

  function fmtDate(iso) {
    if (!iso) return '';
    var parts = String(iso).split('-');
    if (parts.length !== 3) return iso;
    var d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
    if (isNaN(d.getTime())) return iso;
    return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  }

  function today() {
    var d = new Date();
    return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
  }

  function relativeTime(iso) {
    if (!iso) return 'never';
    var diff = Date.now() - new Date(iso).getTime();
    if (isNaN(diff)) return 'never';
    var mins = Math.round(diff / 60000);
    if (mins < 1) return 'just now';
    if (mins < 60) return mins + ' min ago';
    var hrs = Math.round(mins / 60);
    if (hrs < 24) return hrs + ' hr ago';
    return Math.round(hrs / 24) + ' d ago';
  }

  function selectHtml(id, options, selected, extra) {
    return '<select' + (id ? ' id="' + id + '"' : '') + (extra || '') + '>' + options.map(function (o) {
      var value = typeof o === 'string' ? o : o.value;
      var label = typeof o === 'string' ? o : o.label;
      return '<option value="' + attr(value) + '"' + (value === selected ? ' selected' : '') + '>' +
        escapeHtml(label) + '</option>';
    }).join('') + '</select>';
  }

  function resumeItemLabel(id) {
    var items = Store.getResume().items;
    for (var i = 0; i < items.length; i++) {
      if (items[i].id === id) return items[i].label;
    }
    return null;
  }

  /* A pasted link is untrusted text. Only http(s) ever reaches an href. */
  function safeUrl(v) {
    return /^https?:\/\//i.test(String(v || '').trim()) ? String(v).trim() : '';
  }

  function splitList(v) {
    return String(v || '').split(',').map(function (s) { return s.trim(); }).filter(Boolean);
  }

  /* ---------- custom fields and sections ----------
     Shared by the case form and the employer form, because a job that needs an
     investigation caseload and an employer that needs a pay grade want exactly
     the same editor. docs/AI_DISCOVERY_ARCHITECTURE.md §8. */

  function blankField() {
    return { id: '', defId: '', label: '', type: 'text', value: '', section: '', options: [], provenance: null };
  }

  function blankSection() {
    return { id: '', title: '', body: '', provenance: null };
  }

  /* Origin is rendered, never hidden — except for `user`, which is everything
     the person typed themselves and needs no badge at all. */
  function provBadgeHtml(p) {
    if (!p || !p.origin || p.origin === 'user') return '';
    var label = Store.ORIGIN_LABEL[p.origin];
    if (!label) return '';
    return '<span class="prov ' + attr(p.origin) + '">' + escapeHtml(label) +
      (p.confidence ? ' &middot; ' + escapeHtml(p.confidence) : '') + '</span>';
  }

  function fieldValueControlHtml(f, i, prefix) {
    if (f.type === 'longtext') {
      return '<textarea class="cf-value-in" rows="2" placeholder="Value">' + escapeHtml(f.value) + '</textarea>';
    }
    if (f.type === 'boolean') {
      var v = f.value.toLowerCase();
      return '<select class="cf-value-in">' +
        ['', 'Yes', 'No'].map(function (o) {
          var on = o.toLowerCase() === v;
          return '<option value="' + attr(o) + '"' + (on ? ' selected' : '') + '>' +
            escapeHtml(o || '— not set —') + '</option>';
        }).join('') + '</select>';
    }
    if (f.type === 'date') {
      return '<input type="date" class="cf-value-in" value="' + attr(f.value) + '">';
    }
    if (f.type === 'select' && f.options.length) {
      var listId = prefix + '-cfopt-' + i;
      return '<input type="text" class="cf-value-in" list="' + attr(listId) + '" value="' + attr(f.value) + '" placeholder="Value">' +
        '<datalist id="' + attr(listId) + '">' + f.options.map(function (o) {
          return '<option value="' + attr(o) + '"></option>';
        }).join('') + '</datalist>';
    }
    var placeholder = f.type === 'url' ? 'https://' : f.type === 'number' ? 'e.g. 40, or ~$85k–$95k' : 'Value';
    return '<input type="text" class="cf-value-in" value="' + attr(f.value) + '" placeholder="' + attr(placeholder) + '">';
  }

  function customFieldsEditorHtml(fields, prefix) {
    var rows = fields.length
      ? fields.map(function (f, i) {
          return '<div class="cf-row">' +
            '<div class="cf-head">' +
              '<input type="text" class="cf-label" list="field-label-list" value="' + attr(f.label) + '" placeholder="Field name — e.g. CAMS preferred">' +
              selectHtml('', Store.FIELD_TYPES.map(function (t) {
                return { value: t, label: Store.FIELD_TYPE_LABEL[t] };
              }), f.type, ' class="cf-type" data-change="cf-type" data-owner="' + attr(prefix) + '"') +
              '<input type="text" class="cf-section" value="' + attr(f.section) + '" placeholder="Group (optional)">' +
              '<button class="icon-btn" data-action="' + prefix + '-field-remove" data-index="' + i + '">Remove</button>' +
            '</div>' +
            '<div class="cf-value">' + fieldValueControlHtml(f, i, prefix) + provBadgeHtml(f.provenance) + '</div>' +
          '</div>';
        }).join('')
      : '<p class="hint">No custom fields yet. Add whatever this one actually needs — a monitoring platform, ' +
        'an NMLS flag, a production goal, a tech stack.</p>';
    return '<div class="cf-rows" id="' + attr(prefix) + '-fields">' + rows + '</div>' +
      '<div class="form-actions"><button class="btn ghost small" data-action="' + prefix + '-field-add">Add field</button></div>';
  }

  function readCustomFields(prefix, existing) {
    var root = $(prefix + '-fields');
    if (!root) return existing;
    return [].slice.call(root.querySelectorAll('.cf-row')).map(function (row, i) {
      var prev = existing[i] || blankField();
      var valueNode = row.querySelector('.cf-value-in');
      return {
        id: prev.id,
        defId: prev.defId,
        label: row.querySelector('.cf-label').value,
        type: row.querySelector('.cf-type').value,
        section: row.querySelector('.cf-section').value,
        value: valueNode ? valueNode.value : prev.value,
        options: prev.options || [],
        provenance: prev.provenance
      };
    });
  }

  function customSectionsEditorHtml(sections, prefix) {
    var rows = sections.length
      ? sections.map(function (s, i) {
          return '<div class="cs-row">' +
            '<div class="cf-head">' +
              '<input type="text" class="cs-title" value="' + attr(s.title) + '" placeholder="Section heading — e.g. Investigation responsibilities">' +
              '<button class="icon-btn" data-action="' + prefix + '-section-remove" data-index="' + i + '">Remove</button>' +
            '</div>' +
            '<textarea class="cs-body" rows="3" placeholder="What belongs under this heading">' + escapeHtml(s.body) + '</textarea>' +
            provBadgeHtml(s.provenance) +
          '</div>';
        }).join('')
      : '<p class="hint">No extra sections. Add one when a role needs a heading the standard file does not have.</p>';
    return '<div class="cs-rows" id="' + attr(prefix) + '-sections">' + rows + '</div>' +
      '<div class="form-actions"><button class="btn ghost small" data-action="' + prefix + '-section-add">Add section</button></div>';
  }

  function readCustomSections(prefix, existing) {
    var root = $(prefix + '-sections');
    if (!root) return existing;
    return [].slice.call(root.querySelectorAll('.cs-row')).map(function (row, i) {
      var prev = existing[i] || blankSection();
      return {
        id: prev.id,
        title: row.querySelector('.cs-title').value,
        body: row.querySelector('.cs-body').value,
        provenance: prev.provenance
      };
    });
  }

  function fieldValueDisplayHtml(f) {
    if (!f.value) return '<span class="hint">not recorded</span>';
    if (f.type === 'url') {
      var href = safeUrl(f.value);
      return href
        ? '<a href="' + attr(href) + '" target="_blank" rel="noopener noreferrer">' + escapeHtml(f.value) + '</a>'
        : escapeHtml(f.value);
    }
    if (f.type === 'date') return escapeHtml(fmtDate(f.value));
    return escapeHtml(f.value).replace(/\n/g, '<br>');
  }

  function fieldsListHtml(fields) {
    var order = [];
    var byGroup = {};
    fields.forEach(function (f) {
      var key = f.section || '';
      if (!byGroup[key]) { byGroup[key] = []; order.push(key); }
      byGroup[key].push(f);
    });
    return order.map(function (g) {
      return (g ? '<div class="cf-group-title">' + escapeHtml(g) + '</div>' : '') +
        '<dl class="cf-list">' + byGroup[g].map(function (f) {
          return '<dt>' + escapeHtml(f.label) + provBadgeHtml(f.provenance) + '</dt>' +
            '<dd>' + fieldValueDisplayHtml(f) + '</dd>';
        }).join('') + '</dl>';
    }).join('');
  }

  function tagsHtml(tags) {
    if (!tags.length) return '';
    return '<div class="tag-row">' + tags.map(function (t) {
      return '<span class="tag">' + escapeHtml(t) + '</span>';
    }).join('') + '</div>';
  }

  /* ---------- masthead ---------- */

  function renderChrome() {
    var profile = Store.getProfile();
    var cases = Store.getCases();
    var companies = Store.companies();
    var live = cases.filter(function (c) { return c.stage === 'applied' || c.stage === 'interviewing' || c.stage === 'offer'; });

    $('board-title').textContent = profile.title;
    document.title = profile.title;

    $('meta-line').innerHTML =
      escapeHtml(plural(cases.length, 'open file', 'open files')) + '<br>' +
      escapeHtml(plural(companies.length, 'employer', 'employers')) +
      (live.length ? '<br>' + escapeHtml(plural(live.length, 'live application', 'live applications')) : '');

    $('goal-line').textContent = profile.goal || 'No goal set';
    renderDatalists();
    renderSyncStatus();
    renderConflictBanner();
  }

  function optionsHtml(values) {
    return values.map(function (v) { return '<option value="' + attr(v) + '"></option>'; }).join('');
  }

  /* The autocomplete lists are how a second case file at the same employer, or a
     second use of the same custom field, ends up reusing what already exists
     rather than quietly forking it. */
  function renderDatalists() {
    $('company-list').innerHTML = optionsHtml(Store.companyNames());
    $('company-type-list').innerHTML = optionsHtml(Store.COMPANY_TYPES);

    var labels = {};
    Store.getFieldDefinitions().forEach(function (d) { labels[d.label] = true; });
    $('field-label-list').innerHTML = optionsHtml(Object.keys(labels).sort());

    var tags = {};
    Store.getCases().forEach(function (c) { c.tags.forEach(function (t) { tags[t] = true; }); });
    Store.getCompanies().forEach(function (co) { co.tags.forEach(function (t) { tags[t] = true; }); });
    $('tag-list').innerHTML = optionsHtml(Object.keys(tags).sort());
  }

  /* ---------- arcs ---------- */

  function stageHtml(stage) {
    return '<div class="arc-stage">' +
      (stage.timeframe ? '<div class="arc-timeframe">' + escapeHtml(stage.timeframe) + '</div>' : '') +
      '<h3 class="arc-stage-title">' + escapeHtml(stage.title) + '</h3>' +
      (stage.company ? '<div class="arc-employer">' + escapeHtml(stage.company) + '</div>' : '') +
      (stage.comp ? '<div class="arc-comp">' + escapeHtml(stage.comp) + '</div>' : '') +
      (stage.desc ? '<p class="arc-desc">' + escapeHtml(stage.desc) + '</p>' : '') +
      (stage.linkedCase
        ? '<button class="arc-link" data-action="goto-case" data-id="' + attr(stage.linkedCase) + '">View case file &#8594;</button>'
        : '') +
    '</div>';
  }

  function arcRowHtml(stages) {
    var parts = [];
    stages.forEach(function (stage, i) {
      if (i > 0) parts.push('<div class="arc-arrow">&#8594;</div>');
      parts.push(stageHtml(stage));
    });
    return '<div class="arc-row">' + parts.join('') + '</div>';
  }

  function arcSpan(arc) {
    var seen = [];
    arc.stages.forEach(function (s) {
      if (s.company && seen.indexOf(s.company) === -1) seen.push(s.company);
    });
    if (seen.length === 0) return '';
    if (seen.length === 1) return seen[0];
    return seen.length + ' employers';
  }

  function renderArcs() {
    var showTemplates = ui.arcTab === 'templates';
    $('arc-panel-templates').style.display = showTemplates ? '' : 'none';
    $('arc-panel-custom').style.display = showTemplates ? 'none' : '';

    var arcs = Store.getArcs().filter(function (a) { return a.template === showTemplates; });
    var wrap = showTemplates ? $('template-arcs-list') : $('custom-arcs-list');

    if (!arcs.length) {
      wrap.innerHTML = '<div class="empty">' + (showTemplates
        ? 'No arc templates left. Restore them from the footer if you want them back.'
        : 'No arcs of your own yet. Build one above — stages can move between employers.') + '</div>';
    } else {
      wrap.innerHTML = arcs.map(function (arc, i) {
        var span = arcSpan(arc);
        return '<details class="arc-item' + (showTemplates ? '' : ' custom-arc-card') + '"' + (i === 0 ? ' open' : '') + '>' +
          '<summary>' + escapeHtml(arc.name) +
            '<span class="chev">' + (span ? escapeHtml(span) + ' &nbsp;&#9660;' : '&#9660;') + '</span></summary>' +
          '<div class="section-body">' +
            (arc.theme ? '<p class="arc-theme">' + escapeHtml(arc.theme) + '</p>' : '') +
            arcRowHtml(arc.stages) +
            '<div class="card-actions">' +
              '<button class="icon-btn" data-action="arc-copy" data-id="' + attr(arc.id) + '">Copy to my arcs</button>' +
              (showTemplates ? '' :
                '<button class="icon-btn" data-action="arc-edit" data-id="' + attr(arc.id) + '">Edit</button>') +
              '<button class="icon-btn" data-action="arc-delete" data-id="' + attr(arc.id) + '">Delete</button>' +
            '</div>' +
          '</div>' +
        '</details>';
      }).join('');
    }

    if (!showTemplates) renderArcBuilder();
  }

  function caseOptionsHtml(selectedId) {
    var opts = '<option value=""' + (!selectedId ? ' selected' : '') + '>&mdash; no linked case &mdash;</option>';
    Store.getCases().forEach(function (c) {
      opts += '<option value="' + attr(c.id) + '"' + (c.id === selectedId ? ' selected' : '') + '>' +
        escapeHtml(c.title + (c.company ? ' (' + c.company + ')' : '')) + '</option>';
    });
    return opts;
  }

  function renderArcBuilder() {
    var wrap = $('custom-arc-form-wrap');
    var d = ui.arcDraft;
    wrap.innerHTML =
      '<div class="panel-box no-print">' +
        '<h3>' + (ui.editingArcId ? 'Edit arc' : 'Build an arc') + '</h3>' +
        '<div class="field"><label for="ca-name">Arc name</label>' +
          '<input type="text" id="ca-name" value="' + attr(d.name) + '" placeholder="e.g. Compliance to risk, across employers"></div>' +
        (d.stages.length
          ? d.stages.map(function (s, i) {
              return '<div class="stage-row-mini"><div class="srm-text"><b>' +
                escapeHtml(s.timeframe || 'Stage ' + (i + 1)) + '</b> &mdash; ' + escapeHtml(s.title) +
                (s.company ? ' at ' + escapeHtml(s.company) : '') +
                (s.comp ? ' (' + escapeHtml(s.comp) + ')' : '') + '</div>' +
                '<div class="srm-actions">' +
                  (i > 0 ? '<button class="icon-btn" data-action="stage-up" data-index="' + i + '">&#8593;</button>' : '') +
                  '<button class="icon-btn" data-action="stage-remove" data-index="' + i + '">Remove</button>' +
                '</div></div>';
            }).join('')
          : '<p class="hint">No stages added yet.</p>') +
        '<div class="field-row">' +
          '<div class="field"><label for="ca-stage-timeframe">Timeframe</label>' +
            '<input type="text" id="ca-stage-timeframe" placeholder="e.g. Yr 1&ndash;2"></div>' +
          '<div class="field"><label for="ca-stage-title">Stage title</label>' +
            '<input type="text" id="ca-stage-title" placeholder="e.g. Relationship Manager I"></div>' +
        '</div>' +
        '<div class="field-row-3">' +
          '<div class="field"><label for="ca-stage-company">Employer</label>' +
            '<input type="text" id="ca-stage-company" placeholder="e.g. Truist" list="company-list"></div>' +
          '<div class="field"><label for="ca-stage-comp">Comp target</label>' +
            '<input type="text" id="ca-stage-comp" placeholder="e.g. ~$60k&ndash;$80k"></div>' +
          '<div class="field"><label for="ca-stage-case">Linked case file</label>' +
            '<select id="ca-stage-case">' + caseOptionsHtml(null) + '</select></div>' +
        '</div>' +
        '<div class="field"><label for="ca-stage-desc">Stage note</label>' +
          '<input type="text" id="ca-stage-desc" placeholder="What this stage is for"></div>' +
        '<div class="form-actions"><button class="btn ghost small" data-action="stage-add">Add stage</button></div>' +
        '<div id="ca-error" class="error-text" style="display:none;"></div>' +
        '<div class="form-actions">' +
          '<button class="btn ghost small" data-action="arc-cancel">' + (ui.editingArcId ? 'Cancel edit' : 'Clear') + '</button>' +
          '<button class="btn small" data-action="arc-save">' + (ui.editingArcId ? 'Save changes' : 'Save arc') + '</button>' +
        '</div>' +
      '</div>';

    $('ca-name').addEventListener('input', function (e) { ui.arcDraft.name = e.target.value; });
  }

  function arcError(msg) {
    var err = $('ca-error');
    if (!err) return;
    err.textContent = msg;
    err.style.display = msg ? 'block' : 'none';
  }

  /* ---------- board ---------- */

  function matchesSearch(c, q) {
    if (!q) return true;
    var hay = [c.title, c.company, c.industry, c.location, c.subtitle, c.overview,
               c.verdict, c.notes, c.licenses, c.stamp]
      .concat(c.fit.map(function (f) { return f.text; }))
      .concat(c.gaps)
      .concat(c.tags)
      .concat(c.fields.map(function (f) { return f.label + ' ' + f.section + ' ' + f.value; }))
      .concat(c.sections.map(function (s) { return s.title + ' ' + s.body; }))
      .join(' ')
      .toLowerCase();
    return q.split(/\s+/).every(function (term) { return hay.indexOf(term) > -1; });
  }

  function visibleCases() {
    var q = ui.q.trim().toLowerCase();
    return Store.getCases().filter(function (c) {
      if (ui.tone !== 'all' && c.tone !== ui.tone) return false;
      if (ui.stage !== 'all' && c.stage !== ui.stage) return false;
      if (ui.company !== 'all' && c.company !== ui.company) return false;
      if (ui.industry !== 'all' && c.industry !== ui.industry) return false;
      return matchesSearch(c, q);
    });
  }

  function fitListHtml(c) {
    if (!c.fit.length) return '<p class="hint">No fit points recorded yet.</p>';
    return '<ul>' + c.fit.map(function (f) {
      var cites = '';
      if (f.refs.length) {
        cites = '<span class="cites">' + f.refs.map(function (r) {
          var label = resumeItemLabel(r);
          return label
            ? '<span class="cite">Resume: ' + escapeHtml(label) + '</span>'
            : '<span class="cite missing">Resume line removed</span>';
        }).join('') + '</span>';
      }
      return '<li>' + escapeHtml(f.text) + cites + '</li>';
    }).join('') + '</ul>';
  }

  function datesLineHtml(c) {
    var bits = [];
    if (c.dates.researched) bits.push('Researched ' + fmtDate(c.dates.researched));
    if (c.dates.applied) bits.push('Applied ' + fmtDate(c.dates.applied));
    if (c.dates.lastContact) bits.push('Last contact ' + fmtDate(c.dates.lastContact));
    if (!bits.length) return '';
    return '<p class="dates-line">' + escapeHtml(bits.join('  ·  ')) + '</p>';
  }

  function employerLineHtml(c) {
    var bits = [];
    if (c.company) {
      // Linked employers open their record; an unlinked one is still just text.
      // The button carries no chrome of its own, so it prints as its own label.
      bits.push(c.companyId
        ? '<button class="employer-link" data-action="company-open" data-id="' + attr(c.companyId) + '">' +
            escapeHtml(c.company) + '</button>'
        : escapeHtml(c.company));
    }
    if (c.industry) bits.push(escapeHtml(c.industry));
    if (c.location) bits.push(escapeHtml(c.location));
    if (!bits.length) return '';
    return '<p class="employer">' + bits.join('<span class="sep"> &middot; </span>') + '</p>';
  }

  function cardHtml(c, index) {
    var stageSelect = '<select data-change="case-stage" data-id="' + attr(c.id) + '" ' +
      'aria-label="Application stage" style="width:auto;font-size:12px;padding:3px 6px;">' +
      Store.STAGES.map(function (s) {
        return '<option value="' + s + '"' + (s === c.stage ? ' selected' : '') + '>' +
          escapeHtml(Store.STAGE_LABEL[s]) + '</option>';
      }).join('') + '</select>';

    return '<div class="card" data-id="' + attr(c.id) + '">' +
      '<div class="card-head">' +
        '<div class="file-no">FILE NO. ' + String(index + 1).padStart(2, '0') + '</div>' +
      '</div>' +
      '<h2>' + escapeHtml(c.title) + '</h2>' +
      employerLineHtml(c) +
      (c.subtitle ? '<p class="subtitle">' + escapeHtml(c.subtitle) + '</p>' : '') +
      '<div class="badges">' +
        '<span class="stamp ' + c.tone + '">' + escapeHtml(c.stamp) + '</span>' +
        '<span class="stage-badge ' + c.stage + '">' + escapeHtml(Store.STAGE_LABEL[c.stage]) + '</span>' +
      '</div>' +
      (c.licenses ? '<p class="licenses-line">Licenses/certs: ' + escapeHtml(c.licenses) + '</p>' : '') +
      tagsHtml(c.tags) +
      datesLineHtml(c) +
      '<details open><summary>Overview<span class="chev">&#9660;</span></summary>' +
        '<div class="section-body"><p>' + escapeHtml(c.overview) + '</p></div></details>' +
      (c.fields.length
        ? '<details><summary>Details<span class="chev">&#9660;</span></summary>' +
          '<div class="section-body">' + fieldsListHtml(c.fields) + '</div></details>'
        : '') +
      '<details><summary>Where you fit<span class="chev">&#9660;</span></summary>' +
        '<div class="section-body">' + fitListHtml(c) + '</div></details>' +
      '<details><summary>Gaps<span class="chev">&#9660;</span></summary>' +
        '<div class="section-body">' + (c.gaps.length
          ? '<ul>' + c.gaps.map(function (g) { return '<li>' + escapeHtml(g) + '</li>'; }).join('') + '</ul>'
          : '<p class="hint">No gaps recorded yet.</p>') + '</div></details>' +
      (c.notes
        ? '<details><summary>Notes<span class="chev">&#9660;</span></summary>' +
          '<div class="section-body"><p>' + escapeHtml(c.notes).replace(/\n/g, '<br>') + '</p></div></details>'
        : '') +
      c.sections.map(function (s) {
        return '<details><summary>' + escapeHtml(s.title) + provBadgeHtml(s.provenance) +
          '<span class="chev">&#9660;</span></summary>' +
          '<div class="section-body"><p>' + escapeHtml(s.body).replace(/\n/g, '<br>') + '</p></div></details>';
      }).join('') +
      '<details><summary>Verdict<span class="chev">&#9660;</span></summary>' +
        '<div class="section-body"><p>' + escapeHtml(c.verdict) + '</p></div></details>' +
      (safeUrl(c.sourceUrl)
        ? '<p class="source-link"><a href="' + attr(safeUrl(c.sourceUrl)) + '" target="_blank" rel="noopener noreferrer">Original posting &#8599;</a></p>'
        : '') +
      '<div class="card-actions no-print">' +
        stageSelect +
        '<button class="icon-btn" data-action="case-print" data-id="' + attr(c.id) + '">Print</button>' +
        '<button class="icon-btn" data-action="case-edit" data-id="' + attr(c.id) + '">Edit</button>' +
        '<button class="icon-btn" data-action="case-delete" data-id="' + attr(c.id) + '">Delete</button>' +
      '</div>' +
    '</div>';
  }

  function renderBoard() {
    var all = Store.getCases();

    // Company / industry pickers reflect what is actually on the board.
    var companyOpts = [{ value: 'all', label: 'All employers' }].concat(
      Store.companies().map(function (x) { return { value: x, label: x }; }));
    var industryOpts = [{ value: 'all', label: 'All industries' }].concat(
      Store.industriesInUse().map(function (x) { return { value: x, label: x }; }));
    var stageOpts = [{ value: 'all', label: 'All stages' }].concat(
      Store.STAGES.map(function (s) { return { value: s, label: Store.STAGE_LABEL[s] }; }));

    // Deleting the last case at an employer drops it from the list. If that was
    // the active filter, fall back to "all" rather than filtering to nothing
    // against an option that no longer exists.
    function syncPicker(node, options, current) {
      var signature = options.map(function (o) { return o.value; }).join('|');
      if (node.dataset.signature !== signature) {
        node.innerHTML = options.map(function (o) {
          return '<option value="' + attr(o.value) + '">' + escapeHtml(o.label) + '</option>';
        }).join('');
        node.dataset.signature = signature;
      }
      var live = options.some(function (o) { return o.value === current; }) ? current : 'all';
      node.value = live;
      return live;
    }

    ui.company = syncPicker($('f-company'), companyOpts, ui.company);
    ui.industry = syncPicker($('f-industry'), industryOpts, ui.industry);

    if (!$('f-stage').options.length) {
      $('f-stage').innerHTML = stageOpts.map(function (o) {
        return '<option value="' + attr(o.value) + '">' + escapeHtml(o.label) + '</option>';
      }).join('');
    }
    $('f-stage').value = ui.stage;

    var visible = visibleCases();
    var filtered = visible.length !== all.length;
    $('result-count').textContent = filtered
      ? 'Showing ' + visible.length + ' of ' + all.length + ' case files'
      : plural(all.length, 'case file', 'case files');

    if (!visible.length) {
      $('board').innerHTML = '<div class="empty">' + (all.length === 0
        ? 'No case files yet. Add the first role you’re considering.'
        : 'No files match these filters.') + '</div>';
      return;
    }

    $('board').innerHTML = visible.map(function (c) {
      return cardHtml(c, all.indexOf(c));
    }).join('');
  }

  /* ---------- case form ---------- */

  function blankCase() {
    return {
      id: null, title: '', companyId: null, company: '', industry: '', location: '', sourceUrl: '',
      subtitle: '', tone: 'target', stamp: '', stage: 'researching', licenses: '',
      overview: '', fit: [{ text: '', refs: [] }], gaps: '', verdict: '', notes: '',
      tags: '', fields: [], sections: [],
      dates: { researched: today(), applied: '', lastContact: '' }
    };
  }

  function caseFromRecord(c) {
    return {
      id: c.id, title: c.title, companyId: c.companyId, company: c.company, industry: c.industry,
      location: c.location, sourceUrl: c.sourceUrl, subtitle: c.subtitle,
      tone: c.tone, stamp: c.stamp, stage: c.stage, licenses: c.licenses,
      overview: c.overview,
      fit: c.fit.length ? c.fit.map(function (f) { return { text: f.text, refs: f.refs.slice() }; })
                        : [{ text: '', refs: [] }],
      gaps: c.gaps.join('\n'), verdict: c.verdict, notes: c.notes,
      tags: c.tags.join(', '),
      fields: c.fields.map(function (f) { return Object.assign({}, f, { options: f.options.slice() }); }),
      sections: c.sections.map(function (s) { return Object.assign({}, s); }),
      dates: { researched: c.dates.researched, applied: c.dates.applied, lastContact: c.dates.lastContact }
    };
  }

  /* Pull whatever is currently typed into the form back into the draft, so
     adding or removing a fit row never discards in-progress text. */
  function readCaseForm() {
    var d = ui.caseDraft;
    if (!d || !$('f-title')) return;
    d.title = $('f-title').value;
    d.company = $('f-company-in').value;
    d.industry = $('f-industry-in').value;
    d.location = $('f-location').value;
    d.sourceUrl = $('f-source').value;
    d.subtitle = $('f-subtitle').value;
    d.tone = $('f-tone').value;
    d.stamp = $('f-stamp').value;
    d.stage = $('f-stage-in').value;
    d.licenses = $('f-licenses').value;
    d.overview = $('f-overview').value;
    d.gaps = $('f-gaps').value;
    d.verdict = $('f-verdict').value;
    d.notes = $('f-notes').value;
    d.tags = $('f-tags').value;
    d.fields = readCustomFields('case', d.fields);
    d.sections = readCustomSections('case', d.sections);
    d.dates.researched = $('f-date-researched').value;
    d.dates.applied = $('f-date-applied').value;
    d.dates.lastContact = $('f-date-contact').value;
    d.fit = [].slice.call(document.querySelectorAll('.fit-row')).map(function (row) {
      return {
        text: row.querySelector('.fit-text').value,
        refs: [].slice.call(row.querySelectorAll('.fit-cites input:checked')).map(function (cb) {
          return cb.dataset.ref;
        })
      };
    });
  }

  function fitRowsHtml(fit) {
    var resume = Store.getResume().items;
    return fit.map(function (f, i) {
      var cites = resume.length
        ? '<div class="fit-cites">' + resume.map(function (it) {
            var on = f.refs.indexOf(it.id) > -1;
            return '<label class="' + (on ? 'on' : '') + '">' +
              '<input type="checkbox" data-ref="' + attr(it.id) + '"' + (on ? ' checked' : '') + '>' +
              escapeHtml(it.label) + '</label>';
          }).join('') + '</div>'
        : '<p class="no-resume-note">No resume lines yet &mdash; add some in the resume panel and they become citable here.</p>';
      return '<div class="fit-row">' +
        '<div class="fr-head">' +
          '<input type="text" class="fit-text" value="' + attr(f.text) + '" placeholder="What about your background actually fits">' +
          '<button class="icon-btn" data-action="fit-remove" data-index="' + i + '">Remove</button>' +
        '</div>' + cites +
      '</div>';
    }).join('');
  }

  function renderCaseForm() {
    var d = ui.caseDraft;
    var isEdit = !!ui.editingCaseId;
    var panel = $('form-panel');
    panel.style.display = 'block';
    panel.innerHTML =
      '<h3>' + (isEdit ? 'Edit case file' : 'New case file') + '</h3>' +
      '<div class="field"><label for="f-title">Role title</label>' +
        '<input type="text" id="f-title" value="' + attr(d.title) + '" placeholder="e.g. Compliance Analyst II"></div>' +
      '<div class="field-row-3">' +
        '<div class="field"><label for="f-company-in">Employer</label>' +
          '<input type="text" id="f-company-in" value="' + attr(d.company) + '" list="company-list" placeholder="e.g. Truist"></div>' +
        '<div class="field"><label for="f-industry-in">Industry</label>' +
          '<input type="text" id="f-industry-in" value="' + attr(d.industry) + '" list="industry-list" placeholder="e.g. Insurance"></div>' +
        '<div class="field"><label for="f-location">Location</label>' +
          '<input type="text" id="f-location" value="' + attr(d.location) + '" placeholder="e.g. Baltimore, MD"></div>' +
      '</div>' +
      '<div class="field"><label for="f-subtitle">Team / posting detail</label>' +
        '<input type="text" id="f-subtitle" value="' + attr(d.subtitle) + '" placeholder="e.g. Financial Crimes Unit &mdash; hybrid, 3 days on site"></div>' +
      '<div class="field"><label for="f-source">Link to the posting</label>' +
        '<input type="url" id="f-source" value="' + attr(d.sourceUrl) + '" placeholder="https://"></div>' +
      '<div class="field-row">' +
        '<div class="field"><label for="f-tone">Verdict status</label>' +
          selectHtml('f-tone', Store.TONES.map(function (t) { return { value: t, label: Store.TONE_LABEL[t] }; }), d.tone) +
        '</div>' +
        '<div class="field"><label for="f-stamp">Stamp text</label>' +
          '<input type="text" id="f-stamp" value="' + attr(d.stamp) + '" placeholder="e.g. License gap only"></div>' +
      '</div>' +
      '<h4>Application tracking</h4>' +
      '<div class="field-row">' +
        '<div class="field"><label for="f-stage-in">Stage</label>' +
          selectHtml('f-stage-in', Store.STAGES.map(function (s) { return { value: s, label: Store.STAGE_LABEL[s] }; }), d.stage) +
        '</div>' +
        '<div class="field"><label for="f-date-researched">Researched</label>' +
          '<input type="date" id="f-date-researched" value="' + attr(d.dates.researched) + '"></div>' +
      '</div>' +
      '<div class="field-row">' +
        '<div class="field"><label for="f-date-applied">Applied</label>' +
          '<input type="date" id="f-date-applied" value="' + attr(d.dates.applied) + '"></div>' +
        '<div class="field"><label for="f-date-contact">Last contact</label>' +
          '<input type="date" id="f-date-contact" value="' + attr(d.dates.lastContact) + '"></div>' +
      '</div>' +
      '<h4>Analysis</h4>' +
      '<div class="field"><label for="f-licenses">Licenses / certifications needed</label>' +
        '<input type="text" id="f-licenses" value="' + attr(d.licenses) + '" placeholder="e.g. FINRA Series 7 and 66 required"></div>' +
      '<div class="field"><label for="f-overview">Overview</label>' +
        '<textarea id="f-overview" placeholder="What the role actually is">' + escapeHtml(d.overview) + '</textarea></div>' +
      '<div class="field"><label>Where you fit &mdash; tick the resume lines that back each point</label>' +
        '<div id="fit-rows">' + fitRowsHtml(d.fit) + '</div>' +
        '<div class="form-actions"><button class="btn ghost small" data-action="fit-add">Add fit point</button></div>' +
      '</div>' +
      '<div class="field"><label for="f-gaps">Gaps (one per line)</label>' +
        '<textarea id="f-gaps">' + escapeHtml(d.gaps) + '</textarea></div>' +
      '<div class="field"><label for="f-verdict">Verdict</label>' +
        '<textarea id="f-verdict">' + escapeHtml(d.verdict) + '</textarea></div>' +
      '<div class="field"><label for="f-notes">Notes &mdash; interview prep, contacts, follow-ups</label>' +
        '<textarea id="f-notes">' + escapeHtml(d.notes) + '</textarea></div>' +
      '<div class="field"><label for="f-tags">Tags (comma separated)</label>' +
        '<input type="text" id="f-tags" value="' + attr(d.tags) + '" list="tag-list" placeholder="e.g. aml, remote, stretch"></div>' +
      '<h4>Custom fields</h4>' +
      '<p class="hint">Different roles need different facts. Nothing here is fixed &mdash; an AML file can carry ' +
        'a monitoring platform and a caseload where a mortgage file carries an NMLS flag and a production goal. ' +
        'Reusing a field name across case files makes it countable later.</p>' +
      customFieldsEditorHtml(d.fields, 'case') +
      '<h4>Custom sections</h4>' +
      customSectionsEditorHtml(d.sections, 'case') +
      '<div id="form-error" class="error-text" style="display:none;"></div>' +
      '<div class="form-actions">' +
        '<button class="btn ghost small" data-action="case-cancel">Cancel</button>' +
        '<button class="btn small" data-action="case-save">' + (isEdit ? 'Save changes' : 'Add case') + '</button>' +
      '</div>';

    panel.querySelectorAll('.fit-cites input').forEach(function (cb) {
      cb.addEventListener('change', function () {
        cb.parentElement.classList.toggle('on', cb.checked);
      });
    });
  }

  function openCaseForm(id) {
    closePanels();
    ui.panel = 'case';
    ui.editingCaseId = id || null;
    var record = id ? Store.findCase(id) : null;
    ui.caseDraft = record ? caseFromRecord(record) : blankCase();
    renderCaseForm();
    $('form-panel').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function saveCaseForm() {
    readCaseForm();
    var d = ui.caseDraft;
    var err = $('form-error');
    function fail(msg) { err.textContent = msg; err.style.display = 'block'; }

    if (!d.title.trim()) return fail('Enter a role title first.');
    if (!d.overview.trim()) return fail('Add a short overview.');
    err.style.display = 'none';

    // Moving to a stage for the first time stamps the date if it is still blank.
    if (d.stage === 'applied' && !d.dates.applied) d.dates.applied = today();

    // Typing a different employer breaks the old link; the store resolves the
    // new name to a record, creating one if this is the first case file there.
    var linked = d.companyId ? Store.findCompany(d.companyId) : null;
    if (linked && linked.name !== d.company.trim()) d.companyId = null;

    Store.upsertCase({
      title: d.title,
      companyId: d.companyId,
      company: d.company,
      industry: d.industry,
      location: d.location,
      sourceUrl: d.sourceUrl,
      subtitle: d.subtitle,
      tone: d.tone,
      stamp: d.stamp,
      stage: d.stage,
      licenses: d.licenses,
      overview: d.overview,
      fit: d.fit.filter(function (f) { return f.text.trim(); }),
      gaps: d.gaps.split('\n').map(function (s) { return s.trim(); }).filter(Boolean),
      verdict: d.verdict,
      notes: d.notes,
      tags: splitList(d.tags),
      fields: d.fields.filter(function (f) { return f.label.trim(); }),
      sections: d.sections.filter(function (s) { return s.title.trim(); }),
      dates: d.dates
    }, ui.editingCaseId);

    closePanels();
  }

  /* ---------- employer panel ----------
     Companies are records now, not strings on a case file. Everything that used
     to be retyped once per role — careers link, hiring notes, comp research —
     lives here once. docs/AI_DISCOVERY_ARCHITECTURE.md §7. */

  function blankCompany() {
    return {
      id: null, name: '', aliases: '', industry: '', subIndustry: '', website: '',
      careersUrl: '', headquarters: '', locations: '', description: '', size: '',
      companyType: '', notes: '', cultureNotes: '', benefitsNotes: '',
      compensationNotes: '', hiringNotes: '', tags: '', fields: [],
      favorite: false, watch: false
    };
  }

  function companyFromRecord(co) {
    return {
      id: co.id, name: co.name, aliases: co.aliases.join(', '), industry: co.industry,
      subIndustry: co.subIndustry, website: co.website, careersUrl: co.careersUrl,
      headquarters: co.headquarters, locations: co.locations.join(', '),
      description: co.description, size: co.size, companyType: co.companyType,
      notes: co.notes, cultureNotes: co.cultureNotes, benefitsNotes: co.benefitsNotes,
      compensationNotes: co.compensationNotes, hiringNotes: co.hiringNotes,
      tags: co.tags.join(', '),
      fields: co.fields.map(function (f) { return Object.assign({}, f, { options: f.options.slice() }); }),
      favorite: co.favorite, watch: co.watch
    };
  }

  function renderCompanyList() {
    var panel = $('company-panel');
    var usage = Store.companyUsage();
    var list = Store.getCompanies().slice().sort(function (a, b) {
      return a.name.localeCompare(b.name);
    });

    panel.innerHTML =
      '<h3>Employers</h3>' +
      '<p class="hint">Each employer is its own record. Research, hiring notes, the careers page and any ' +
        'custom fields live here once instead of being retyped on every case file. Renaming one updates ' +
        'every case file pointing at it; deleting one keeps the case files and the employer name on them.</p>' +
      (list.length
        ? list.map(function (co) {
            var meta = [co.companyType, co.industry, co.headquarters].filter(Boolean).join(' · ');
            var n = usage[co.id] || 0;
            return '<div class="company-item">' +
              '<div>' +
                '<div class="ri-label">' + escapeHtml(co.name) +
                  (co.favorite ? ' <span class="ri-kind">&middot; favourite</span>' : '') +
                  (co.watch ? ' <span class="ri-kind">&middot; watching</span>' : '') + '</div>' +
                (meta ? '<div class="ri-detail">' + escapeHtml(meta) + '</div>' : '') +
                tagsHtml(co.tags) +
              '</div>' +
              '<div style="text-align:right;flex:0 0 auto;">' +
                '<div class="ri-used">' + (n
                  ? escapeHtml(plural(n, 'case file', 'case files'))
                  : '<span class="uncited">no case files</span>') + '</div>' +
                '<button class="icon-btn" data-action="company-edit" data-id="' + attr(co.id) + '">Open</button>' +
                '<button class="icon-btn" data-action="company-delete" data-id="' + attr(co.id) + '">Delete</button>' +
              '</div>' +
            '</div>';
          }).join('')
        : '<p class="hint">No employers yet. One appears here the moment a case file names an employer.</p>') +
      '<div class="form-actions">' +
        '<button class="btn ghost small" data-action="company-close">Close</button>' +
        '<button class="btn small" data-action="company-new">+ New employer</button>' +
      '</div>';
  }

  function readCompanyForm() {
    var d = ui.companyDraft;
    if (!d || !$('co-name')) return;
    [['name', 'co-name'], ['aliases', 'co-aliases'], ['industry', 'co-industry'],
     ['subIndustry', 'co-subindustry'], ['companyType', 'co-type'], ['size', 'co-size'],
     ['headquarters', 'co-hq'], ['locations', 'co-locations'], ['website', 'co-website'],
     ['careersUrl', 'co-careers'], ['description', 'co-description'], ['notes', 'co-notes'],
     ['cultureNotes', 'co-culture'], ['benefitsNotes', 'co-benefits'],
     ['compensationNotes', 'co-comp'], ['hiringNotes', 'co-hiring'], ['tags', 'co-tags']
    ].forEach(function (pair) {
      var node = $(pair[1]);
      if (node) d[pair[0]] = node.value;
    });
    d.favorite = $('co-favorite').checked;
    d.watch = $('co-watch').checked;
    d.fields = readCustomFields('company', d.fields);
  }

  function renderCompanyForm() {
    var d = ui.companyDraft;
    var panel = $('company-panel');
    var isEdit = !!ui.editingCompanyId;
    var cases = isEdit ? Store.casesForCompany(ui.editingCompanyId) : [];

    panel.innerHTML =
      '<h3>' + (isEdit ? escapeHtml(d.name || 'Employer') : 'New employer') + '</h3>' +
      '<div class="field-row">' +
        '<div class="field"><label for="co-name">Name</label>' +
          '<input type="text" id="co-name" value="' + attr(d.name) + '" placeholder="e.g. Capital One"></div>' +
        '<div class="field"><label for="co-aliases">Also known as (comma separated)</label>' +
          '<input type="text" id="co-aliases" value="' + attr(d.aliases) + '" placeholder="e.g. Capital One Financial, COF"></div>' +
      '</div>' +
      '<p class="hint">Aliases matter: an employer typed three different ways on three case files is three ' +
        'employers unless one of them knows about the others.</p>' +
      '<div class="field-row-3">' +
        '<div class="field"><label for="co-industry">Industry</label>' +
          '<input type="text" id="co-industry" value="' + attr(d.industry) + '" list="industry-list"></div>' +
        '<div class="field"><label for="co-subindustry">Sub-industry</label>' +
          '<input type="text" id="co-subindustry" value="' + attr(d.subIndustry) + '" placeholder="e.g. Card issuing"></div>' +
        '<div class="field"><label for="co-type">Type</label>' +
          '<input type="text" id="co-type" value="' + attr(d.companyType) + '" list="company-type-list" placeholder="e.g. Bank"></div>' +
      '</div>' +
      '<div class="field-row-3">' +
        '<div class="field"><label for="co-size">Size</label>' +
          '<input type="text" id="co-size" value="' + attr(d.size) + '" placeholder="e.g. 50,000+"></div>' +
        '<div class="field"><label for="co-hq">Headquarters</label>' +
          '<input type="text" id="co-hq" value="' + attr(d.headquarters) + '" placeholder="e.g. McLean, VA"></div>' +
        '<div class="field"><label for="co-locations">Locations (comma separated)</label>' +
          '<input type="text" id="co-locations" value="' + attr(d.locations) + '" placeholder="e.g. Richmond, Wilmington"></div>' +
      '</div>' +
      '<div class="field-row">' +
        '<div class="field"><label for="co-website">Website</label>' +
          '<input type="url" id="co-website" value="' + attr(d.website) + '" placeholder="https://"></div>' +
        '<div class="field"><label for="co-careers">Careers page</label>' +
          '<input type="url" id="co-careers" value="' + attr(d.careersUrl) + '" placeholder="https://"></div>' +
      '</div>' +
      '<div class="field"><label for="co-description">What they actually do</label>' +
        '<textarea id="co-description">' + escapeHtml(d.description) + '</textarea></div>' +
      '<h4>Research</h4>' +
      '<div class="field"><label for="co-hiring">Hiring notes &mdash; what they post, how they recruit</label>' +
        '<textarea id="co-hiring">' + escapeHtml(d.hiringNotes) + '</textarea></div>' +
      '<div class="field"><label for="co-comp">Compensation notes</label>' +
        '<textarea id="co-comp">' + escapeHtml(d.compensationNotes) + '</textarea></div>' +
      '<div class="field"><label for="co-benefits">Benefits notes</label>' +
        '<textarea id="co-benefits">' + escapeHtml(d.benefitsNotes) + '</textarea></div>' +
      '<div class="field"><label for="co-culture">Culture notes</label>' +
        '<textarea id="co-culture">' + escapeHtml(d.cultureNotes) + '</textarea></div>' +
      '<div class="field"><label for="co-notes">General notes &mdash; contacts, referrals, follow-ups</label>' +
        '<textarea id="co-notes">' + escapeHtml(d.notes) + '</textarea></div>' +
      '<div class="field"><label for="co-tags">Tags (comma separated)</label>' +
        '<input type="text" id="co-tags" value="' + attr(d.tags) + '" list="tag-list"></div>' +
      '<div class="check-row">' +
        '<label><input type="checkbox" id="co-favorite"' + (d.favorite ? ' checked' : '') + '> Favourite</label>' +
        '<label><input type="checkbox" id="co-watch"' + (d.watch ? ' checked' : '') + '> Watch for openings</label>' +
      '</div>' +
      '<h4>Custom fields</h4>' +
      '<p class="hint">Employer-specific facts a case file should not have to repeat &mdash; a pay grade scheme, ' +
        'a requisition format, an internal recruiter.</p>' +
      customFieldsEditorHtml(d.fields, 'company') +
      (isEdit
        ? '<h4>Case files at this employer</h4>' + (cases.length
            ? '<div class="co-cases">' + cases.map(function (c) {
                return '<button class="icon-btn" data-action="goto-case" data-id="' + attr(c.id) + '">' +
                  escapeHtml(c.title) + ' &#8594;</button>';
              }).join('') + '</div>'
            : '<p class="hint">No case files point at this employer yet.</p>')
        : '') +
      '<div id="co-error" class="error-text" style="display:none;"></div>' +
      '<div class="form-actions">' +
        '<button class="btn ghost small" data-action="company-cancel">' + (isEdit ? 'Back to employers' : 'Cancel') + '</button>' +
        '<button class="btn small" data-action="company-save">' + (isEdit ? 'Save changes' : 'Add employer') + '</button>' +
      '</div>';
  }

  function renderCompanyPanel() {
    $('company-panel').style.display = 'block';
    if (ui.companyDraft) renderCompanyForm(); else renderCompanyList();
  }

  function openCompany(id) {
    var co = id ? Store.findCompany(id) : null;
    if (id && !co) return;
    if (ui.panel !== 'company') closePanels();
    ui.panel = 'company';
    ui.editingCompanyId = co ? co.id : null;
    ui.companyDraft = co ? companyFromRecord(co) : blankCompany();
    renderCompanyPanel();
    $('company-panel').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function saveCompanyForm() {
    readCompanyForm();
    var d = ui.companyDraft;
    var err = $('co-error');
    if (!d.name.trim()) {
      err.textContent = 'Give the employer a name first.';
      err.style.display = 'block';
      return;
    }
    try {
      Store.upsertCompany({
        name: d.name,
        aliases: splitList(d.aliases),
        industry: d.industry,
        subIndustry: d.subIndustry,
        website: d.website,
        careersUrl: d.careersUrl,
        headquarters: d.headquarters,
        locations: splitList(d.locations),
        description: d.description,
        size: d.size,
        companyType: d.companyType,
        notes: d.notes,
        cultureNotes: d.cultureNotes,
        benefitsNotes: d.benefitsNotes,
        compensationNotes: d.compensationNotes,
        hiringNotes: d.hiringNotes,
        tags: splitList(d.tags),
        fields: d.fields.filter(function (f) { return f.label.trim(); }),
        favorite: d.favorite,
        watch: d.watch
      }, ui.editingCompanyId);
    } catch (e) {
      err.textContent = e.message;
      err.style.display = 'block';
      return;
    }
    ui.companyDraft = null;
    ui.editingCompanyId = null;
    renderCompanyPanel();
  }

  /* ---------- resume panel ---------- */

  function renderResumePanel() {
    var resume = Store.getResume();
    var usage = Store.resumeUsage();
    var panel = $('resume-panel');
    panel.style.display = 'block';

    var grouped = Store.RESUME_KINDS.map(function (kind) {
      var items = resume.items.filter(function (it) { return it.kind === kind; });
      if (!items.length) return '';
      return '<div class="resume-group-title">' + escapeHtml(Store.RESUME_KIND_LABEL[kind]) + '</div>' +
        items.map(function (it) {
          var used = usage[it.id] || 0;
          return '<div class="resume-item" data-id="' + attr(it.id) + '">' +
            '<div>' +
              '<div class="ri-label">' + escapeHtml(it.label) +
                (it.status ? ' <span class="ri-kind">&middot; ' + escapeHtml(Store.CERT_STATUS_LABEL[it.status]) + '</span>' : '') +
              '</div>' +
              (it.detail ? '<div class="ri-detail">' + escapeHtml(it.detail) + '</div>' : '') +
            '</div>' +
            '<div style="text-align:right;flex:0 0 auto;">' +
              '<div class="ri-used">' + (used ? escapeHtml(plural(used, 'citation', 'citations')) : '<span class="uncited">uncited</span>') + '</div>' +
              '<button class="icon-btn" data-action="resume-remove" data-id="' + attr(it.id) + '">Remove</button>' +
            '</div>' +
          '</div>';
        }).join('');
    }).join('');

    panel.innerHTML =
      '<h3>Resume</h3>' +
      '<p class="hint">Fit points on a case file cite these lines directly, so every claim of fit points at something real. ' +
        'Removing a line clears the citations that referenced it.</p>' +
      '<div class="field-row">' +
        '<div class="field"><label for="rz-name">Name</label>' +
          '<input type="text" id="rz-name" value="' + attr(resume.name) + '"></div>' +
        '<div class="field"><label for="rz-headline">Headline</label>' +
          '<input type="text" id="rz-headline" value="' + attr(resume.headline) + '"></div>' +
      '</div>' +
      (grouped || '<p class="hint">No resume lines yet.</p>') +
      '<h4>Add a line</h4>' +
      '<div class="field-row-3">' +
        '<div class="field"><label for="rz-kind">Kind</label>' +
          selectHtml('rz-kind', Store.RESUME_KINDS.map(function (k) {
            return { value: k, label: Store.RESUME_KIND_LABEL[k] };
          }), 'skill') + '</div>' +
        '<div class="field"><label for="rz-label">Label</label>' +
          '<input type="text" id="rz-label" placeholder="e.g. CAMS certification"></div>' +
        '<div class="field"><label for="rz-status">If a certification</label>' +
          selectHtml('rz-status', Store.CERT_STATUSES.map(function (s) {
            return { value: s, label: Store.CERT_STATUS_LABEL[s] };
          }), 'held') + '</div>' +
      '</div>' +
      '<div class="field"><label for="rz-detail">Detail</label>' +
        '<input type="text" id="rz-detail" placeholder="What it actually covers"></div>' +
      '<div id="rz-error" class="error-text" style="display:none;"></div>' +
      '<div class="form-actions">' +
        '<button class="btn ghost small" data-action="resume-add">Add line</button>' +
      '</div>' +
      '<div class="form-actions">' +
        '<button class="btn ghost small" data-action="resume-close">Close</button>' +
        '<button class="btn small" data-action="resume-save">Save resume</button>' +
      '</div>';
  }

  function readResumeHeader() {
    var resume = Store.getResume();
    return {
      name: $('rz-name') ? $('rz-name').value : resume.name,
      headline: $('rz-headline') ? $('rz-headline').value : resume.headline,
      items: resume.items
    };
  }

  /* ---------- sync panel ---------- */

  function renderSyncStatus() {
    var s = Store.sync;
    var cls = 'off', text = 'Local only — this browser';
    if (s.status === 'idle') {
      cls = 'ok';
      text = 'Synced ' + relativeTime(s.lastSyncedAt) + (s.dirty ? ' · unsent changes' : '');
      if (s.dirty) cls = 'pending';
    } else if (s.status === 'syncing') {
      cls = 'pending'; text = s.message || 'Syncing…';
    } else if (s.status === 'error') {
      cls = 'error'; text = s.message || 'Sync error';
    } else if (s.status === 'conflict') {
      cls = 'error'; text = 'Sync conflict';
    }
    $('sync-status').innerHTML = '<span class="sync-dot ' + cls + '"></span>' + escapeHtml(text);
  }

  function renderConflictBanner() {
    var s = Store.sync;
    var box = $('conflict-banner');
    if (s.status !== 'conflict') {
      box.style.display = 'none';
      box.innerHTML = '';
      return;
    }
    var server = s.serverDoc;
    box.style.display = 'block';
    box.innerHTML =
      '<b>Sync conflict.</b> This device and the synced copy have both changed since they last agreed. ' +
      'Nothing has been overwritten yet.<br>' +
      'This device: ' + escapeHtml(plural(Store.getCases().length, 'case file', 'case files')) +
        ', last edited ' + escapeHtml(relativeTime(Store.getDoc().updatedAt)) + '.<br>' +
      'Synced copy: ' + escapeHtml(plural(server ? server.cases.length : 0, 'case file', 'case files')) +
        ', last edited ' + escapeHtml(relativeTime(server ? server.updatedAt : null)) + '.' +
      '<div class="banner-actions">' +
        '<button class="btn small" data-action="conflict-local">Keep this device’s copy</button>' +
        '<button class="btn ghost small" data-action="conflict-server">Take the synced copy</button>' +
      '</div>';
  }

  /* Connecting a device is the one moment where the two possible meanings of an
     empty response — "first device" and "you mistyped the key" — have to be told
     apart, so ask instead of assuming. Assuming "first device" would silently
     start a second silo that reports itself as synced. */
  function connectSync() {
    Store.probe().then(function (result) {
      if (result.state === 'empty') {
        var count = Store.getCases().length;
        var upload = confirm(
          'Nothing is stored under this key yet.\n\n' +
          'If this is your first device, that is expected.\n' +
          'If you meant to join a sync you already set up, the key is probably mistyped.\n\n' +
          'OK = upload this device’s ' + count + ' case files as the starting copy\n' +
          'Cancel = disconnect, so you can check the key');
        if (!upload) {
          Store.disconnectSync();
          renderSyncPanel();
          return;
        }
        Store.push(true).then(renderSyncPanel);
        return;
      }

      if (result.state === 'found') {
        var takeServer = confirm(
          'This key already holds a synced copy: ' + result.doc.cases.length + ' case files, ' +
          'last edited ' + relativeTime(result.doc.updatedAt) + '.\n\n' +
          'OK = use the synced copy here (replaces this device’s ' + Store.getCases().length + ' case files)\n' +
          'Cancel = keep this device’s copy and overwrite the synced one');
        if (takeServer) {
          Store.adoptServer(result.doc);
          renderSyncPanel();
        } else {
          Store.push(true).then(renderSyncPanel);
        }
        return;
      }

      // unauthorized / unreachable / error — the status line already says which.
      renderSyncPanel();
    });
  }

  function renderSyncPanel() {
    var s = Store.sync;
    var panel = $('sync-panel');
    panel.style.display = 'block';
    panel.innerHTML =
      '<h3>Cross-device sync</h3>' +
      '<p class="hint">Your data lives on a Cloudflare Worker you deploy yourself, addressed by a secret key ' +
        'rather than an account. Paste the same endpoint and key on every device you use. ' +
        'The key is the only credential &mdash; anyone holding it can read and write this data, and losing it ' +
        'means losing access to the synced copy. See <code>worker/README.md</code> for the one-time setup.</p>' +
      '<div class="field"><label for="sy-url">Endpoint</label>' +
        '<input type="text" id="sy-url" value="' + attr(s.url) + '" placeholder="https://career-case-files.<you>.workers.dev"></div>' +
      '<div class="field"><label for="sy-key">Secret key</label>' +
        '<input type="text" id="sy-key" value="' + attr(s.key) + '" placeholder="48 hex characters" autocomplete="off" spellcheck="false"></div>' +
      '<div class="form-actions">' +
        '<button class="btn ghost small" data-action="sync-generate">Generate a key</button>' +
      '</div>' +
      '<div id="sy-error" class="error-text" style="display:none;"></div>' +
      '<div class="form-actions">' +
        '<button class="btn ghost small" data-action="sync-close">Close</button>' +
        (Store.syncEnabled()
          ? '<button class="btn ghost small" data-action="sync-disconnect">Disconnect</button>' +
            '<button class="btn ghost small" data-action="sync-pull">Pull now</button>' +
            '<button class="btn small" data-action="sync-push">Push now</button>'
          : '') +
        '<button class="btn small" data-action="sync-connect">' +
          (Store.syncEnabled() ? 'Update connection' : 'Connect') + '</button>' +
      '</div>';
  }

  /* ---------- profile panel ---------- */

  function renderProfilePanel() {
    var p = Store.getProfile();
    var panel = $('profile-panel');
    panel.style.display = 'block';
    panel.innerHTML =
      '<h3>Board settings</h3>' +
      '<div class="field"><label for="pf-title">Board title</label>' +
        '<input type="text" id="pf-title" value="' + attr(p.title) + '"></div>' +
      '<div class="field"><label for="pf-goal">Goal line</label>' +
        '<input type="text" id="pf-goal" value="' + attr(p.goal) + '" placeholder="e.g. Target: $200k+ within 10 years"></div>' +
      '<div class="form-actions">' +
        '<button class="btn ghost small" data-action="profile-close">Cancel</button>' +
        '<button class="btn small" data-action="profile-save">Save</button>' +
      '</div>';
  }

  /* ---------- panels ---------- */

  var PANEL_NODE = {
    'case': 'form-panel',
    company: 'company-panel',
    resume: 'resume-panel',
    sync: 'sync-panel',
    profile: 'profile-panel'
  };

  function closePanels() {
    Object.keys(PANEL_NODE).forEach(function (name) {
      var node = $(PANEL_NODE[name]);
      node.style.display = 'none';
      node.innerHTML = '';
    });
    ui.panel = null;
    ui.editingCaseId = null;
    ui.caseDraft = null;
    ui.editingCompanyId = null;
    ui.companyDraft = null;
  }

  function openPanel(name) {
    var wasOpen = ui.panel === name;
    closePanels();
    if (wasOpen) return;
    ui.panel = name;
    if (name === 'company') renderCompanyPanel();
    if (name === 'resume') renderResumePanel();
    if (name === 'sync') renderSyncPanel();
    if (name === 'profile') renderProfilePanel();
    $(PANEL_NODE[name]).scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  /* ---------- printing ---------- */

  function withDetailsOpen(fn) {
    var all = [].slice.call(document.querySelectorAll('.card details'));
    var previously = all.map(function (d) { return d.open; });
    all.forEach(function (d) { d.open = true; });
    try {
      fn();
    } finally {
      all.forEach(function (d, i) { d.open = previously[i]; });
    }
  }

  function printBoard() {
    document.body.classList.remove('print-one');
    withDetailsOpen(function () { window.print(); });
  }

  function printCase(id) {
    var card = document.querySelector('.card[data-id="' + id.replace(/"/g, '\\"') + '"]');
    if (!card) return;
    document.querySelectorAll('.print-target').forEach(function (n) { n.classList.remove('print-target'); });
    card.classList.add('print-target');
    document.body.classList.add('print-one');
    withDetailsOpen(function () { window.print(); });
    document.body.classList.remove('print-one');
    card.classList.remove('print-target');
  }

  /* ---------- export / import ---------- */

  function exportFile() {
    var data = JSON.stringify(Store.exportDoc(), null, 2);
    var blob = new Blob([data], { type: 'application/json' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = 'career-case-files-' + today() + '.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  function importFile() {
    var input = document.createElement('input');
    input.type = 'file';
    input.accept = 'application/json,.json';
    input.addEventListener('change', function () {
      var file = input.files && input.files[0];
      if (!file) return;
      var reader = new FileReader();
      reader.onload = function () {
        var parsed;
        try {
          parsed = JSON.parse(String(reader.result));
        } catch (e) {
          alert('That file is not valid JSON.');
          return;
        }
        var count = Array.isArray(parsed.cases) ? parsed.cases.length : 0;
        var replace = confirm(
          'Import ' + count + ' case files.\n\n' +
          'OK  = replace everything on this board with the file\n' +
          'Cancel = merge, keeping what is already here');
        Store.importDoc(parsed, replace ? 'replace' : 'merge');
      };
      reader.readAsText(file);
    });
    input.click();
  }

  /* ---------- events ---------- */

  function gotoCase(id) {
    if (ui.tone !== 'all' || ui.stage !== 'all' || ui.company !== 'all' || ui.industry !== 'all' || ui.q) {
      ui.tone = 'all'; ui.stage = 'all'; ui.company = 'all'; ui.industry = 'all'; ui.q = '';
      $('f-search').value = '';
      document.querySelectorAll('#filters .chip').forEach(function (c) {
        c.classList.toggle('active', c.dataset.filter === 'all');
      });
      renderBoard();
    }
    setTimeout(function () {
      var node = document.querySelector('.card[data-id="' + id.replace(/"/g, '\\"') + '"]');
      if (!node) {
        alert('That case file is not on the board any more.');
        return;
      }
      node.scrollIntoView({ behavior: 'smooth', block: 'start' });
      node.style.outline = '2px solid var(--ink)';
      setTimeout(function () { node.style.outline = ''; }, 1500);
    }, 50);
  }

  var actions = {
    'goto-case': function (t) { gotoCase(t.dataset.id); },

    'add-case': function () { openCaseForm(null); },
    'case-edit': function (t) { openCaseForm(t.dataset.id); },
    'case-cancel': function () { closePanels(); },
    'case-save': function () { saveCaseForm(); },
    'case-print': function (t) { printCase(t.dataset.id); },
    'case-delete': function (t) {
      var c = Store.findCase(t.dataset.id);
      if (!c) return;
      if (!confirm('Delete the case file for ' + c.title + (c.company ? ' at ' + c.company : '') + '? This cannot be undone.')) return;
      Store.deleteCase(t.dataset.id);
    },

    'companies-open': function () { openPanel('company'); },
    'company-close': function () { closePanels(); },
    'company-open': function (t) { openCompany(t.dataset.id); },
    'company-edit': function (t) { openCompany(t.dataset.id); },
    'company-new': function () {
      ui.editingCompanyId = null;
      ui.companyDraft = blankCompany();
      renderCompanyPanel();
    },
    'company-cancel': function () {
      ui.editingCompanyId = null;
      ui.companyDraft = null;
      renderCompanyPanel();
    },
    'company-save': function () { saveCompanyForm(); },
    'company-delete': function (t) {
      var co = Store.findCompany(t.dataset.id);
      if (!co) return;
      var n = Store.casesForCompany(co.id).length;
      if (!confirm('Delete the employer record for ' + co.name + '?\n\n' +
        'The research on this record is lost. ' +
        (n ? 'Its ' + plural(n, 'case file', 'case files') + ' stay on the board and keep the name “' +
             co.name + '” — they simply stop being linked.'
           : 'No case files point at it.'))) return;
      Store.deleteCompany(co.id);
      ui.editingCompanyId = null;
      ui.companyDraft = null;
      renderCompanyPanel();
    },
    'company-field-add': function () {
      readCompanyForm();
      ui.companyDraft.fields.push(blankField());
      renderCompanyForm();
    },
    'company-field-remove': function (t) {
      readCompanyForm();
      ui.companyDraft.fields.splice(Number(t.dataset.index), 1);
      renderCompanyForm();
    },

    'case-field-add': function () {
      readCaseForm();
      ui.caseDraft.fields.push(blankField());
      renderCaseForm();
      var rows = document.querySelectorAll('#case-fields .cf-label');
      if (rows.length) rows[rows.length - 1].focus();
    },
    'case-field-remove': function (t) {
      readCaseForm();
      ui.caseDraft.fields.splice(Number(t.dataset.index), 1);
      renderCaseForm();
    },
    'case-section-add': function () {
      readCaseForm();
      ui.caseDraft.sections.push(blankSection());
      renderCaseForm();
      var rows = document.querySelectorAll('#case-sections .cs-title');
      if (rows.length) rows[rows.length - 1].focus();
    },
    'case-section-remove': function (t) {
      readCaseForm();
      ui.caseDraft.sections.splice(Number(t.dataset.index), 1);
      renderCaseForm();
    },

    'fit-add': function () {
      readCaseForm();
      ui.caseDraft.fit.push({ text: '', refs: [] });
      renderCaseForm();
      var rows = document.querySelectorAll('.fit-row .fit-text');
      if (rows.length) rows[rows.length - 1].focus();
    },
    'fit-remove': function (t) {
      readCaseForm();
      ui.caseDraft.fit.splice(Number(t.dataset.index), 1);
      if (!ui.caseDraft.fit.length) ui.caseDraft.fit.push({ text: '', refs: [] });
      renderCaseForm();
    },

    'stage-add': function () {
      var title = $('ca-stage-title').value.trim();
      if (!title) return arcError('Enter a stage title first.');
      arcError('');
      ui.arcDraft.name = $('ca-name').value;
      ui.arcDraft.stages.push({
        timeframe: $('ca-stage-timeframe').value.trim() || ('Stage ' + (ui.arcDraft.stages.length + 1)),
        title: title,
        company: $('ca-stage-company').value.trim(),
        comp: $('ca-stage-comp').value.trim(),
        desc: $('ca-stage-desc').value.trim(),
        linkedCase: $('ca-stage-case').value || null
      });
      renderArcBuilder();
    },
    'stage-remove': function (t) {
      ui.arcDraft.name = $('ca-name').value;
      ui.arcDraft.stages.splice(Number(t.dataset.index), 1);
      renderArcBuilder();
    },
    'stage-up': function (t) {
      var i = Number(t.dataset.index);
      ui.arcDraft.name = $('ca-name').value;
      var s = ui.arcDraft.stages;
      var tmp = s[i - 1]; s[i - 1] = s[i]; s[i] = tmp;
      renderArcBuilder();
    },
    'arc-save': function () {
      var name = $('ca-name').value.trim();
      if (!name) return arcError('Name this arc first.');
      if (!ui.arcDraft.stages.length) return arcError('Add at least one stage.');
      arcError('');
      Store.upsertArc({ name: name, stages: ui.arcDraft.stages }, ui.editingArcId);
      ui.arcDraft = { name: '', stages: [] };
      ui.editingArcId = null;
      renderArcs();
    },
    'arc-cancel': function () {
      ui.arcDraft = { name: '', stages: [] };
      ui.editingArcId = null;
      renderArcBuilder();
    },
    'arc-edit': function (t) {
      var arc = Store.findArc(t.dataset.id);
      if (!arc) return;
      ui.editingArcId = arc.id;
      ui.arcDraft = { name: arc.name, stages: arc.stages.map(function (s) { return Object.assign({}, s); }) };
      ui.arcTab = 'custom';
      renderArcTabs();
      renderArcs();
      $('custom-arc-form-wrap').scrollIntoView({ behavior: 'smooth', block: 'start' });
    },
    'arc-copy': function (t) {
      var arc = Store.findArc(t.dataset.id);
      if (!arc) return;
      ui.editingArcId = null;
      ui.arcDraft = {
        name: arc.name + (arc.template ? ' (my version)' : ' (copy)'),
        stages: arc.stages.map(function (s) { return Object.assign({}, s); })
      };
      ui.arcTab = 'custom';
      renderArcTabs();
      renderArcs();
      $('custom-arc-form-wrap').scrollIntoView({ behavior: 'smooth', block: 'start' });
    },
    'arc-delete': function (t) {
      var arc = Store.findArc(t.dataset.id);
      if (!arc) return;
      if (!confirm('Delete the arc "' + arc.name + '"? This cannot be undone.')) return;
      Store.deleteArc(arc.id);
    },

    'resume-open': function () { openPanel('resume'); },
    'resume-close': function () { closePanels(); },
    'resume-add': function () {
      var label = $('rz-label').value.trim();
      var err = $('rz-error');
      if (!label) {
        err.textContent = 'Give the line a label first.';
        err.style.display = 'block';
        return;
      }
      err.style.display = 'none';
      var kind = $('rz-kind').value;
      var next = readResumeHeader();
      next.items = next.items.concat([{
        kind: kind,
        label: label,
        detail: $('rz-detail').value.trim(),
        status: kind === 'certification' ? $('rz-status').value : ''
      }]);
      Store.saveResume(next);
      renderResumePanel();
    },
    'resume-remove': function (t) {
      var next = readResumeHeader();
      next.items = next.items.filter(function (it) { return it.id !== t.dataset.id; });
      Store.saveResume(next);
      renderResumePanel();
    },
    'resume-save': function () {
      Store.saveResume(readResumeHeader());
      closePanels();
    },

    'sync-open': function () { openPanel('sync'); },
    'sync-close': function () { closePanels(); },
    'sync-generate': function () { $('sy-key').value = Store.randomKey(); },
    'sync-connect': function () {
      var err = $('sy-error');
      try {
        Store.configureSync($('sy-url').value, $('sy-key').value);
      } catch (e) {
        err.textContent = e.message;
        err.style.display = 'block';
        return;
      }
      err.style.display = 'none';
      connectSync();
    },
    'sync-pull': function () { Store.pull(); },
    'sync-push': function () { Store.push(); },
    'sync-disconnect': function () {
      if (!confirm('Disconnect sync on this device? The data already synced stays on the server, and this device keeps its own copy.')) return;
      Store.disconnectSync();
      renderSyncPanel();
    },
    'conflict-local': function () { Store.resolveConflict('local'); },
    'conflict-server': function () { Store.resolveConflict('server'); },

    'profile-open': function () { openPanel('profile'); },
    'profile-close': function () { closePanels(); },
    'profile-save': function () {
      Store.saveProfile({ title: $('pf-title').value, goal: $('pf-goal').value });
      closePanels();
    },

    'print-board': function () { printBoard(); },
    'export': function () { exportFile(); },
    'import': function () { importFile(); },
    'restore-templates': function () {
      var added = Store.restoreTemplates();
      alert(added ? 'Restored ' + added + ' template case files and arcs.' : 'Nothing to restore — all templates are already on the board.');
    },
    'reset': function () {
      if (!confirm('Reset everything back to the templates? This clears every case file, arc and resume line you have added or edited on this device.')) return;
      Store.resetAll();
    }
  };

  function renderArcTabs() {
    document.querySelectorAll('#arc-tabs .chip').forEach(function (c) {
      c.classList.toggle('active', c.dataset.arctab === ui.arcTab);
    });
  }

  function wireEvents() {
    document.addEventListener('click', function (e) {
      var target = e.target.closest('[data-action]');
      if (!target) return;
      var fn = actions[target.dataset.action];
      if (!fn) return;
      e.preventDefault();
      fn(target);
    });

    document.addEventListener('change', function (e) {
      var target = e.target.closest('[data-change]');
      if (!target) return;
      // Changing a field's type swaps the input control, so the form re-renders.
      if (target.dataset.change === 'cf-type') {
        if (target.dataset.owner === 'company') {
          readCompanyForm();
          renderCompanyForm();
        } else {
          readCaseForm();
          renderCaseForm();
        }
        return;
      }
      if (target.dataset.change === 'case-stage') {
        var id = target.dataset.id;
        var c = Store.findCase(id);
        if (!c) return;
        var stage = target.value;
        // First move into "applied" stamps today unless a date is already set.
        if (stage === 'applied' && !c.dates.applied) {
          Store.setCaseStage(id, stage, 'applied', today());
        } else {
          Store.setCaseStage(id, stage);
        }
      }
    });

    $('arc-tabs').addEventListener('click', function (e) {
      var btn = e.target.closest('.chip');
      if (!btn) return;
      ui.arcTab = btn.dataset.arctab;
      renderArcTabs();
      renderArcs();
    });

    $('filters').addEventListener('click', function (e) {
      var btn = e.target.closest('.chip');
      if (!btn) return;
      ui.tone = btn.dataset.filter;
      document.querySelectorAll('#filters .chip').forEach(function (c) {
        c.classList.toggle('active', c === btn);
      });
      renderBoard();
    });

    var searchTimer = null;
    $('f-search').addEventListener('input', function (e) {
      ui.q = e.target.value;
      if (searchTimer) clearTimeout(searchTimer);
      searchTimer = setTimeout(renderBoard, 120);
    });

    $('f-company').addEventListener('change', function (e) { ui.company = e.target.value; renderBoard(); });
    $('f-industry').addEventListener('change', function (e) { ui.industry = e.target.value; renderBoard(); });
    $('f-stage').addEventListener('change', function (e) { ui.stage = e.target.value; renderBoard(); });

    window.addEventListener('beforeunload', function () {
      // Nothing to do beyond letting a pending debounced push fire on the next load.
    });
  }

  /* ---------- boot ---------- */

  function renderAll() {
    renderChrome();
    renderArcs();
    renderBoard();
  }

  function init() {
    Store.load();

    $('industry-list').innerHTML = Store.INDUSTRIES.map(function (x) {
      return '<option value="' + attr(x) + '"></option>';
    }).join('');

    wireEvents();
    renderArcTabs();
    renderAll();

    Store.onChange(function () {
      renderChrome();
      renderArcs();
      renderBoard();
      if (ui.panel === 'resume' && $('resume-panel').style.display === 'block') {
        // The resume panel owns unsaved header text; leave it alone.
      }
    });

    if (Store.syncEnabled()) Store.pull();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
