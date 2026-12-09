// Dashboard controller: filters, KPIs, charts, table.
(function () {
  const { config: cfg, STATUS, dataSource, charts } = window.FOD;
  const { esc, fmt, pct } = charts;

  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const MONTHS_FULL = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  const QUARTER_LABEL = ["1st quarter (Jan–Mar)", "2nd quarter (Apr–Jun)", "3rd quarter (Jul–Sep)", "4th quarter (Oct–Dec)"];

  const STATUS_SEGS = [
    { key: STATUS.COMPLETED, label: STATUS.COMPLETED, color: "var(--status-completed)", icon: "✓" },
    { key: STATUS.PARTIAL, label: STATUS.PARTIAL, color: "var(--status-partial)", icon: "◐" },
    { key: STATUS.PENDING, label: STATUS.PENDING, color: "var(--status-pending)", icon: "○" },
    { key: STATUS.NO_TARGET, label: STATUS.NO_TARGET, color: "var(--status-notarget)", icon: "–" },
  ];
  const statusMeta = Object.fromEntries(STATUS_SEGS.map((s) => [s.key, s]));

  // Line-level filters (applied after rows are combined into lines).
  const FILTERS = [
    { key: "banner", label: "Program" },
    { key: "mfo", label: "MFO / Subprogram", dependsOn: "banner" },
    { key: "province", label: "Province" },
    { key: "municipality", label: "Municipality", dependsOn: "province" },
    { key: "status", label: "Status" },
  ];

  const COLUMNS = [
    { key: "banner", label: "Program" },
    { key: "mfo", label: "MFO" },
    { key: "activity", label: "Activity" },
    { key: "province", label: "Province" },
    { key: "municipality", label: "Municipality" },
    { key: "unit", label: "Unit" },
    { key: "target", label: "Target", num: true },
    { key: "accomplished", label: "Accomplished", num: true },
    { key: "percent", label: "% of target", num: true },
    { key: "targetAmount", label: "Amount, ₱ (target)", num: true },
    { key: "accomplishedAmount", label: "Amount, ₱ (acc.)", num: true },
    { key: "beneficiaries", label: "Beneficiaries", num: true },
    { key: "entryCount", label: "Entries", num: true },
    { key: "status", label: "Status" },
  ];

  const state = {
    records: [],
    lines: [],
    expanded: new Set(),
    period: "", // "" = whole year, "Q1".."Q4", "M1".."M12"
    filters: Object.fromEntries(FILTERS.map((f) => [f.key, ""])),
    q: "",
    sort: { key: null, dir: 1 },
    page: 0,
  };

  const $ = (sel) => document.querySelector(sel);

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
      if (!auto) state.expanded = new Set();
      rebuildLines();
      const when = new Date(res.fetchedAt).toLocaleString();
      const every = cfg.autoRefreshMinutes ? ` · auto-refreshes every ${cfg.autoRefreshMinutes} min` : "";
      $("#updated").textContent = (res.fromCache ? "Offline copy from " : "Updated ") + when + every;
      const msg = $("#message");
      if (res.fromCache) {
        msg.hidden = false;
        msg.textContent = "Couldn't reach the Google Sheet (" + res.error.message + "). Showing the last copy loaded on this computer.";
      } else msg.hidden = true;
      buildFilterOptions();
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

  // Timed refresh while the page is open and visible.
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
    if (state.q) {
      const hay = [r.activity, r.activityCode, r.mfo, r.banner, r.province, r.municipality, r.unit].join(" ").toLowerCase();
      if (!state.q.split(/\s+/).every((t) => hay.includes(t))) return false;
    }
    return true;
  }
  const filtered = () => state.lines.filter((r) => matches(r));

  function periodLabel() {
    const p = state.period;
    if (!p) return "Whole year";
    return p[0] === "Q" ? QUARTER_LABEL[Number(p.slice(1)) - 1] : MONTHS_FULL[Number(p.slice(1)) - 1];
  }

  function buildFilterOptions() {
    const host = $("#filters");
    if (!host.dataset.built) {
      const periodOpts =
        `<option value="">Whole year</option>` +
        `<optgroup label="Quarter">${QUARTER_LABEL.map((l, i) => `<option value="Q${i + 1}">${l}</option>`).join("")}</optgroup>` +
        `<optgroup label="Month">${MONTHS_FULL.map((m, i) => `<option value="M${i + 1}">${m}</option>`).join("")}</optgroup>`;
      host.innerHTML =
        `<label>Period<select id="period">${periodOpts}</select></label>` +
        FILTERS.map((f) => `<label>${f.label}<select data-key="${f.key}"></select></label>`).join("") +
        `<label>Search<input type="search" id="q" placeholder="Activity, code, place…"></label>`;
      host.addEventListener("change", (e) => {
        if (e.target.id === "period") {
          state.period = e.target.value;
          state.page = 0;
          rebuildLines();
          buildFilterOptions();
          render();
          return;
        }
        const key = e.target.dataset.key;
        if (!key) return;
        state.filters[key] = e.target.value;
        FILTERS.filter((f) => f.dependsOn === key).forEach((f) => (state.filters[f.key] = ""));
        state.page = 0;
        buildFilterOptions();
        render();
      });
      let t;
      $("#q").addEventListener("input", (e) => {
        clearTimeout(t);
        t = setTimeout(() => {
          state.q = e.target.value.trim().toLowerCase();
          state.page = 0;
          buildFilterOptions();
          render();
        }, 180);
      });
      host.dataset.built = "1";
    }

    // Each dropdown lists values available under the *other* active filters.
    for (const f of FILTERS) {
      const sel = host.querySelector(`select[data-key="${f.key}"]`);
      const counts = new Map();
      for (const r of state.lines) {
        if (!matches(r, f.key)) continue;
        const v = r[f.key];
        if (v == null || v === "") continue;
        counts.set(v, (counts.get(v) || 0) + 1);
      }
      let values = [...counts.keys()];
      if (f.key === "status") values = STATUS_SEGS.map((s) => s.key).filter((k) => counts.has(k));
      else values.sort((a, b) => String(a).localeCompare(String(b)));

      const cur = state.filters[f.key];
      sel.innerHTML =
        `<option value="">All</option>` +
        values.map((v) => `<option value="${esc(v)}"${String(v) === cur ? " selected" : ""}>${esc(v)} (${counts.get(v)})</option>`).join("");
      if (cur && !values.map(String).includes(cur)) {
        sel.insertAdjacentHTML("beforeend", `<option value="${esc(cur)}" selected>${esc(cur)} (0)</option>`);
      }
    }
  }

  function clearAll() {
    Object.keys(state.filters).forEach((k) => (state.filters[k] = ""));
    state.q = "";
    state.period = "";
    $("#q").value = "";
    $("#period").value = "";
    state.page = 0;
    rebuildLines();
    buildFilterOptions();
    render();
  }

  function clearOne(key) {
    if (key === "period") {
      state.period = "";
      $("#period").value = "";
      rebuildLines();
    } else if (key === "q") {
      state.q = "";
      $("#q").value = "";
    } else {
      state.filters[key] = "";
      FILTERS.filter((f) => f.dependsOn === key).forEach((f) => (state.filters[f.key] = ""));
    }
    state.page = 0;
    buildFilterOptions();
    render();
  }

  // Active selections, in display order: [{ key, label, value }]
  function activeScope() {
    const out = [];
    if (state.period) out.push({ key: "period", label: "Period", value: periodLabel() });
    for (const f of FILTERS) if (state.filters[f.key]) out.push({ key: f.key, label: f.label, value: state.filters[f.key] });
    if (state.q) out.push({ key: "q", label: "Search", value: `“${state.q}”` });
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
          (i) => `<span class="chip"><span class="k">${esc(i.label)}:</span> <b>${esc(i.value)}</b>` +
            `<button type="button" data-clear="${i.key}" aria-label="Remove ${esc(i.label)} filter" title="Remove">×</button></span>`
        )
        .join("") +
      fixed.map((t) => `<span class="chip fixed"><span class="k">${t}</span></span>`).join("") +
      (items.length ? `<button type="button" class="clear-all" data-clear="*">Clear all</button>` : "");

    // Short tag on every panel so a chart is never read without its filter context.
    const tag = items.length ? items.map((i) => i.value).join(" · ") : "";
    document.querySelectorAll("[data-scope]").forEach((el) => {
      el.textContent = tag;
      el.title = tag ? "Filtered: " + tag : "";
    });
  }

  function toggleFilter(key, value) {
    state.filters[key] = state.filters[key] === value ? "" : value;
    FILTERS.filter((f) => f.dependsOn === key).forEach((f) => (state.filters[f.key] = ""));
    state.page = 0;
    buildFilterOptions();
    render();
  }

  // ---------- Aggregation ----------
  function countBy(rows, key) {
    const map = new Map();
    for (const r of rows) {
      const k = r[key];
      if (!map.has(k)) map.set(k, { key: k, label: k, counts: {}, total: 0 });
      const g = map.get(k);
      g.counts[r.status] = (g.counts[r.status] || 0) + 1;
      g.total++;
    }
    return [...map.values()].sort((a, b) => b.total - a.total);
  }
  const sum = (rows, k) => rows.reduce((n, r) => n + (r[k] || 0), 0);

  // ---------- Render ----------
  function render() {
    const rows = filtered();
    renderScope();
    renderKpis(rows);

    charts.stackedBars($("#by-program"), countBy(rows, "banner"), STATUS_SEGS, {
      activeKey: state.filters.banner,
      onSelect: (k) => toggleFilter("banner", k),
    });
    charts.stackedBars($("#by-province"), countBy(rows, "province"), STATUS_SEGS, {
      activeKey: state.filters.province,
      onSelect: (k) => toggleFilter("province", k),
    });

    const mfo = countBy(rows, "mfo");
    const topN = 12;
    charts.stackedBars($("#by-mfo"), mfo.slice(0, topN), STATUS_SEGS, {
      activeKey: state.filters.mfo,
      onSelect: (k) => toggleFilter("mfo", k),
    });
    $("#mfo-sub").textContent =
      mfo.length > topN ? `Top ${topN} of ${mfo.length} subprograms by activity lines` : "Activity lines per subprogram, by status";

    const months = MONTHS.map((label, i) => ({ label, full: MONTHS_FULL[i], values: { target: 0, accomplishment: 0 } }));
    for (const line of rows) for (const r of line.entries) if (r.month) months[r.month - 1].values[r.type]++;
    charts.groupedColumns($("#by-month"), months, [
      { key: "target", label: "Target entries", color: "var(--series-1)" },
      { key: "accomplishment", label: "Accomplishment entries", color: "var(--series-2)" },
    ]);

    renderTable(rows);
  }

  function renderKpis(rows) {
    const c = Object.fromEntries(STATUS_SEGS.map((s) => [s.key, 0]));
    rows.forEach((r) => c[r.status]++);
    const withTarget = rows.length - c[STATUS.NO_TARGET];
    const rate = withTarget ? c[STATUS.COMPLETED] / withTarget : null;
    const meterSegs = STATUS_SEGS.slice(0, 3)
      .filter((s) => c[s.key])
      .map((s) => `<span style="flex:${c[s.key]};background:${s.color}" title="${s.label}: ${c[s.key]}"></span>`)
      .join("");

    const tile = (seg, note) => `
      <div class="card tile">
        <div class="label"><span class="key" style="background:${seg.color}"></span>${seg.label}</div>
        <div class="value">${fmt(c[seg.key])}</div>
        <div class="note">${note}</div>
      </div>`;

    $("#kpis").innerHTML = `
      <div class="card tile hero">
        <div class="label">Completion rate · ${esc(periodLabel())}</div>
        <div class="value">${pct(rate)}</div>
        <div class="note">${fmt(c[STATUS.COMPLETED])} of ${fmt(withTarget)} targeted activity lines fully accomplished · ${fmt(sum(rows, "entryCount"))} sheet rows in view</div>
        <div class="meter" aria-hidden="true">${meterSegs}</div>
      </div>
      ${tile(statusMeta[STATUS.COMPLETED], withTarget ? pct(c[STATUS.COMPLETED] / withTarget) + " of targeted lines" : "&nbsp;")}
      ${tile(statusMeta[STATUS.PARTIAL], "Some accomplishment, below target")}
      ${tile(statusMeta[STATUS.PENDING], "Target set, nothing reported yet")}
      ${tile(statusMeta[STATUS.NO_TARGET], "Accomplishment reported without a matching target")}`;

    const tAmt = sum(rows, "targetAmount"), aAmt = sum(rows, "accomplishedAmount");
    const tBen = sum(rows, "targetBeneficiaries"), aBen = sum(rows, "beneficiaries");
    const male = sum(rows, "male"), female = sum(rows, "female");
    const ratio = (a, t) => (t ? pct(a / t) + " of target" : "No target amount");
    const fmtAmt = (n) => "₱" + n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

    $("#kpis2").innerHTML = `
      <div class="card tile">
        <div class="label">Amount (₱) — accomplished vs. target</div>
        <div class="value">${fmtAmt(aAmt)}</div>
        <div class="note">of ${fmtAmt(tAmt)} targeted · ${ratio(aAmt, tAmt)}</div>
        <div class="meter" aria-hidden="true"><span style="flex:${Math.min(aAmt, tAmt)};background:var(--series-1)"></span><span style="flex:${Math.max(tAmt - aAmt, 0)};background:transparent"></span></div>
      </div>
      <div class="card tile">
        <div class="label">Beneficiaries reached</div>
        <div class="value">${fmt(aBen)}</div>
        <div class="note">${fmt(male)} male · ${fmt(female)} female · ${tBen ? "target " + fmt(tBen) : "no beneficiary target entered"}</div>
      </div>
`;
  }

  function cell(r, col) {
    const v = r[col.key];
    switch (col.key) {
      case "activity":
        return `<td class="activity">${esc(v)}${r.activityCode ? ` <span class="code">#${esc(r.activityCode)}</span>` : ""}</td>`;
      case "target":
      case "accomplished":
      case "beneficiaries":
        return `<td class="num">${fmt(v)}</td>`;
      case "targetAmount":
      case "accomplishedAmount":
        return `<td class="num">${v ? v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "—"}</td>`;
      case "entryCount": {
        const open = state.expanded.has(r.key);
        return `<td class="num"><button type="button" class="linkish" data-expand="${esc(r.key)}" aria-expanded="${open}">${v} ${open ? "▾" : "▸"}</button></td>`;
      }
      case "percent":
        return `<td class="num">${pct(v)}</td>`;
      case "status": {
        const s = statusMeta[v];
        return `<td><span class="pill"><i style="background:${s.color}"></i>${s.icon} ${esc(v)}</span></td>`;
      }
      default:
        return `<td>${esc(v || "—")}</td>`;
    }
  }

  function sorted(rows) {
    const { key, dir } = state.sort;
    if (!key) return rows;
    return [...rows].sort((a, b) => {
      const x = a[key], y = b[key];
      if (x == null || x === "") return 1;
      if (y == null || y === "") return -1;
      return (typeof x === "number" ? x - y : String(x).localeCompare(String(y))) * dir;
    });
  }

  function renderTable(rows) {
    const all = sorted(rows);
    const pages = Math.max(1, Math.ceil(all.length / cfg.pageSize));
    state.page = Math.min(state.page, pages - 1);
    const slice = all.slice(state.page * cfg.pageSize, (state.page + 1) * cfg.pageSize);

    const head = COLUMNS.map((c) => {
      const sort = state.sort.key === c.key ? (state.sort.dir > 0 ? "ascending" : "descending") : "none";
      return `<th class="${c.num ? "num" : ""}" data-key="${c.key}" aria-sort="${sort}" tabindex="0">${c.label}</th>`;
    }).join("");
    const body = slice.length
      ? slice.map((r) => `<tr>${COLUMNS.map((c) => cell(r, c)).join("")}</tr>` + (state.expanded.has(r.key) ? entriesRow(r) : "")).join("")
      : `<tr><td colspan="${COLUMNS.length}" class="empty">No items match the current filters.</td></tr>`;

    $("#table").innerHTML = `<thead><tr>${head}</tr></thead><tbody>${body}</tbody>`;
    $("#table-count").textContent = `${fmt(all.length)} activity lines (${periodLabel().toLowerCase()}) — each combines the TARGET and ACCOMPLISHMENT rows for the same program, MFO, location and activity. Click the Entries count to see the rows.`;
    $("#pager").innerHTML = `
      <span>${all.length ? `Showing ${fmt(state.page * cfg.pageSize + 1)}–${fmt(state.page * cfg.pageSize + slice.length)} of ${fmt(all.length)}` : ""}</span>
      <span class="btns">
        <button type="button" data-p="prev" ${state.page === 0 ? "disabled" : ""}>Previous</button>
        <span style="align-self:center">Page ${state.page + 1} of ${pages}</span>
        <button type="button" data-p="next" ${state.page >= pages - 1 ? "disabled" : ""}>Next</button>
      </span>`;
  }

  function entriesRow(line) {
    const amt = (n) => (n ? n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "—");
    const rows = line.entries
      .map(
        (e) => `<tr>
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
    return `<tr class="entries"><td colspan="${COLUMNS.length}">
      <table class="sub-table"><thead><tr><th>Sheet row</th><th>Report type</th><th>Month</th><th class="num">Quantity</th><th class="num">Amount (₱)</th><th class="num">Beneficiaries</th><th class="num">Groups</th><th>Category</th></tr></thead>
      <tbody>${rows}</tbody></table></td></tr>`;
  }

  function onSort(key) {
    if (state.sort.key === key) state.sort.dir = -state.sort.dir;
    else state.sort = { key, dir: 1 };
    renderTable(filtered());
  }

  function exportCsv() {
    const rows = sorted(filtered());
    const q = (v) => {
      const s = v == null ? "" : String(v);
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const lines = [COLUMNS.map((c) => q(c.label)).join(",")].concat(
      rows.map((r) =>
        COLUMNS.map((c) => {
          if (c.key === "percent") return q(r.percent == null ? "" : Math.round(r.percent * 1000) / 10);
          if (c.key === "activity") return q((r.activityCode ? r.activityCode + "." : "") + r.activity);
          return q(r[c.key]);
        }).join(",")
      )
    );
    const blob = new Blob(["﻿" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `fod-monitoring-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  // ---------- Init ----------
  document.addEventListener("DOMContentLoaded", () => {
    document.title = cfg.title;
    $("#title").textContent = cfg.title;
    $("#subtitle").textContent = cfg.subtitle;
    $("#refresh").addEventListener("click", refresh);
    $("#export").addEventListener("click", exportCsv);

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

    $("#scope").addEventListener("click", (e) => {
      const b = e.target.closest("[data-clear]");
      if (!b) return;
      b.dataset.clear === "*" ? clearAll() : clearOne(b.dataset.clear);
    });

    const guide = $("#guide");
    $("#guide-open").addEventListener("click", () => guide.showModal());
    $("#guide-close").addEventListener("click", () => guide.close());
    guide.addEventListener("click", (e) => {
      if (e.target === guide) guide.close(); // click on backdrop
    });

    $("#table").addEventListener("click", (e) => {
      const btn = e.target.closest("button[data-expand]");
      if (btn) {
        const k = btn.dataset.expand;
        state.expanded.has(k) ? state.expanded.delete(k) : state.expanded.add(k);
        renderTable(filtered());
        return;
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
      renderTable(filtered());
      $(".table-scroll").scrollTop = 0;
    });
    // Load data only after sign-in (see auth.js).
    window.FOD.auth.whenAuthenticated(() => {
      // Show the guide once to first-time users, after they sign in.
      if (!localStorage.getItem("fod-guide-seen")) {
        localStorage.setItem("fod-guide-seen", "1");
        guide.showModal();
      }
      refresh();
      startAutoRefresh();
    });
  });
})();
