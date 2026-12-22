// Dashboard controller: side-bar filters, KPIs, charts, monitoring details.
(function () {
  const { config: cfg, STATUS, dataSource, charts } = window.FOD;
  const { esc, fmt, pct, icon } = charts;

  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const MONTHS_FULL = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  const QUARTER_LABEL = ["1st quarter (Jan–Mar)", "2nd quarter (Apr–Jun)", "3rd quarter (Jul–Sep)", "4th quarter (Oct–Dec)"];

  // ---------- Completion levels ----------
  const LEVELS = cfg.levels;
  const levelMeta = Object.fromEntries(LEVELS.map((l, i) => [l.key, { ...l, order: i }]));
  const SEGS = LEVELS.map((l) => ({ key: l.key, label: `${l.name} (${l.english})`, color: l.color }));

  // ---------- Settings: config.js defaults, overridden by what an admin saved on this computer ----------
  const SETTINGS_KEY = "fod-settings";
  const DEFAULT_SETTINGS = {
    hiddenPrograms: [],
    hiddenProvinces: [],
    showNoTarget: true,
    countedLevels: ["done", "nearly", "partial"],
    autoRefreshMinutes: 10,
    pageSize: 50,
    defaultView: "table",
    ...(cfg.settings || {}),
  };
  function loadSettings() {
    try {
      return { ...DEFAULT_SETTINGS, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}") };
    } catch (_) {
      return { ...DEFAULT_SETTINGS };
    }
  }
  let settings = loadSettings();
  const isCounted = (k) => k !== STATUS.NO_TARGET && settings.countedLevels.includes(k);
  // "Nakdeng, Makmakdeng or Daan makdeng (50% or more of target)" — follows the setting.
  function countedText() {
    const names = LEVELS.filter((l) => isCounted(l.key)).map((l) => l.name);
    const list = names.length > 1 ? names.slice(0, -1).join(", ") + " or " + names[names.length - 1] : names[0] || "—";
    const std = ["done", "nearly", "partial"];
    const isStd = settings.countedLevels.length === 3 && std.every((k) => settings.countedLevels.includes(k));
    return list + (isStd ? " (50% or more of target)" : "");
  }
  const levelText = (k) => (levelMeta[k] ? `${levelMeta[k].name} · ${levelMeta[k].english}` : k);

  // Completion rate = lines at 50% or more of target ÷ lines with a target.
  function rateOf(counts) {
    const total = Object.values(counts).reduce((n, v) => n + v, 0);
    const withTarget = total - (counts[STATUS.NO_TARGET] || 0);
    const done = LEVELS.filter((l) => isCounted(l.key)).reduce((n, l) => n + (counts[l.key] || 0), 0);
    return { rate: withTarget ? done / withTarget : null, done, withTarget, total };
  }
  const levelCounts = (rows) => {
    const c = Object.fromEntries(LEVELS.map((l) => [l.key, 0]));
    rows.forEach((r) => c[r.status]++);
    return c;
  };

  // ---------- Programs ----------
  const progMeta = (b) => cfg.programs[b] || { label: b, full: b, icon: "sprout" };
  const progIcon = (b, cls) => icon(progMeta(b).icon, cls);

  // ---------- Filters ----------
  const FILTERS = [
    { key: "banner", label: "Program", display: (v) => progMeta(v).label },
    { key: "mfo", label: "MFO", dependsOn: "banner" },
    { key: "province", label: "Province" },
    { key: "municipality", label: "Municipality", dependsOn: "province" },
    { key: "status", label: "Level", display: (v) => levelMeta[v]?.name || v },
  ];
  const MULTI = new Set(["banner"]); // filters that take several values (checkboxes)
  const filterDef = Object.fromEntries(FILTERS.map((f) => [f.key, f]));
  const display = (key, v) => (filterDef[key]?.display ? filterDef[key].display(v) : v);

  // ---------- Table columns ----------
  const COLUMNS = [
    { key: "activity", label: "Activity" },
    { key: "banner", label: "Program" },
    { key: "status", label: "Level" },
    { key: "percent", label: "% of target", num: true },
    { key: "target", label: "Target", num: true },
    { key: "accomplished", label: "Accomplished", num: true },
    { key: "unit", label: "Unit" },
    { key: "location", label: "Location" },
    { key: "mfo", label: "MFO" },
    { key: "targetAmount", label: "Amount, ₱ (target)", num: true },
    { key: "accomplishedAmount", label: "Amount, ₱ (acc.)", num: true },
    { key: "beneficiaries", label: "Beneficiaries", num: true },
    { key: "entryCount", label: "Sheet rows", num: true },
  ];

  const state = {
    records: [],
    lines: [],
    period: "", // "" = whole year, "Q1".."Q4", "M1".."M12"
    filters: Object.fromEntries(FILTERS.map((f) => [f.key, MULTI.has(f.key) ? [] : ""])),
    q: "",
    sort: { key: "percent", dir: -1 },
    page: 0,
    view: ["table", "cards"].includes(localStorage.getItem("fod-view")) ? localStorage.getItem("fod-view") : settings.defaultView,
    fetchedAt: null,
    fromCache: false,
    openGroups: new Set(),
    openLines: new Set(),
    monthUnit: "",
  };

  const $ = (sel) => document.querySelector(sel);
  const sum = (rows, k) => rows.reduce((n, r) => n + (r[k] || 0), 0);
  const peso = (n) => "₱" + Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const amt = (n) => (n ? n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "—");

  // ---------- Loading ----------
  let loading = false;
  let lastLoaded = 0;

  // auto = true for the timed background refresh: keeps expanded rows and never
  // replaces the dashboard with an error.
  async function refresh({ auto = false } = {}) {
    if (loading) return;
    loading = true;
    const btn = $("#refresh");
    btn.disabled = true;
    btn.textContent = "Refreshing…";
    try {
      const res = await dataSource.load();
      lastLoaded = Date.now();
      state.records = res.records;
      if (!auto) {
        state.openGroups = new Set();
        state.openLines = new Set();
      }
      rebuildLines();
      state.fetchedAt = res.fetchedAt;
      state.fromCache = res.fromCache;
      showUpdated();
      const msg = $("#message");
      if (res.fromCache) {
        msg.hidden = false;
        msg.textContent = "Couldn't reach the Google Sheet (" + res.error.message + "). Showing the last copy loaded on this computer.";
      } else msg.hidden = true;
      render();
    } catch (err) {
      if (auto && state.records.length) {
        const msg = $("#message");
        msg.hidden = false;
        msg.textContent = "Automatic refresh failed (" + err.message + "). Still showing data from " + $("#updated").textContent.replace(/^Updated /, "") + ".";
      } else {
        $("#main").innerHTML = `<div class="card empty">Couldn't load the monitoring sheet: ${esc(err.message)}</div>`;
      }
    } finally {
      loading = false;
      btn.disabled = false;
      btn.textContent = "Refresh data";
    }
  }

  function showUpdated() {
    if (!state.fetchedAt) return;
    const when = new Date(state.fetchedAt).toLocaleString();
    const every = settings.autoRefreshMinutes ? ` · auto-refreshes every ${settings.autoRefreshMinutes} min` : "";
    $("#updated").textContent = (state.fromCache ? "Offline copy from " : "Updated ") + when + every;
  }

  // Checks every minute, so a changed auto-refresh setting takes effect without reloading.
  function startAutoRefresh() {
    const due = () => {
      const ms = (settings.autoRefreshMinutes || 0) * 60e3;
      return ms && lastLoaded && Date.now() - lastLoaded >= ms;
    };
    setInterval(() => {
      if (!document.hidden && due()) refresh({ auto: true });
    }, 60e3);
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden && due()) refresh({ auto: true });
    });
  }

  // The period filter works on sheet rows *before* they are combined, so a quarter view
  // compares that quarter's targets with that quarter's accomplishments.
  function inPeriod(r) {
    const p = state.period;
    if (!p) return true;
    if (p[0] === "Q") return r.quarter === Number(p.slice(1));
    return r.month === Number(p.slice(1));
  }
  // Programs and provinces an admin has turned off in Settings are left out of everything.
  const included = (r) => !settings.hiddenPrograms.includes(r.banner) && !settings.hiddenProvinces.includes(r.province);
  function rebuildLines() {
    state.lines = dataSource.aggregate(state.records.filter((r) => inPeriod(r) && included(r)));
    if (!settings.showNoTarget) state.lines = state.lines.filter((l) => l.status !== STATUS.NO_TARGET);
  }

  // ---------- Filtering ----------
  function matches(r, except) {
    const f = state.filters;
    for (const def of FILTERS) {
      if (def.key === except) continue;
      const v = f[def.key];
      if (Array.isArray(v)) {
        if (v.length && !v.includes(String(r[def.key]))) return false;
      } else if (v !== "" && String(r[def.key]) !== v) return false;
    }
    return true;
  }
  function matchesQuery(r) {
    if (!state.q) return true;
    const hay = [r.activity, r.activityCode, r.mfo, r.banner, progMeta(r.banner).label, r.province, r.municipality, r.unit, levelText(r.status)]
      .join(" ")
      .toLowerCase();
    return state.q.split(/\s+/).every((t) => hay.includes(t));
  }
  const filtered = () => state.lines.filter((r) => matches(r));

  function periodLabel() {
    const p = state.period;
    if (!p) return "Whole year";
    return p[0] === "Q" ? QUARTER_LABEL[Number(p.slice(1)) - 1] : MONTHS_FULL[Number(p.slice(1)) - 1];
  }

  function setPeriod(p) {
    state.period = p;
    state.page = 0;
    rebuildLines();
    render();
  }
  // Programs can be several at once (an array; empty = all). Every other filter is one value.
  const emptyOf = (key) => (MULTI.has(key) ? [] : "");
  function setFilter(key, value) {
    state.filters[key] = value;
    FILTERS.filter((f) => f.dependsOn === key).forEach((f) => (state.filters[f.key] = emptyOf(f.key)));
    state.page = 0;
    render();
  }
  function toggleFilter(key, value) {
    const cur = state.filters[key];
    if (Array.isArray(cur)) setFilter(key, cur.includes(value) ? cur.filter((v) => v !== value) : [...cur, value]);
    else setFilter(key, cur === value ? "" : value);
  }

  function clearAll() {
    Object.keys(state.filters).forEach((k) => (state.filters[k] = emptyOf(k)));
    state.period = "";
    state.page = 0;
    rebuildLines();
    render();
  }
  function clearOne(key) {
    if (key === "period") setPeriod("");
    else setFilter(key, emptyOf(key));
  }

  // Option counts for one filter, under all the *other* active filters.
  function optionCounts(key) {
    const counts = new Map();
    for (const r of state.lines) {
      if (!matches(r, key)) continue;
      const v = r[key];
      if (v == null || v === "") continue;
      counts.set(v, (counts.get(v) || 0) + 1);
    }
    return counts;
  }

  // ---------- Side bar ----------
  function renderSidebar() {
    // Period
    const p = state.period;
    const segBtn = (val, text) => `<button type="button" data-period="${val}" aria-pressed="${p === val}">${text}</button>`;
    $("#f-period").innerHTML = segBtn("", "Year") + [1, 2, 3, 4].map((q) => segBtn("Q" + q, "Q" + q)).join("");
    $("#f-month").innerHTML =
      `<option value="">Any month</option>` +
      MONTHS_FULL.map((m, i) => `<option value="M${i + 1}"${p === "M" + (i + 1) ? " selected" : ""}>${m}</option>`).join("");

    // Program list (with crop icons and completion rate)
    const progCounts = new Map();
    for (const r of state.lines) {
      if (!matches(r, "banner")) continue;
      if (!progCounts.has(r.banner)) progCounts.set(r.banner, levelCounts([]));
      progCounts.get(r.banner)[r.status]++;
    }
    const progs = [...progCounts.entries()]
      .map(([k, c]) => ({ k, c, n: Object.values(c).reduce((a, b) => a + b, 0) }))
      .sort((a, b) => b.n - a.n);
    const selProgs = state.filters.banner;
    for (const k of selProgs) if (!progCounts.has(k)) progs.push({ k, c: levelCounts([]), n: 0 });
    $("#f-banner").innerHTML = progs
      .map(({ k, c, n }) => {
        const { rate } = rateOf(c);
        const on = selProgs.includes(k);
        return `<label class="f-item f-check${on ? " on" : ""}" title="${esc(progMeta(k).full)}">
          <input type="checkbox" data-prog value="${esc(k)}"${on ? " checked" : ""}>
          ${progIcon(k)}<span class="f-name">${esc(progMeta(k).label)}</span>
          <span class="f-meta" title="Completion rate · ${fmt(n)} activity lines">${pct(rate)}</span></label>`;
      })
      .join("");
    $("#prog-count").textContent = selProgs.length ? `${selProgs.length} selected` : "All";
    $("#prog-all").hidden = !selProgs.length;

    // Province list
    const provCounts = optionCounts("province");
    const provs = [...provCounts.keys()].sort((a, b) => a.localeCompare(b));
    if (state.filters.province && !provCounts.has(state.filters.province)) provs.push(state.filters.province);
    $("#f-province").innerHTML = provs
      .map(
        (v) => `<button type="button" class="f-item compact${state.filters.province === v ? " on" : ""}" data-f="province" data-v="${esc(v)}">
          <span class="f-name">${esc(v)}</span><span class="f-meta">${fmt(provCounts.get(v) || 0)}</span></button>`
      )
      .join("");

    // Level list
    const lvCounts = optionCounts("status");
    $("#f-status").innerHTML = LEVELS.map(
      (l) => `<button type="button" class="f-item compact${state.filters.status === l.key ? " on" : ""}" data-f="status" data-v="${l.key}"${
        lvCounts.get(l.key) || state.filters.status === l.key ? "" : " disabled"
      }>
        <span class="f-swatch" style="background:${l.color}"></span><span class="f-name">${esc(l.name)}<small>${esc(l.english)}${l.range ? " · " + l.range : ""}</small></span>
        <span class="f-meta">${fmt(lvCounts.get(l.key) || 0)}</span></button>`
    ).join("");

    // Dropdowns
    for (const key of ["mfo", "municipality"]) {
      const sel = $("#f-" + key);
      const counts = optionCounts(key);
      const values = [...counts.keys()].sort((a, b) => String(a).localeCompare(String(b)));
      const cur = state.filters[key];
      sel.classList.toggle("on", !!cur);
      sel.innerHTML =
        `<option value="">All</option>` +
        values.map((v) => `<option value="${esc(v)}"${String(v) === cur ? " selected" : ""}>${esc(v)} (${counts.get(v)})</option>`).join("") +
        (cur && !counts.has(cur) ? `<option value="${esc(cur)}" selected>${esc(cur)} (0)</option>` : "");
    }
    $("#clear-filters").disabled = !activeScope().length;
  }

  // Active selections, in display order: [{ key, label, value }]
  function activeScope() {
    const out = [];
    if (state.period) out.push({ key: "period", label: "Period", value: periodLabel() });
    for (const f of FILTERS) {
      const v = state.filters[f.key];
      if (Array.isArray(v)) {
        if (v.length) out.push({ key: f.key, label: v.length > 1 ? f.label + "s" : f.label, value: v.map((x) => display(f.key, x)).join(", ") });
      } else if (v) out.push({ key: f.key, label: f.label, value: display(f.key, v) });
    }
    return out;
  }

  // The "Showing" bar: always states what the charts and table cover.
  function renderScope() {
    const items = activeScope();
    const has = (k) => items.some((i) => i.key === k);
    const fixed = [];
    if (!has("banner")) fixed.push("All programs");
    if (!has("province")) fixed.push("All provinces");
    if (!has("period")) fixed.push("Whole year");
    const hidden = settings.hiddenPrograms.map((b) => progMeta(b).label).concat(settings.hiddenProvinces);
    if (!settings.showNoTarget) hidden.push("lines with no target");
    $("#scope").innerHTML =
      `<span class="scope-label">Showing</span>` +
      items
        .map(
          (i) =>
            `<span class="chip">${i.key === "banner" ? state.filters.banner.map((b) => progIcon(b, "ico chip-ico")).join("") : ""}<span class="k">${esc(i.label)}:</span> <b>${esc(i.value)}</b>` +
            `<button type="button" data-clear="${i.key}" aria-label="Remove ${esc(i.label)} filter" title="Remove">×</button></span>`
        )
        .join("") +
      fixed.map((t) => `<span class="chip fixed"><span class="k">${t}</span></span>`).join("") +
      (hidden.length
        ? `<span class="chip fixed hidden-chip" title="Left out by the administrator in Settings"><span class="k">Not included:</span> <b>${esc(hidden.join(", "))}</b></span>`
        : "") +
      (items.length ? `<button type="button" class="clear-all" data-clear="*">Clear all</button>` : "");

    // Short tag on every panel so a chart is never read without its filter context.
    document.querySelectorAll("[data-scope]").forEach((el) => {
      const except = el.dataset.scopeExcept;
      const tag = items
        .filter((i) => i.key !== except)
        .map((i) => i.value)
        .join(" · ");
      el.textContent = tag;
      el.title = tag ? "Filtered: " + tag : "";
    });
    $("#side-open").textContent = items.length ? `Filters (${items.length})` : "Filters";
  }

  // ---------- Aggregation helpers ----------
  function countBy(rows, key, labelFn) {
    const map = new Map();
    for (const r of rows) {
      const k = r[key];
      if (!map.has(k)) map.set(k, { key: k, label: labelFn ? labelFn(k) : k, counts: {}, total: 0 });
      const g = map.get(k);
      g.counts[r.status] = (g.counts[r.status] || 0) + 1;
      g.total++;
    }
    return [...map.values()].sort((a, b) => b.total - a.total);
  }
  const endLabel = (r) => {
    const { rate } = rateOf(r.counts);
    return `<b>${pct(rate)}</b> <span>· ${fmt(r.total)}</span>`;
  };
  const tipFooter = (r) => {
    const { rate, done, withTarget } = rateOf(r.counts);
    return `<div class="t-row t-foot"><span>Completion rate (${fmt(done)} of ${fmt(withTarget)})</span><b>${pct(rate)}</b></div>`;
  };

  // ---------- Render ----------
  function render() {
    const rows = filtered();
    renderSidebar();
    renderScope();
    // The status tiles ignore the level filter so every level stays visible; the chosen one is highlighted.
    renderKpis(state.lines.filter((r) => matches(r, "status")));
    renderKpis2(rows);

    // Each chart shows every value of its own dimension (others filtered), with the selected one highlighted.
    const barOpts = (key) => ({ activeKey: state.filters[key], onSelect: (k) => toggleFilter(key, k), endLabel, tipFooter });
    charts.stackedBars(
      $("#by-program"),
      countBy(state.lines.filter((r) => matches(r, "banner")), "banner", (k) => progMeta(k).label),
      SEGS,
      { ...barOpts("banner"), iconOf: (r) => progIcon(r.key) }
    );
    charts.stackedBars($("#by-province"), countBy(state.lines.filter((r) => matches(r, "province")), "province"), SEGS, barOpts("province"));

    const mfo = countBy(state.lines.filter((r) => matches(r, "mfo")), "mfo");
    const topN = 12;
    let mfoShown = mfo.slice(0, topN);
    if (state.filters.mfo && !mfoShown.some((m) => m.key === state.filters.mfo)) {
      const sel = mfo.find((m) => m.key === state.filters.mfo);
      if (sel) mfoShown = mfoShown.slice(0, topN - 1).concat(sel);
    }
    charts.stackedBars($("#by-mfo"), mfoShown, SEGS, barOpts("mfo"));
    $("#mfo-sub").textContent =
      (mfo.length > topN ? `Top ${topN} of ${mfo.length} subprograms by activity lines` : "Activity lines per subprogram by completion level") +
      " · completion rate at the end of each bar";

    renderMonths(rows);
    renderDetails();
  }

  // Share of a total; tiny non-zero shares read "<1%" instead of "0%".
  const share = (n, d) => (!d ? "—" : n && n / d < 0.01 ? "<1%" : pct(n / d));
  const meter = (acc, target, color) =>
    `<div class="meter" aria-hidden="true"><span style="flex:${target ? Math.min(acc, target) : 0};background:${color}"></span><span style="flex:${Math.max((target || 0) - acc, 0)};background:transparent"></span></div>`;

  function renderKpis(rows) {
    const c = levelCounts(rows);
    const { rate, done, withTarget } = rateOf(c);
    const noTarget = c[STATUS.NO_TARGET];
    const meterSegs = LEVELS.filter((l) => l.key !== STATUS.NO_TARGET && c[l.key])
      .map((l) => `<span style="flex:${c[l.key]};background:${l.color}" title="${esc(l.name)}: ${c[l.key]}"></span>`)
      .join("");

    const tile = (l) => `
      <div class="card tile${state.filters.status === l.key ? " on" : ""}" data-level="${l.key}" role="button" tabindex="0" title="Show only ${esc(l.name)} lines"
        style="cursor:pointer${state.filters.status && state.filters.status !== l.key ? ";opacity:.55" : ""}${state.filters.status === l.key ? `;color:${l.color}` : ""}">
        <div class="label"><span class="key" style="background:${l.color}"></span>${esc(l.name)} <small>${esc(l.english)} · ${l.range}</small></div>
        <div class="value">${fmt(c[l.key])}</div>
        <div class="note">${share(c[l.key], withTarget)} of targeted lines</div>
      </div>`;

    $("#kpis").innerHTML = `
      <div class="card tile hero">
        <div class="label">Completion rate · ${esc(periodLabel())}</div>
        <div class="value">${pct(rate)}</div>
        <div class="note"><b>${fmt(done)}</b> of ${fmt(withTarget)} targeted activity lines are ${esc(countedText())}${
          noTarget ? ` · <button type="button" class="linkish" data-level="${STATUS.NO_TARGET}">${fmt(noTarget)} with no target</button> not counted` : ""
        }</div>
        <div class="meter" aria-hidden="true">${meterSegs}</div>
      </div>
      ${LEVELS.filter((l) => l.key !== STATUS.NO_TARGET).map(tile).join("")}`;
  }

  function renderKpis2(rows) {
    const t = sum(rows, "targetBeneficiaries"), a = sum(rows, "beneficiaries");
    const tm = sum(rows, "targetMale"), tf = sum(rows, "targetFemale");
    const am = sum(rows, "male"), af = sum(rows, "female");
    const tg = sum(rows, "targetGroups"), ag = sum(rows, "groups");
    const ratio = (x, y) => (y ? pct(x / y) + " of target" : "no target entered");
    const sexRow = (label, cls, acc, target) => `
      <div class="ben-row ${cls}"><span class="k"><i></i>${label}</span><span class="v"><b>${fmt(acc)}</b> / ${fmt(target)}</span><span class="p">${
        target ? pct(acc / target) : "—"
      }</span>${meter(acc, target, `var(--${cls})`)}</div>`;

    $("#kpis2").innerHTML = `
      <div class="card tile">
        <div class="label">Amount (₱) — total target</div>
        <div class="value">${peso(sum(rows, "targetAmount"))}</div>
        <div class="note">Target amount of the activity lines in view · ${esc(periodLabel().toLowerCase())}</div>
      </div>
      <div class="card tile">
        <div class="label">Beneficiaries served — individuals</div>
        <div class="value">${fmt(a)}</div>
        <div class="note">of ${fmt(t)} target · ${ratio(a, t)}</div>
        <div class="ben-rows">
          ${sexRow("Male", "male", am, tm)}
          ${sexRow("Female", "female", af, tf)}
        </div>
      </div>
      <div class="card tile">
        <div class="label">Beneficiaries served — groups</div>
        <div class="value">${fmt(ag)}</div>
        <div class="note">of ${fmt(tg)} target · ${ratio(ag, tg)}</div>
        ${meter(ag, tg, "var(--series-1)")}
        <div class="note" style="margin-top:8px">One group can be served by more than one activity, so it may be counted more than once.</div>
      </div>`;
  }

  function renderMonths(rows) {
    // Units available under the current filters.
    const unitCounts = new Map();
    for (const l of rows) unitCounts.set(l.unit, (unitCounts.get(l.unit) || 0) + 1);
    const units = [...unitCounts.entries()].sort((a, b) => b[1] - a[1]);
    if (state.monthUnit && !unitCounts.has(state.monthUnit)) state.monthUnit = "";
    $("#month-unit").innerHTML =
      `<option value="">All units${units.length > 1 ? " (mixed)" : ""}</option>` +
      units.map(([u, n]) => `<option value="${esc(u)}"${u === state.monthUnit ? " selected" : ""}>${esc(u)} (${n} lines)</option>`).join("");

    const months = MONTHS.map((label, i) => ({ label, full: MONTHS_FULL[i], values: { target: 0, accomplishment: 0 } }));
    let noMonth = 0;
    let totT = 0, totA = 0;
    for (const line of rows) {
      if (state.monthUnit && line.unit !== state.monthUnit) continue;
      for (const r of line.entries) {
        if (r.type === "target") totT += r.quantity;
        else totA += r.quantity;
        if (r.month) months[r.month - 1].values[r.type] += r.quantity;
        else if (r.quantity) noMonth++;
      }
    }
    charts.groupedColumns(
      $("#by-month"),
      months,
      [
        { key: "target", label: "Target quantity", color: "var(--series-1)" },
        { key: "accomplishment", label: "Accomplished quantity", color: "var(--series-2)" },
      ],
      {
        ariaLabel: "Target and accomplished quantity by month",
        tipFooter: (d) =>
          `<div class="t-row t-foot"><span>Accomplished vs. target</span><b>${d.values.target ? pct(d.values.accomplishment / d.values.target) : "—"}</b></div>`,
      }
    );
    const unitTxt = state.monthUnit
      ? `in ${state.monthUnit}`
      : units.length > 1
      ? "(all units added together — pick a unit for an exact comparison)"
      : units.length
      ? `in ${units[0][0]}`
      : "";
    $("#month-sub").innerHTML =
      `Sum of QUANTITY per month ${esc(unitTxt)} · total <b>${fmt(totA)}</b> accomplished of <b>${fmt(totT)}</b> target (${totT ? pct(totA / totT) : "—"})` +
      (noMonth ? ` · ${fmt(noMonth)} row${noMonth === 1 ? "" : "s"} with no month are in the total but not in the chart` : "");
  }

  // ---------- Monitoring details ----------
  // Lines of the same activity under one program + MFO are combined into one group.
  function groupLines(lines) {
    const map = new Map();
    for (const l of lines) {
      const key = [l.banner, l.mfo, l.activityCode, l.activity, l.unit].join("|");
      let g = map.get(key);
      if (!g) {
        g = {
          key, banner: l.banner, mfo: l.mfo, activity: l.activity, activityCode: l.activityCode, unit: l.unit,
          lines: [], target: null, accomplished: 0, targetAmount: 0, accomplishedAmount: 0, beneficiaries: 0, entryCount: 0,
        };
        map.set(key, g);
      }
      g.lines.push(l);
      if (l.target != null) g.target = (g.target || 0) + l.target;
      g.accomplished += l.accomplished;
      g.targetAmount += l.targetAmount;
      g.accomplishedAmount += l.accomplishedAmount;
      g.beneficiaries += l.beneficiaries;
      g.entryCount += l.entryCount;
    }
    for (const g of map.values()) {
      g.percent = g.target ? g.accomplished / g.target : null;
      g.status = dataSource.statusOf(g.target, g.accomplished);
      const provs = new Set(g.lines.map((l) => l.province));
      g.location = g.lines.length === 1 ? locationOf(g.lines[0]) : `${g.lines.length} locations · ${provs.size === 1 ? [...provs][0] : provs.size + " provinces"}`;
    }
    return [...map.values()];
  }
  const locationOf = (l) =>
    l.municipality && l.municipality !== l.province && l.municipality !== "(Not specified)" ? `${l.municipality}, ${l.province}` : l.province;

  function sortVal(o, key) {
    if (key === "status") return levelMeta[o.status]?.order ?? 99;
    if (key === "location") return o.location ?? locationOf(o);
    if (key === "banner") return progMeta(o.banner).label;
    return o[key];
  }
  function sortRows(rows) {
    const { key, dir } = state.sort;
    if (!key) return rows;
    return [...rows].sort((a, b) => {
      const x = sortVal(a, key), y = sortVal(b, key);
      if (x == null || x === "") return y == null || y === "" ? 0 : 1;
      if (y == null || y === "") return -1;
      return (typeof x === "number" ? x - y : String(x).localeCompare(String(y))) * dir;
    });
  }
  const detailLines = () => filtered().filter(matchesQuery);
  const pageOf = (groups) => groups.slice(state.page * settings.pageSize, (state.page + 1) * settings.pageSize);

  function renderDetails() {
    const lines = detailLines();
    const groups = sortRows(groupLines(lines));
    const size = settings.pageSize;
    const pages = Math.max(1, Math.ceil(groups.length / size));
    state.page = Math.min(state.page, pages - 1);
    const slice = pageOf(groups);

    $("#sort-by").innerHTML = COLUMNS.map((c) => `<option value="${c.key}"${state.sort.key === c.key ? " selected" : ""}>${c.label}</option>`).join("");
    $("#sort-dir").textContent = state.sort.dir > 0 ? "↑" : "↓";
    $("#sort-dir").title = state.sort.dir > 0 ? "Ascending — click to reverse" : "Descending — click to reverse";
    document.querySelectorAll(".view-toggle button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.view === state.view)));
    const allOpen = slice.length && slice.every((g) => state.openGroups.has(g.key));
    $("#expand-all").textContent = allOpen ? "Collapse all" : "Expand all";

    $("#table-wrap").hidden = state.view !== "table";
    $("#cards").hidden = state.view !== "cards";
    if (state.view === "table") renderTable(slice);
    else renderCards(slice);

    $("#table-count").innerHTML =
      `<b>${fmt(groups.length)}</b> activities (${fmt(lines.length)} activity lines) · ${esc(periodLabel().toLowerCase())}` +
      (state.q ? ` · matching “${esc(state.q)}”` : "") +
      ` · the same activity under one program and MFO is combined; click ▸ to see each location and its sheet rows.`;
    $("#pager").innerHTML = `
      <span>${groups.length ? `Showing ${fmt(state.page * size + 1)}–${fmt(state.page * size + slice.length)} of ${fmt(groups.length)} activities` : ""}</span>
      <span class="btns">
        <button type="button" data-p="prev" ${state.page === 0 ? "disabled" : ""}>Previous</button>
        <span style="align-self:center">Page ${state.page + 1} of ${pages}</span>
        <button type="button" data-p="next" ${state.page >= pages - 1 ? "disabled" : ""}>Next</button>
      </span>`;
  }

  function pctCell(p, status) {
    const color = levelMeta[status]?.color || "var(--axis)";
    return `<td class="num pct-cell"><span>${pct(p)}</span>${p == null ? "" : `<span class="mini"><i style="width:${Math.min(p, 1) * 100}%;background:${color}"></i></span>`}</td>`;
  }
  const levelPill = (status) => {
    const l = levelMeta[status];
    return `<span class="lvl-pill" style="--lvl:${l.color}"><i></i>${esc(l.name)}<small>${esc(l.english)}</small></span>`;
  };
  const expander = (kind, key, open, label) =>
    `<button type="button" class="exp" data-${kind}="${esc(key)}" aria-expanded="${open}" aria-label="${open ? "Collapse" : "Expand"} ${esc(label)}">${open ? "▾" : "▸"}</button>`;

  function rowCells(o, kind) {
    // kind: "group" (an activity, possibly several locations) | "child" (one location under a group)
    const out = [];
    for (const c of COLUMNS) {
      const v = o[c.key];
      switch (c.key) {
        case "activity": {
          const isGroup = kind === "group";
          const multi = isGroup && o.lines.length > 1;
          const open = isGroup ? state.openGroups.has(o.key) : state.openLines.has(o.key);
          const exp = isGroup ? expander("group", o.key, open, o.activity) : expander("line", o.key, open, locationOf(o));
          const body =
            kind === "child"
              ? `<span class="child-loc">${esc(locationOf(o))}</span>`
              : `${esc(o.activity)}${o.activityCode ? ` <span class="code">#${esc(o.activityCode)}</span>` : ""}${
                  multi ? `<span class="loc-count">${o.lines.length} locations</span>` : ""
                }`;
          out.push(`<td class="activity${kind === "child" ? " child" : ""}"><div class="act-cell">${exp}<div>${body}</div></div></td>`);
          break;
        }
        case "banner":
          out.push(kind === "child" ? `<td></td>` : `<td class="prog-cell">${progIcon(o.banner)}${esc(progMeta(o.banner).label)}</td>`);
          break;
        case "mfo":
          out.push(kind === "child" ? `<td></td>` : `<td class="mfo-cell" title="${esc(v)}">${esc(v)}</td>`);
          break;
        case "location":
          out.push(`<td>${kind === "group" ? esc(o.location) : ""}</td>`);
          break;
        case "unit":
          out.push(`<td>${kind === "child" ? "" : esc(v || "—")}</td>`);
          break;
        case "target":
        case "accomplished":
        case "beneficiaries":
        case "entryCount":
          out.push(`<td class="num">${fmt(v)}</td>`);
          break;
        case "targetAmount":
        case "accomplishedAmount":
          out.push(`<td class="num">${amt(v)}</td>`);
          break;
        case "percent":
          out.push(pctCell(v, o.status));
          break;
        case "status":
          out.push(`<td>${levelPill(v)}</td>`);
          break;
        default:
          out.push(`<td>${esc(v ?? "—")}</td>`);
      }
    }
    return out.join("");
  }

  function renderTable(groups) {
    const head = COLUMNS.map((c) => {
      const sort = state.sort.key === c.key ? (state.sort.dir > 0 ? "ascending" : "descending") : "none";
      return `<th class="${c.num ? "num" : ""}" data-key="${c.key}" aria-sort="${sort}" tabindex="0">${c.label}</th>`;
    }).join("");
    let body = "";
    for (const g of groups) {
      const lvl = levelMeta[g.status].color;
      const open = state.openGroups.has(g.key);
      if (g.lines.length === 1) {
        // One location: the row is the line itself; ▸ opens its sheet rows.
        body += `<tr class="lvl-row" style="--lvl:${lvl}">${rowCells(g, "group")}</tr>`;
        if (open) body += entriesRow(g.lines[0]);
        continue;
      }
      body += `<tr class="lvl-row grp${open ? " open" : ""}" style="--lvl:${lvl}">${rowCells(g, "group")}</tr>`;
      if (open) {
        for (const l of sortRows(g.lines)) {
          body += `<tr class="lvl-row child-row" style="--lvl:${levelMeta[l.status].color}">${rowCells(l, "child")}</tr>`;
          if (state.openLines.has(l.key)) body += entriesRow(l);
        }
      }
    }
    if (!groups.length) body = `<tr><td colspan="${COLUMNS.length}" class="empty">No items match the current filters.</td></tr>`;
    $("#table").innerHTML = `<thead><tr>${head}</tr></thead><tbody>${body}</tbody>`;
  }

  function renderCards(groups) {
    if (!groups.length) {
      $("#cards").innerHTML = `<div class="empty">No items match the current filters.</div>`;
      return;
    }
    $("#cards").innerHTML = groups
      .map((g) => {
        const l = levelMeta[g.status];
        const open = state.openGroups.has(g.key);
        const p = g.percent;
        const multi = g.lines.length > 1;
        return `<article class="act-card${open ? " open" : ""}" style="--lvl:${l.color}">
          <div class="ac-head">
            <span class="ac-prog">${progIcon(g.banner)}${esc(progMeta(g.banner).label)}</span>
            ${levelPill(g.status)}
          </div>
          <h3 class="ac-title">${esc(g.activity)}${g.activityCode ? ` <span class="code">#${esc(g.activityCode)}</span>` : ""}</h3>
          <div class="ac-mfo" title="${esc(g.mfo)}">${esc(g.mfo)}</div>
          <div class="ac-nums">
            <span class="ac-pct">${pct(p)}</span>
            <span class="ac-q"><b>${fmt(g.accomplished)}</b> of ${fmt(g.target)} ${esc(g.unit)}</span>
          </div>
          <div class="ac-bar"><i style="width:${p == null ? 0 : Math.min(p, 1) * 100}%"></i></div>
          <dl class="ac-meta">
            <div><dt>Location</dt><dd>${esc(g.location)}</dd></div>
            <div><dt>Target amount</dt><dd>${g.targetAmount ? peso(g.targetAmount) : "—"}</dd></div>
            <div><dt>Beneficiaries</dt><dd>${fmt(g.beneficiaries)}</dd></div>
          </dl>
          <button type="button" class="ac-toggle" data-group="${esc(g.key)}" aria-expanded="${open}">${
            open ? "Hide" : "Show"
          } ${multi ? `${g.lines.length} locations` : "sheet rows"} ${open ? "▴" : "▾"}</button>
          ${
            open
              ? multi
                ? `<ul class="ac-lines">${sortRows(g.lines)
                    .map(
                      (x) => `<li style="--lvl:${levelMeta[x.status].color}"><span class="acl-loc">${esc(locationOf(x))}</span>
                      <span class="acl-q">${fmt(x.accomplished)} / ${fmt(x.target)}</span><span class="acl-p">${pct(x.percent)}</span>
                      <span class="acl-bar"><i style="width:${x.percent == null ? 0 : Math.min(x.percent, 1) * 100}%"></i></span></li>`
                    )
                    .join("")}</ul>`
                : `<div class="ac-entries">${entriesTable(g.lines[0])}</div>`
              : ""
          }
        </article>`;
      })
      .join("");
  }

  function entriesTable(line) {
    const rows = line.entries
      .map(
        (e) => `<tr class="${e.type}">
          <td>${e.sheetRow}</td>
          <td>${e.type === "target" ? "Target" : "Accomplishment"}</td>
          <td>${e.month ? MONTHS_FULL[e.month - 1] : "—"}</td>
          <td class="num">${fmt(e.quantity)}</td>
          <td class="num">${amt(e.amount)}</td>
          <td class="num">${e.male || e.female ? `${fmt(e.male)} M · ${fmt(e.female)} F` : e.beneficiaries ? fmt(e.beneficiaries) : "—"}</td>
          <td class="num">${e.groups ? fmt(e.groups) : "—"}</td>
          <td>${esc(e.category || "")}</td></tr>`
      )
      .join("");
    return `<table class="sub-table"><thead><tr><th>Sheet row</th><th>Report type</th><th>Month</th><th class="num">Quantity</th><th class="num">Amount (₱)</th><th class="num">Individuals</th><th class="num">Groups</th><th>Category</th></tr></thead>
      <tbody>${rows}</tbody></table>`;
  }
  const entriesRow = (line) => `<tr class="entries"><td colspan="${COLUMNS.length}">${entriesTable(line)}</td></tr>`;

  function onSort(key) {
    if (state.sort.key === key) state.sort.dir = -state.sort.dir;
    else state.sort = { key, dir: COLUMNS.find((c) => c.key === key)?.num ? -1 : 1 };
    renderDetails();
  }

  function exportCsv() {
    const rows = sortRows(detailLines());
    const q = (v) => {
      const s = v == null ? "" : String(v);
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const cols = [
      ["Program", (r) => progMeta(r.banner).label],
      ["MFO", (r) => r.mfo],
      ["Activity", (r) => (r.activityCode ? r.activityCode + "." : "") + r.activity],
      ["Province", (r) => r.province],
      ["Municipality", (r) => r.municipality],
      ["Unit", (r) => r.unit],
      ["Target", (r) => r.target],
      ["Accomplished", (r) => r.accomplished],
      ["% of target", (r) => (r.percent == null ? "" : Math.round(r.percent * 1000) / 10)],
      ["Level", (r) => levelMeta[r.status].name],
      ["Level (English)", (r) => levelMeta[r.status].english],
      ["Amount target (PHP)", (r) => r.targetAmount],
      ["Amount accomplished (PHP)", (r) => r.accomplishedAmount],
      ["Individuals target", (r) => r.targetBeneficiaries],
      ["Individuals served", (r) => r.beneficiaries],
      ["Male target", (r) => r.targetMale],
      ["Male served", (r) => r.male],
      ["Female target", (r) => r.targetFemale],
      ["Female served", (r) => r.female],
      ["Groups target", (r) => r.targetGroups],
      ["Groups served", (r) => r.groups],
      ["Sheet rows", (r) => r.entryCount],
    ];
    const out = [cols.map(([h]) => q(h)).join(",")].concat(rows.map((r) => cols.map(([, f]) => q(f(r))).join(",")));
    const blob = new Blob(["\ufeff" + out.join("\r\n")], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `fod-monitoring-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  // ---------- Fullscreen (monitoring details) ----------
  function toggleFullscreen() {
    const el = $("#details");
    if (document.fullscreenElement) document.exitFullscreen();
    else if (el.classList.contains("maximized")) el.classList.remove("maximized");
    else if (el.requestFullscreen) el.requestFullscreen().catch(() => el.classList.add("maximized")).finally(syncFullscreen);
    else el.classList.add("maximized");
    syncFullscreen();
  }
  function syncFullscreen() {
    const on = !!document.fullscreenElement || $("#details").classList.contains("maximized");
    $("#fullscreen").textContent = on ? "Exit fullscreen" : "Fullscreen";
  }

  // ---------- Settings dialog (admins only) ----------
  function settingsOptions(key) {
    // Every value in the sheet (not only the visible ones), plus hidden values no longer in the sheet.
    const counts = new Map();
    for (const r of state.records) counts.set(r[key], (counts.get(r[key]) || 0) + 1);
    const hidden = key === "banner" ? settings.hiddenPrograms : settings.hiddenProvinces;
    hidden.forEach((v) => counts.has(v) || counts.set(v, 0));
    return [...counts.entries()].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])));
  }
  function fillSettingsForm(s) {
    $("#set-programs").innerHTML = settingsOptions("banner")
      .map(
        ([v, n]) => `<label class="set-check"><input type="checkbox" name="program" value="${esc(v)}"${s.hiddenPrograms.includes(v) ? "" : " checked"}>
          ${progIcon(v)}<span>${esc(progMeta(v).label)} <small>${fmt(n)} rows</small></span></label>`
      )
      .join("");
    $("#set-provinces").innerHTML = settingsOptions("province")
      .map(
        ([v, n]) => `<label class="set-check"><input type="checkbox" name="province" value="${esc(v)}"${s.hiddenProvinces.includes(v) ? "" : " checked"}>
          <span>${esc(v)} <small>${fmt(n)} rows</small></span></label>`
      )
      .join("");
    $("#set-levels").innerHTML = LEVELS.filter((l) => l.key !== STATUS.NO_TARGET)
      .map(
        (l) => `<label class="set-check"><input type="checkbox" name="level" value="${l.key}"${s.countedLevels.includes(l.key) ? " checked" : ""}>
          <span class="f-swatch" style="background:${l.color}"></span><span>${esc(l.name)} <small>${esc(l.english)} · ${l.range}</small></span></label>`
      )
      .join("");
    $("#set-notarget").checked = s.showNoTarget;
    $("#set-refresh").value = String(s.autoRefreshMinutes);
    $("#set-page").value = String(s.pageSize);
    $("#set-view").value = s.defaultView;
    $("#set-error").hidden = true;
  }
  function readSettingsForm() {
    const unchecked = (name) => [...document.querySelectorAll(`#settings input[name="${name}"]:not(:checked)`)].map((i) => i.value);
    return {
      hiddenPrograms: unchecked("program"),
      hiddenProvinces: unchecked("province"),
      showNoTarget: $("#set-notarget").checked,
      countedLevels: [...document.querySelectorAll('#settings input[name="level"]:checked')].map((i) => i.value),
      autoRefreshMinutes: Number($("#set-refresh").value),
      pageSize: Number($("#set-page").value),
      defaultView: $("#set-view").value,
    };
  }
  function settingsError(s) {
    if (!document.querySelector('#settings input[name="program"]:checked')) return "Keep at least one program.";
    if (!document.querySelector('#settings input[name="province"]:checked')) return "Keep at least one province.";
    if (!s.countedLevels.length) return "Count at least one level in the completion rate.";
    return "";
  }
  function applySettings(s) {
    const viewChanged = s.defaultView !== settings.defaultView;
    settings = s;
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
    if (viewChanged) {
      state.view = s.defaultView;
      localStorage.removeItem("fod-view");
    }
    // Drop filters that point at data that is no longer shown.
    if (state.filters.banner.some((b) => s.hiddenPrograms.includes(b))) {
      state.filters.banner = state.filters.banner.filter((b) => !s.hiddenPrograms.includes(b));
      state.filters.mfo = "";
    }
    if (s.hiddenProvinces.includes(state.filters.province)) setNoRender("province");
    if (!s.showNoTarget && state.filters.status === STATUS.NO_TARGET) state.filters.status = "";
    state.page = 0;
    rebuildLines();
    render();
    showUpdated();
  }
  function setNoRender(key) {
    state.filters[key] = emptyOf(key);
    FILTERS.filter((f) => f.dependsOn === key).forEach((f) => (state.filters[f.key] = emptyOf(f.key)));
  }
  function settingsCode(s) {
    const list = (a) => "[" + a.map((v) => JSON.stringify(v)).join(", ") + "]";
    return `  settings: {
    hiddenPrograms: ${list(s.hiddenPrograms)},
    hiddenProvinces: ${list(s.hiddenProvinces)},
    showNoTarget: ${s.showNoTarget},
    countedLevels: ${list(s.countedLevels)},
    autoRefreshMinutes: ${s.autoRefreshMinutes},
    pageSize: ${s.pageSize},
    defaultView: ${JSON.stringify(s.defaultView)},
  },`;
  }
  function initSettings() {
    const dlg = $("#settings");
    $("#settings-open").addEventListener("click", () => {
      fillSettingsForm(settings);
      $("#set-export").hidden = true;
      dlg.showModal();
    });
    $("#settings-close").addEventListener("click", () => dlg.close());
    dlg.addEventListener("click", (e) => {
      if (e.target === dlg) dlg.close();
      const b = e.target.closest("[data-check]");
      if (b) document.querySelectorAll(`#settings input[name="${b.dataset.check}"]`).forEach((i) => (i.checked = b.dataset.value === "1"));
    });
    $("#set-reset").addEventListener("click", () => {
      fillSettingsForm({ ...DEFAULT_SETTINGS });
      $("#set-export").hidden = true;
    });
    $("#set-copy").addEventListener("click", async () => {
      const s = readSettingsForm();
      const err = settingsError(s);
      $("#set-error").textContent = err;
      $("#set-error").hidden = !err;
      if (err) return;
      const code = settingsCode(s);
      $("#set-code").value = code;
      $("#set-export").hidden = false;
      $("#set-code").select();
      $("#set-copied").textContent = "select the text and copy it (Ctrl+C)";
      try {
        await navigator.clipboard.writeText(code);
        $("#set-copied").textContent = "copied to the clipboard";
      } catch (_) {
        /* keep the manual-copy hint */
      }
    });
    $("#settings-form").addEventListener("submit", (e) => {
      e.preventDefault();
      const s = readSettingsForm();
      const err = settingsError(s);
      $("#set-error").textContent = err;
      $("#set-error").hidden = !err;
      if (err) return;
      applySettings(s);
      dlg.close();
    });
  }

  // ---------- Accounts (super admins only) ----------
  // The site has no server: new or removed accounts take effect once the generated `users` list
  // is pasted into config.js. The draft is kept in this browser until then.
  const ROLES = {
    superadmin: "Super admin — settings and accounts",
    admin: "Admin — settings",
    viewer: "Viewer — dashboard only",
  };
  const DRAFT_KEY = "fod-accounts-draft";
  const liveUsers = () => cfg.auth.users.map((u) => ({ ...u, role: u.role || "viewer" }));
  let accounts = null;
  let currentUser = null;

  function loadAccounts() {
    try {
      const d = JSON.parse(localStorage.getItem(DRAFT_KEY) || "null");
      accounts = Array.isArray(d) ? d : liveUsers();
    } catch (_) {
      accounts = liveUsers();
    }
  }
  const saveDraft = () => localStorage.setItem(DRAFT_KEY, JSON.stringify(accounts));
  const liveKey = (u) => [u.username, u.role, u.salt, u.hash].join("|");
  const isLive = (u) => liveUsers().some((x) => liveKey(x) === liveKey(u));

  function renderAccounts() {
    const removed = liveUsers().filter((x) => !accounts.some((u) => u.username === x.username));
    $("#acct-list").innerHTML =
      accounts
        .map(
          (u, i) => `<tr>
            <td><b>${esc(u.username)}</b></td><td>${esc(u.name || "")}</td><td>${esc((ROLES[u.role] || u.role).split(" — ")[0])}</td>
            <td>${isLive(u) ? `<span class="acct-tag live">Active</span>` : `<span class="acct-tag new">Not active yet</span>`}</td>
            <td>${
              currentUser && u.username === currentUser.username
                ? `<span class="acct-you">You</span>`
                : `<button type="button" class="linkish" data-remove="${i}">Remove</button>`
            }</td></tr>`
        )
        .join("") +
      removed
        .map(
          (u) => `<tr class="acct-removed"><td><s>${esc(u.username)}</s></td><td>${esc(u.name || "")}</td><td>${esc((ROLES[u.role] || u.role).split(" — ")[0])}</td>
            <td><span class="acct-tag gone">Removed — still active</span></td><td><button type="button" class="linkish" data-restore="${esc(u.username)}">Undo</button></td></tr>`
        )
        .join("");
    const pending = accounts.some((u) => !isLive(u)) || removed.length;
    $("#acct-pending").hidden = !pending;
  }

  async function addAccount() {
    const err = $("#acct-error");
    const show = (m) => {
      err.textContent = m;
      err.hidden = !m;
    };
    const username = $("#acct-user").value.trim().toLowerCase();
    const name = $("#acct-name").value.trim();
    const role = $("#acct-role").value;
    const p1 = $("#acct-pass").value, p2 = $("#acct-pass2").value;
    if (!/^[a-z0-9._-]{3,}$/.test(username)) return show("Username: at least 3 characters, lowercase letters, numbers, dot, dash or underscore.");
    if (accounts.some((u) => u.username === username)) return show(`There is already an account named “${username}”.`);
    if (!name) return show("Enter the person's full name.");
    if (p1.length < 10) return show("Password: at least 10 characters.");
    if (p1 !== p2) return show("The two passwords don't match.");
    show("");
    const btn = $("#acct-add");
    btn.disabled = true;
    btn.textContent = "Creating…";
    try {
      const salt = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
      const hash = await window.FOD.auth.hashPassword(p1, salt, cfg.auth.iterations);
      accounts.push({ username, name, role, salt, hash });
      saveDraft();
      ["#acct-user", "#acct-name", "#acct-pass", "#acct-pass2"].forEach((s) => ($(s).value = ""));
      $("#acct-role").value = "viewer";
      renderAccounts();
    } catch (ex) {
      show("Couldn't create the account: " + ex.message);
    } finally {
      btn.disabled = false;
      btn.textContent = "Add account";
    }
  }

  function accountsCode() {
    const q = (v) => JSON.stringify(v);
    return (
      "    users: [\n" +
      accounts.map((u) => `      { username: ${q(u.username)}, name: ${q(u.name || u.username)}, role: ${q(u.role)}, salt: ${q(u.salt)}, hash: ${q(u.hash)} },`).join("\n") +
      "\n    ],"
    );
  }

  function initAccounts(user) {
    currentUser = user;
    loadAccounts();
    renderAccounts();
    $("#acct-add").addEventListener("click", addAccount);
    ["#acct-user", "#acct-name", "#acct-pass", "#acct-pass2"].forEach((s) =>
      $(s).addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          addAccount();
        }
      })
    );
    $("#acct-list").addEventListener("click", (e) => {
      const r = e.target.closest("[data-remove]");
      if (r) {
        const u = accounts[+r.dataset.remove];
        if (confirm(`Remove the account “${u.username}”?`)) {
          accounts.splice(+r.dataset.remove, 1);
          saveDraft();
          renderAccounts();
        }
      }
      const un = e.target.closest("[data-restore]");
      if (un) {
        accounts.push(liveUsers().find((x) => x.username === un.dataset.restore));
        saveDraft();
        renderAccounts();
      }
    });
    $("#acct-discard").addEventListener("click", () => {
      localStorage.removeItem(DRAFT_KEY);
      loadAccounts();
      renderAccounts();
      $("#acct-export").hidden = true;
    });
    $("#acct-copy").addEventListener("click", async () => {
      const code = accountsCode();
      $("#acct-code").value = code;
      $("#acct-export").hidden = false;
      $("#acct-code").select();
      $("#acct-copied").textContent = "select the text and copy it (Ctrl+C)";
      try {
        await navigator.clipboard.writeText(code);
        $("#acct-copied").textContent = "copied to the clipboard";
      } catch (_) {
        /* keep the manual-copy hint */
      }
    });
  }

  // ---------- Init ----------
  document.addEventListener("DOMContentLoaded", () => {
    document.title = cfg.title;
    $("#title").textContent = cfg.title;
    $("#subtitle").textContent = cfg.subtitle;
    $("#refresh").addEventListener("click", () => refresh());
    $("#export").addEventListener("click", exportCsv);

    // Guide level list comes from config so names stay in one place.
    $("#guide-levels").innerHTML = LEVELS.map(
      (l) => `<li><i style="background:${l.color}"></i><b>${esc(l.name)}</b> — ${esc(l.english)}${l.range ? ` (${l.range} of target)` : ""}${
        l.key === STATUS.NO_TARGET ? ". Usually a spelling, location or MFO difference between the TARGET and ACCOMPLISHMENT rows." : ""
      }</li>`
    ).join("");

    const themeBtn = $("#theme");
    const syncTheme = () => {
      const dark = document.documentElement.dataset.theme === "dark";
      themeBtn.textContent = dark ? "Light mode" : "Dark mode";
      themeBtn.setAttribute("aria-pressed", String(dark));
    };
    themeBtn.addEventListener("click", () => {
      const dark = document.documentElement.dataset.theme !== "dark";
      if (dark) document.documentElement.dataset.theme = "dark";
      else delete document.documentElement.dataset.theme;
      localStorage.setItem("fod-theme", dark ? "dark" : "light");
      syncTheme();
    });
    syncTheme();

    // Side bar
    const side = $("#sidebar");
    side.addEventListener("click", (e) => {
      const pb = e.target.closest("[data-period]");
      if (pb) return setPeriod(pb.dataset.period);
      if (e.target.closest("#prog-all")) return setFilter("banner", []);
      const it = e.target.closest("[data-f]");
      if (it) return toggleFilter(it.dataset.f, it.dataset.v);
    });
    side.addEventListener("change", (e) => {
      if (e.target.id === "f-month") return setPeriod(e.target.value);
      if (e.target.matches("input[data-prog]")) return toggleFilter("banner", e.target.value);
      if (e.target.dataset.key) setFilter(e.target.dataset.key, e.target.value);
    });
    $("#clear-filters").addEventListener("click", clearAll);
    const openSide = (on) => {
      document.body.classList.toggle("side-open", on);
      $("#side-backdrop").hidden = !on;
    };
    $("#side-open").addEventListener("click", () => openSide(true));
    $("#side-close").addEventListener("click", () => openSide(false));
    $("#side-backdrop").addEventListener("click", () => openSide(false));

    $("#scope").addEventListener("click", (e) => {
      const b = e.target.closest("[data-clear]");
      if (!b) return;
      b.dataset.clear === "*" ? clearAll() : clearOne(b.dataset.clear);
    });
    $("#kpis").addEventListener("click", (e) => {
      const b = e.target.closest("[data-level]");
      if (b) toggleFilter("status", b.dataset.level);
    });
    $("#kpis").addEventListener("keydown", (e) => {
      const b = e.target.closest(".tile[data-level]");
      if (b && (e.key === "Enter" || e.key === " ")) {
        e.preventDefault();
        toggleFilter("status", b.dataset.level);
      }
    });
    $("#month-unit").addEventListener("change", (e) => {
      state.monthUnit = e.target.value;
      renderMonths(filtered());
    });

    const guide = $("#guide");
    $("#guide-open").addEventListener("click", () => guide.showModal());
    $("#guide-close").addEventListener("click", () => guide.close());
    guide.addEventListener("click", (e) => {
      if (e.target === guide) guide.close(); // click on backdrop
    });

    // Monitoring details
    let qt;
    $("#q").addEventListener("input", (e) => {
      clearTimeout(qt);
      qt = setTimeout(() => {
        state.q = e.target.value.trim().toLowerCase();
        state.page = 0;
        renderDetails();
      }, 180);
    });
    $("#sort-by").addEventListener("change", (e) => {
      state.sort.key = e.target.value;
      renderDetails();
    });
    $("#sort-dir").addEventListener("click", () => {
      state.sort.dir = -state.sort.dir;
      renderDetails();
    });
    document.querySelector(".view-toggle").addEventListener("click", (e) => {
      const b = e.target.closest("[data-view]");
      if (!b) return;
      state.view = b.dataset.view;
      localStorage.setItem("fod-view", state.view);
      renderDetails();
    });
    $("#expand-all").addEventListener("click", () => {
      const groups = pageOf(sortRows(groupLines(detailLines())));
      const allOpen = groups.every((g) => state.openGroups.has(g.key));
      groups.forEach((g) => (allOpen ? state.openGroups.delete(g.key) : state.openGroups.add(g.key)));
      renderDetails();
    });
    $("#fullscreen").addEventListener("click", toggleFullscreen);
    document.addEventListener("fullscreenchange", syncFullscreen);
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && $("#details").classList.contains("maximized")) {
        $("#details").classList.remove("maximized");
        syncFullscreen();
      }
    });

    const details = $("#details");
    details.addEventListener("click", (e) => {
      const g = e.target.closest("button[data-group]");
      if (g) {
        const k = g.dataset.group;
        state.openGroups.has(k) ? state.openGroups.delete(k) : state.openGroups.add(k);
        return renderDetails();
      }
      const l = e.target.closest("button[data-line]");
      if (l) {
        const k = l.dataset.line;
        state.openLines.has(k) ? state.openLines.delete(k) : state.openLines.add(k);
        return renderDetails();
      }
      const th = e.target.closest("#table > thead th[data-key]");
      if (th) onSort(th.dataset.key);
    });
    $("#table").addEventListener("keydown", (e) => {
      const th = e.target.closest("#table > thead th[data-key]");
      if (th && (e.key === "Enter" || e.key === " ")) {
        e.preventDefault();
        onSort(th.dataset.key);
      }
    });
    $("#pager").addEventListener("click", (e) => {
      const p = e.target.dataset.p;
      if (!p) return;
      state.page += p === "next" ? 1 : -1;
      renderDetails();
      $("#table-wrap").scrollTop = 0;
      if (!document.fullscreenElement) details.scrollIntoView({ block: "start" });
    });

    // Load data only after sign-in (see auth.js).
    initSettings();
    window.FOD.auth.whenAuthenticated((session) => {
      const user = cfg.auth.users.find((u) => u.username === session.username);
      const role = user ? user.role || "viewer" : "viewer";
      $("#settings-open").hidden = !(role === "admin" || role === "superadmin");
      $("#set-accounts").hidden = role !== "superadmin";
      if (role === "superadmin") initAccounts(user);
      if (!localStorage.getItem("fod-guide-seen")) {
        localStorage.setItem("fod-guide-seen", "1");
        guide.showModal();
      }
      refresh();
      startAutoRefresh();
    });
  });
})();
