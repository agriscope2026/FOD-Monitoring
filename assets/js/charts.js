// Small dependency-free chart helpers (HTML/SVG) + shared tooltip.
window.FOD = window.FOD || {};

(function () {
  const esc = (s) =>
    String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmt = (n) => (n == null ? "—" : Number(n).toLocaleString("en-US", { maximumFractionDigits: 2 }));
  const pct = (x) => (x == null ? "—" : Math.round(x * 100) + "%");

  // ---------- Tooltip ----------
  let tipEl;
  function tip() {
    if (!tipEl) {
      tipEl = document.createElement("div");
      tipEl.className = "tooltip";
      tipEl.hidden = true;
      tipEl.setAttribute("role", "tooltip");
      document.body.appendChild(tipEl);
    }
    return tipEl;
  }
  function showTip(html, evt) {
    const t = tip();
    t.innerHTML = html;
    t.hidden = false;
    moveTip(evt);
  }
  function moveTip(evt) {
    const t = tip();
    const pad = 14;
    const { innerWidth: w, innerHeight: h } = window;
    const r = t.getBoundingClientRect();
    let x = evt.clientX + pad;
    let y = evt.clientY + pad;
    if (x + r.width > w - 8) x = evt.clientX - r.width - pad;
    if (y + r.height > h - 8) y = evt.clientY - r.height - pad;
    t.style.left = x + "px";
    t.style.top = y + "px";
  }
  function hideTip() {
    tip().hidden = true;
  }
  function bindTip(el, htmlFn) {
    el.addEventListener("mouseenter", (e) => showTip(htmlFn(), e));
    el.addEventListener("mousemove", moveTip);
    el.addEventListener("mouseleave", hideTip);
    el.addEventListener("focus", () => {
      const r = el.getBoundingClientRect();
      showTip(htmlFn(), { clientX: r.left + r.width / 2, clientY: r.bottom });
    });
    el.addEventListener("blur", hideTip);
  }
  const tipRow = (label, value, color) =>
    `<div class="t-row"><span>${color ? `<i style="background:${color}"></i>` : ""}${esc(label)}</span><b>${value}</b></div>`;

  // ---------- Legend ----------
  function legend(items) {
    return `<div class="legend">${items
      .map((it) => `<span><i style="background:${it.color}"></i>${esc(it.label)}</span>`)
      .join("")}</div>`;
  }

  // ---------- Stacked horizontal bars ----------
  // rows: [{ key, label, counts: {segKey: n}, total }]
  // segs: [{ key, label, color }]
  function stackedBars(container, rows, segs, opts = {}) {
    if (!rows.length) {
      container.innerHTML = `<div class="empty">No items match the current filters.</div>`;
      return;
    }
    const max = Math.max(...rows.map((r) => r.total), 1);
    container.innerHTML =
      legend(segs) +
      `<div class="hbars">${rows
        .map(
          (r, i) => `
        <div class="name${opts.activeKey === r.key ? " active" : ""}" data-i="${i}" title="${esc(r.label)}">${esc(r.label)}</div>
        <div class="track" data-i="${i}" tabindex="0" role="button" aria-label="${esc(r.label)}: ${r.total} items">
          <div class="stack" style="width:${(r.total / max) * 100}%">${segs
            .filter((s) => r.counts[s.key])
            .map((s) => `<span style="flex:${r.counts[s.key]};background:${s.color}"></span>`)
            .join("")}</div>
          <span class="total">${fmt(r.total)}</span>
        </div>`
        )
        .join("")}</div>` +
      (opts.onSelect ? `<div class="hint">Click a bar to filter the dashboard by it; click again to clear.</div>` : "");

    container.querySelectorAll("[data-i]").forEach((el) => {
      const r = rows[+el.dataset.i];
      if (el.classList.contains("track")) {
        bindTip(el, () => {
          const done = r.counts.Completed || 0;
          const withTarget = r.total - (r.counts["No target set"] || 0);
          return (
            `<div class="t-title">${esc(r.label)}</div>` +
            segs.map((s) => tipRow(s.label, fmt(r.counts[s.key] || 0), s.color)).join("") +
            `<div class="t-row" style="margin-top:4px"><span>Completion rate</span><b>${withTarget ? pct(done / withTarget) : "—"}</b></div>`
          );
        });
      }
      if (opts.onSelect) {
        el.addEventListener("click", () => opts.onSelect(r.key));
        el.addEventListener("keydown", (e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            opts.onSelect(r.key);
          }
        });
      }
    });
  }

  // ---------- Grouped columns by month ----------
  // data: [{ label, values: {seriesKey: n} }], series: [{ key, label, color }]
  function groupedColumns(container, data, series) {
    const W = 640, H = 240, m = { t: 12, r: 8, b: 26, l: 40 };
    const iw = W - m.l - m.r, ih = H - m.t - m.b;
    const maxV = Math.max(1, ...data.flatMap((d) => series.map((s) => d.values[s.key] || 0)));
    const step = niceStep(maxV / 4);
    const top = Math.ceil(maxV / step) * step;
    const y = (v) => m.t + ih - (v / top) * ih;
    const band = iw / data.length;
    const barW = Math.min(16, (band - 10) / series.length - 2);
    const groupW = series.length * barW + (series.length - 1) * 2;

    let g = "";
    for (let v = 0; v <= top; v += step) {
      g += `<line class="${v === 0 ? "baseline" : "gridline"}" x1="${m.l}" x2="${W - m.r}" y1="${y(v)}" y2="${y(v)}"/>`;
      g += `<text x="${m.l - 6}" y="${y(v) + 4}" text-anchor="end">${fmt(v)}</text>`;
    }
    data.forEach((d, i) => {
      const x0 = m.l + i * band + (band - groupW) / 2;
      series.forEach((s, j) => {
        const v = d.values[s.key] || 0;
        if (!v) return;
        const x = x0 + j * (barW + 2);
        const h = (v / top) * ih;
        g += `<path d="${roundedTopRect(x, y(v), barW, h, Math.min(4, h))}" fill="${s.color}"/>`;
      });
      g += `<text x="${m.l + i * band + band / 2}" y="${H - 8}" text-anchor="middle">${esc(d.label)}</text>`;
      g += `<rect class="hit" data-i="${i}" x="${m.l + i * band}" y="${m.t}" width="${band}" height="${ih}" tabindex="0"/>`;
    });

    container.innerHTML = legend(series) + `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Line items by month">${g}</svg>`;
    container.querySelectorAll("rect.hit").forEach((el) => {
      const d = data[+el.dataset.i];
      bindTip(el, () => `<div class="t-title">${esc(d.full || d.label)}</div>` + series.map((s) => tipRow(s.label, fmt(d.values[s.key] || 0), s.color)).join(""));
    });
  }

  function niceStep(raw) {
    const p = Math.pow(10, Math.floor(Math.log10(Math.max(raw, 1))));
    const n = raw / p;
    return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
  }
  function roundedTopRect(x, y, w, h, r) {
    return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
  }

  window.FOD.charts = { stackedBars, groupedColumns, bindTip, esc, fmt, pct };
})();
