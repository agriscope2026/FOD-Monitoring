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
  const COUNTED = LEVELS.filter((l) => l.counts).map((l) => l.key);
  const levelText = (k) => (levelMeta[k] ? `${levelMeta[k].name} · ${levelMeta[k].english}` : k);

  // Completion rate = lines at 50% or more of target ÷ lines with a target.
  function rateOf(counts) {
    const total = Object.values(counts).reduce((n, v) => n + v, 0);
    const withTarget = total - (counts[STATUS.NO_TARGET] || 0);
    const done = COUNTED.reduce((n, k) => n + (counts[k] || 0), 0);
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
    filters: Object.fromEntries(FILTERS.map((f) => [f.key, ""])),
    q: "",
    sort: { key: "percent", dir: -1 },
    page: 0,
    view: localStorage.getItem("fod-view") === "cards" ? "cards" : "table",
    openGroups: new Set(),
    openLines: new Set(),
    monthUnit: "",
  };

  const $ = (sel) => document.querySelector(sel);
  const sum = (rows, k) => rows.reduce((n, r) => n + (r[k] || 0), 0);
  const peso = (n) => "₱" + Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const pesoShort = (n) =>
    n >= 1e9 ? "₱" + (n / 1e9).toFixed(2) + "B" : n >= 1e6 ? "₱" + (n / 1e6).toFixed(2) + "M" : n >= 1e3 ? "₱" + (n / 1e3).toFixed(1) + "K" : peso(n);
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
      const when = new Date(res.fetchedAt).toLocaleString();
      const every = cfg.autoRefreshMinutes ? ` · auto-refreshes every ${cfg.autoRefreshMinutes} min` : "";
      $("#updated").textContent = (res.fromCache ? "Offline copy from " : "Updated ") + when + every;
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

  function startAutoRefresh() {
    const ms = (cfg.autoRefreshMinutes || 0) * 60e3;
    if (!ms) return;
    const due = () => lastLoaded && Date.now() - lastLoaded >= ms;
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
  function rebuildLines() {
    state.lines = dataSource.aggregate(state.records.filter(inPeriod));
  }

  // ---------- Filtering ----------
  function matches(r, except) {
    const f = state.filters;
    for (const def of FILTERS) {
      if (def.key === except) continue;
      const v = f[def.key];
      if (v !== "" && String(r[def.key]) !== v) return false;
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
  function setFilter(key, value) {
    state.filters[key] = value;
    FILTERS.filter((f) => f.dependsOn === key).forEach((f) => (state.filters[f.key] = ""));
    state.page = 0;
    render();
  }
  const toggleFilter = (key, value) => setFilter(key, state.filters[key] === value ? "" : value);

  function clearAll() {
    Object.keys(state.filters).forEach((k) => (state.filters[k] = ""));
    state.period = "";
    state.page = 0;
    rebuildLines();
    render();
  }
  function clearOne(key) {
    if (key === "period") setPeriod("");
    else setFilter(key, "");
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
    if (state.filters.banner && !progCounts.has(state.filters.banner)) progs.push({ k: state.filters.banner, c: levelCounts([]), n: 0 });
    $("#f-banner").innerHTML = progs
      .map(({ k, c, n }) => {
        const { rate } = rateOf(c);
        return `<button type="button" class="f-item${state.filters.banner === k ? " on" : ""}" data-f="banner" data-v="${esc(k)}" title="${esc(progMeta(k).full)}">
          <span class="f-ico">${progIcon(k)}</span><span class="f-name">${esc(progMeta(k).label)}</span>
          <span class="f-meta">${pct(rate)}<small>${fmt(n)} lines</small></span></button>`;
      })
      .join("");

    // Province list
    const provCounts = optionCounts("province");
    const provs = [...provCounts.keys()].sort((a, b) => a.localeCompare(b));
    if (state.filters.province && !provCounts.has(state.filters.province)) provs.push(state.filters.province);
    $("#f-province").innerHTML = provs
      .map(
        (v) => `<button type="button" class="f-item compact${state.filters.province === v ? " on" : ""}" data-f="province" data-v="${esc(v)}">
          <span class="f-pin"></span><span class="f-name">${esc(v)}</span><span class="f-meta"><small>${fmt(provCounts.get(v) || 0)}</small></span></button>`
      )
      .join("");

    // Level list
    const lvCounts = optionCounts("status");
    $("#f-status").innerHTML = LEVELS.map(
      (l) => `<button type="button" class="f-item compact${state.filters.status === l.key ? " on" : ""}" data-f="status" data-v="${l.key}"${
        lvCounts.get(l.key) || state.filters.status === l.key ? "" : " disabled"
      }>
        <span class="f-swatch" style="background:${l.color}"></span><span class="f-name">${esc(l.name)}<small>${esc(l.english)}${l.range ? " · " + l.range : ""}</small></span>
        <span class="f-meta"><small>${fmt(lvCounts.get(l.key) || 0)}</small></span></button>`
    ).join("");

    // Dropdowns
    for (const key of ["mfo", "municipality"]) {
      const sel = $("#f-" + key);
      const counts = optionCounts(key);
      const values = [...counts.keys()].sort((a, b) => String(a).localeCompare(String(b)));
      const cur = state.filters[key];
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
    for (const f of FILTERS) if (state.filters[f.key]) out.push({ key: f.key, label: f.label, value: display(f.key, state.filters[f.key]) });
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
    $("#scope").innerHTML =
      `<span class="scope-label">Showing</span>` +
      items
        .map(
          (i) =>
            `<span class="chip">${i.key === "banner" ? progIcon(state.filters.banner, "ico chip-ico") : ""}<span class="k">${esc(i.label)}:</span> <b>${esc(i.value)}</b>` +
            `<button type="button" data-clear="${i.key}" aria-label="Remove ${esc(i.label)} filter" title="Remove">×</button></span>`
        )
        .join("") +
      fixed.map((t) => `<span class="chip fixed"><span class="k">${t}</span></span>`).join("") +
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
    // The summary ignores the level filter so every level stays visible; the chosen one is highlighted.
    renderOverview(state.lines.filter((r) => matches(r, "status")));
    renderBeneficiaries(rows);
    renderAmount(rows);
    renderPrograms();

    $("#level-legend").innerHTML = LEVELS.map(
      (l) => `<span><i style="background:${l.color}"></i><b>${esc(l.name)}</b> ${esc(l.english)}${l.range ? ` <em>${l.range}</em>` : ""}</span>`
    ).join("");

    const provRows = state.lines.filter((r) => matches(r, "province"));
    charts.stackedBars($("#by-province"), countBy(provRows, "province"), SEGS, {
      activeKey: state.filters.province,
      onSelect: (k) => toggleFilter("province", k),
      endLabel,
      tipFooter,
    });

    const mfoRows = state.lines.filter((r) => matches(r, "mfo"));
    const mfo = countBy(mfoRows, "mfo");
    const topN = 12;
    let mfoShown = mfo.slice(0, topN);
    if (state.filters.mfo && !mfoShown.some((m) => m.key === state.filters.mfo)) {
      const sel = mfo.find((m) => m.key === state.filters.mfo);
      if (sel) mfoShown = mfoShown.slice(0, topN - 1).concat(sel);
    }
    charts.stackedBars($("#by-mfo"), mfoShown, SEGS, {
      activeKey: state.filters.mfo,
      onSelect: (k) => toggleFilter("mfo", k),
      endLabel,
      tipFooter,
    });
    $("#mfo-sub").textContent =
      (mfo.length > topN ? `Top ${topN} of ${mfo.length} subprograms by activity lines` : "Activity lines per subprogram by completion level") +
      " · completion rate at the end of each bar";

    renderMonths(rows);
    renderDetails();
  }

  function renderOverview(rows) {
    const c = levelCounts(rows);
    const { rate, done, withTarget } = rateOf(c);
    const ringSegs = LEVELS.filter((l) => l.key !== STATUS.NO_TARGET).map((l) => ({ color: l.color, value: c[l.key], label: l.name }));
    const noTarget = c[STATUS.NO_TARGET];

    $("#hero").innerHTML = `
      ${charts.ring(ringSegs, { size: 148, stroke: 16, center: pct(rate), caption: "completion" })}
      <div class="hero-text">
        <div class="eyebrow">Completion rate · ${esc(periodLabel())}</div>
        <div class="hero-big">${fmt(done)} <span>of ${fmt(withTarget)}</span></div>
        <p>targeted activity lines are <b>Nakdeng</b>, <b>Makmakdeng</b> or <b>Daan makdeng</b> — at least 50% of target reached.</p>
        <p class="muted">${fmt(sum(rows, "entryCount"))} sheet rows in view${
          noTarget
            ? ` · <button type="button" class="linkish" data-level="${STATUS.NO_TARGET}">${fmt(noTarget)} line${noTarget === 1 ? "" : "s"} with no target</button> not counted`
            : ""
        }</p>
      </div>`;

    $("#levels").innerHTML = LEVELS.filter((l) => l.key !== STATUS.NO_TARGET)
      .map(
        (l) => `
        <button type="button" class="card level${state.filters.status === l.key ? " on" : state.filters.status ? " dim" : ""}" data-level="${l.key}" style="--lvl:${l.color}"
          aria-pressed="${state.filters.status === l.key}" title="Show only ${esc(l.name)} lines">
          <span class="lv-range">${l.range}</span>
          <span class="lv-name">${esc(l.name)}</span>
          <span class="lv-en">${esc(l.english)}</span>
          <span class="lv-count">${fmt(c[l.key])}</span>
          <span class="lv-share"><span class="lv-bar"><i style="width:${withTarget ? (c[l.key] / withTarget) * 100 : 0}%"></i></span>${share(c[l.key], withTarget)} of targeted lines</span>
        </button>`
      )
      .join("");
  }

  // Share of a total; tiny non-zero shares read "<1%" instead of "0%".
  const share = (n, d) => (!d ? "—" : n && n / d < 0.01 ? "<1%" : pct(n / d));

  function progress(acc, target, color) {
    const p = target ? acc / target : null;
    return `<div class="prog" title="${p == null ? "No target" : pct(p) + " of target"}"><i style="width:${p == null ? 0 : Math.min(p, 1) * 100}%;background:${color}"></i></div>`;
  }

  function renderBeneficiaries(rows) {
    const t = sum(rows, "targetBeneficiaries"), a = sum(rows, "beneficiaries");
    const tm = sum(rows, "targetMale"), tf = sum(rows, "targetFemale");
    const am = sum(rows, "male"), af = sum(rows, "female");
    const tg = sum(rows, "targetGroups"), ag = sum(rows, "groups");
    const ratio = (x, y) => (y ? pct(x / y) : "—");
    const row = (label, cls, acc, target) => `
      <div class="ben-line ${cls}">
        <span class="ben-k"><i></i>${label}</span>
        <span class="ben-v"><b>${fmt(acc)}</b> / ${fmt(target)}</span>
        <span class="ben-p">${ratio(acc, target)}</span>
        ${progress(acc, target, `var(--${cls})`)}
      </div>`;
    const split = am + af;
    $("#beneficiaries").innerHTML = `
      <div class="ben-col">
        <div class="ben-head">
          <span class="ben-title">Individuals</span>
          <span class="ben-big">${fmt(a)}</span>
          <span class="ben-of">of ${fmt(t)} target · <b>${ratio(a, t)}</b></span>
        </div>
        ${progress(a, t, "var(--brand)")}
        <div class="ben-lines">
          <div class="ben-cap"><span>Sex</span><span>Accomplished / target</span><span>%</span></div>
          ${row("Male", "male", am, tm)}
          ${row("Female", "female", af, tf)}
        </div>
        ${
          split
            ? `<div class="sexbar" title="Share of accomplished individuals"><span class="male" style="flex:${am}">${pct(am / split)} M</span><span class="female" style="flex:${af}">${pct(af / split)} F</span></div>`
            : ""
        }
      </div>
      <div class="ben-col">
        <div class="ben-head">
          <span class="ben-title">Groups / associations</span>
          <span class="ben-big">${fmt(ag)}</span>
          <span class="ben-of">of ${fmt(tg)} target · <b>${ratio(ag, tg)}</b></span>
        </div>
        ${progress(ag, tg, "var(--groups)")}
        <p class="ben-note">One group can be served by more than one activity, so it may be counted more than once.</p>
      </div>`;
  }

  function renderAmount(rows) {
    const total = sum(rows, "targetAmount");
    const byProg = new Map();
    rows.forEach((r) => byProg.set(r.banner, (byProg.get(r.banner) || 0) + (r.targetAmount || 0)));
    const top = [...byProg.entries()].filter(([, v]) => v).sort((a, b) => b[1] - a[1]);
    const shown = top.slice(0, 5);
    const rest = top.slice(5).reduce((n, [, v]) => n + v, 0);
    $("#amount").innerHTML = `
      <div class="amt-big">${peso(total)}</div>
      <div class="amt-sub">Total target amount · ${esc(periodLabel().toLowerCase())}</div>
      ${
        shown.length > 1
          ? `<div class="amt-list">${shown
              .map(
                ([k, v]) => `<div class="amt-row"><span class="amt-k">${progIcon(k)}${esc(progMeta(k).label)}</span><span class="amt-bar"><i style="width:${
                  (v / shown[0][1]) * 100
                }%"></i></span><span class="amt-v">${pesoShort(v)}</span></div>`
              )
              .join("")}${rest ? `<div class="amt-row other"><span class="amt-k">Other programs</span><span></span><span class="amt-v">${pesoShort(rest)}</span></div>` : ""}</div>`
          : ""
      }`;
  }

  function renderPrograms() {
    const rows = state.lines.filter((r) => matches(r, "banner"));
    const groups = countBy(rows, "banner");
    if (state.filters.banner && !groups.some((g) => g.key === state.filters.banner)) {
      groups.push({ key: state.filters.banner, label: state.filters.banner, counts: {}, total: 0 });
    }
    $("#programs").innerHTML = groups.length
      ? groups
          .map((g) => {
            const m = progMeta(g.key);
            const { rate, done, withTarget } = rateOf(g.counts);
            const on = state.filters.banner === g.key;
            return `<button type="button" class="prog-card${on ? " on" : ""}${state.filters.banner && !on ? " dim" : ""}" data-program="${esc(g.key)}" aria-pressed="${on}" title="${esc(m.full)}">
              <span class="pc-top"><span class="pc-ico">${icon(m.icon)}</span><span class="pc-name">${esc(m.label)}<small>${esc(m.full !== m.label ? m.full : "")}</small></span></span>
              <span class="pc-rate">${pct(rate)}</span>
              <span class="pc-bar">${SEGS.filter((s) => g.counts[s.key])
                .map((s) => `<i style="flex:${g.counts[s.key]};background:${s.color}"></i>`)
                .join("")}</span>
              <span class="pc-foot">${fmt(done)} of ${fmt(withTarget)} lines at 50%+</span>
            </button>`;
          })
          .join("")
      : `<div class="empty">No items match the current filters.</div>`;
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
        width: 1180,
        height: 300,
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
  const pageOf = (groups) => groups.slice(state.page * cfg.pageSize, (state.page + 1) * cfg.pageSize);

  function renderDetails() {
    const lines = detailLines();
    const groups = sortRows(groupLines(lines));
    const size = cfg.pageSize;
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
      const it = e.target.closest("[data-f]");
      if (it) return toggleFilter(it.dataset.f, it.dataset.v);
    });
    side.addEventListener("change", (e) => {
      if (e.target.id === "f-month") return setPeriod(e.target.value);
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
    document.querySelector(".overview").addEventListener("click", (e) => {
      const b = e.target.closest("[data-level]");
      if (b) toggleFilter("status", b.dataset.level);
    });
    $("#programs").addEventListener("click", (e) => {
      const b = e.target.closest("[data-program]");
      if (b) toggleFilter("banner", b.dataset.program);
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
    window.FOD.auth.whenAuthenticated(() => {
      if (!localStorage.getItem("fod-guide-seen")) {
        localStorage.setItem("fod-guide-seen", "1");
        guide.showModal();
      }
      refresh();
      startAutoRefresh();
    });
  });
})();
