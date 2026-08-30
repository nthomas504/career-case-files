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
    panel: null,            // 'case' | 'resume' | 'sync' | 'profile' | null
    editingCaseId: null,
    caseDraft: null,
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
    return '<select id="' + id + '"' + (extra || '') + '>' + options.map(function (o) {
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
    renderSyncStatus();
    renderConflictBanner();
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
    if (c.company) bits.push(escapeHtml(c.company));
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
      datesLineHtml(c) +
      '<details open><summary>Overview<span class="chev">&#9660;</span></summary>' +
        '<div class="section-body"><p>' + escapeHtml(c.overview) + '</p></div></details>' +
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
      '<details><summary>Verdict<span class="chev">&#9660;</span></summary>' +
        '<div class="section-body"><p>' + escapeHtml(c.verdict) + '</p></div></details>' +
      (c.sourceUrl
        ? '<p class="source-link"><a href="' + attr(c.sourceUrl) + '" target="_blank" rel="noopener noreferrer">Original posting &#8599;</a></p>'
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

    $('company-list').innerHTML = Store.companies().map(function (x) {
      return '<option value="' + attr(x) + '"></option>';
    }).join('');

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
      id: null, title: '', company: '', industry: '', location: '', sourceUrl: '',
      subtitle: '', tone: 'target', stamp: '', stage: 'researching', licenses: '',
      overview: '', fit: [{ text: '', refs: [] }], gaps: '', verdict: '', notes: '',
      dates: { researched: today(), applied: '', lastContact: '' }
    };
  }

  function caseFromRecord(c) {
    return {
      id: c.id, title: c.title, company: c.company, industry: c.industry,
      location: c.location, sourceUrl: c.sourceUrl, subtitle: c.subtitle,
      tone: c.tone, stamp: c.stamp, stage: c.stage, licenses: c.licenses,
      overview: c.overview,
      fit: c.fit.length ? c.fit.map(function (f) { return { text: f.text, refs: f.refs.slice() }; })
                        : [{ text: '', refs: [] }],
      gaps: c.gaps.join('\n'), verdict: c.verdict, notes: c.notes,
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

    Store.upsertCase({
      title: d.title,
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
      dates: d.dates
    }, ui.editingCaseId);

    closePanels();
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

  function closePanels() {
    ['form-panel', 'resume-panel', 'sync-panel', 'profile-panel'].forEach(function (id) {
      $(id).style.display = 'none';
      $(id).innerHTML = '';
    });
    ui.panel = null;
    ui.editingCaseId = null;
    ui.caseDraft = null;
  }

  function openPanel(name) {
    var wasOpen = ui.panel === name;
    closePanels();
    if (wasOpen) return;
    ui.panel = name;
    if (name === 'resume') renderResumePanel();
    if (name === 'sync') renderSyncPanel();
    if (name === 'profile') renderProfilePanel();
    var node = $(name === 'resume' ? 'resume-panel' : name === 'sync' ? 'sync-panel' : 'profile-panel');
    node.scrollIntoView({ behavior: 'smooth', block: 'start' });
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
