// Small dependency-free chart helpers (HTML/SVG), crop icons and a shared tooltip.
window.FOD = window.FOD || {};

(function () {
  const esc = (s) =>
    String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmt = (n) => (n == null ? "—" : Number(n).toLocaleString("en-US", { maximumFractionDigits: 2 }));
  // Rounded down, so 99.6% shows as 99% and never reads as "complete".
  const pct = (x) => (x == null || !Number.isFinite(x) ? "—" : Math.floor(x * 100 + 1e-9) + "%");

  // ---------- Crop / program icons (24×24, stroke = currentColor) ----------
  const ICONS = {
    rice:
      '<path d="M6 22c1-6 3-11 7-14.5 2.2-2 4.6-2.6 6.5-1.6"/><path d="M8.4 14.2C6 13.2 4 13.5 2.5 15"/>' +
      '<ellipse cx="12.2" cy="9.3" rx="1.7" ry=".95" transform="rotate(-48 12.2 9.3)"/>' +
      '<ellipse cx="14.8" cy="6.9" rx="1.7" ry=".95" transform="rotate(-30 14.8 6.9)"/>' +
      '<ellipse cx="17.8" cy="5.4" rx="1.7" ry=".95" transform="rotate(-8 17.8 5.4)"/>' +
      '<ellipse cx="20.2" cy="7.6" rx="1.7" ry=".95" transform="rotate(70 20.2 7.6)"/>' +
      '<ellipse cx="10.3" cy="12" rx="1.7" ry=".95" transform="rotate(-60 10.3 12)"/>',
    corn:
      '<path d="M12 2.5c2.6 0 4.2 3.6 4.2 8.2S14.6 19 12 19s-4.2-3.7-4.2-8.3S9.4 2.5 12 2.5z"/>' +
      '<path d="M8 7.5h8M7.8 11h8.4M8.2 14.5h7.6M12 2.5V19"/>' +
      '<path d="M8 13c-2.8 1.2-4 4.3-4 8.5 3.2 0 6.2-1 8-2.5"/><path d="M16 13c2.8 1.2 4 4.3 4 8.5-3.2 0-6.2-1-8-2.5"/>',
    vegetable:
      '<path d="M2.3 21.7s9.9-3.5 12.7-6.4a4.5 4.5 0 0 0-6.4-6.3C5.8 11.8 2.3 21.7 2.3 21.7z"/>' +
      '<path d="M8.6 14 6.6 12M15.3 15l-2.4-2.5"/><path d="M22 9s-1.3-2-3.5-2C16.9 7 15 9 15 9s1.3 2 3.5 2S22 9 22 9z"/>' +
      '<path d="M15 2s-2 1.3-2 3.5S15 9 15 9s2-1.8 2-3.5C17 3.3 15 2 15 2z"/>',
    sprout:
      '<path d="M12 21v-9"/><path d="M12 12c0-4-3-6.5-7.5-6.5 0 4.3 3 6.5 7.5 6.5z"/>' +
      '<path d="M12 14.5c0-4.6 3-7.5 7.5-7.5 0 4.6-3 7.5-7.5 7.5z"/><path d="M7 21h10"/>',
    leaf: '<path d="M5 19.5C5 10.5 11 5 20 5c0 9-5.5 14.5-14 14.5"/><path d="M4 21c3.5-5 7-8.5 11.5-11"/>',
    livestock:
      '<path d="M7.2 7.5C5 7.6 3 6.6 2.8 4.6c2 0 3.6.4 4.8 1.5"/><path d="M16.8 7.5c2.2.1 4.2-.9 4.4-2.9-2 0-3.6.4-4.8 1.5"/>' +
      '<path d="M7.5 6.2h9L16 12.5c0 2 1.2 3 1.2 5a3.3 3.3 0 0 1-3.3 3.3H10a3.3 3.3 0 0 1-3.3-3.3c0-2 1.3-3 1.3-5z"/>' +
      '<path d="M10 17.2h.01M14 17.2h.01M9.6 10.3h.01M14.4 10.3h.01" stroke-width="2.4"/>',
    pot:
      '<path d="M6.5 14h11l-1.6 7H8.1z"/><path d="M12 14V9"/><path d="M12 10.5c0-3.4-2.2-5.5-5.5-5.5 0 3.3 2.2 5.5 5.5 5.5z"/>' +
      '<path d="M12 9c0-3.4 2.2-5.5 5.5-5.5 0 3.3-2.2 5.5-5.5 5.5z"/>',
    mountain: '<path d="M2 20 9 7.5l4.2 6.6 2.8-3.9L22 20z"/><path d="m6.8 11.3 2.2 1.7 1.8-1.5"/><path d="M2 20h20"/>',
    basket: '<path d="M3 10h18l-2 10H5z"/><path d="M7.5 10 10 4M16.5 10 14 4"/><path d="M8.5 13.5v3.5M12 13.5v3.5M15.5 13.5v3.5"/>',
    cloud:
      '<path d="M7 15a4 4 0 0 1 .4-8 5.2 5.2 0 0 1 9.9 1.6A3.3 3.3 0 0 1 17 15z"/><path d="m9 18-1 2.5M13 18l-1 2.5M17 18l-1 2.5"/>',
    shield: '<path d="M12 3 20 6v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="m8.5 12 2.5 2.5 4.5-5"/>',
    cluster:
      '<circle cx="12" cy="5.5" r="2.5"/><circle cx="5.5" cy="17.5" r="2.5"/><circle cx="18.5" cy="17.5" r="2.5"/>' +
      '<path d="m10.8 7.8-4 7.4M13.2 7.8l4 7.4M8 17.5h8"/>',
    road: '<path d="M8.5 3 4 21M15.5 3 20 21"/><path d="M12 4v3M12 10.5v3M12 17v3"/>',
  };
  const icon = (name, cls = "ico") =>
    `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${
      ICONS[name] || ICONS.sprout
    }</svg>`;

  // ---------- Tooltip ----------
  let tipEl;
  function tip() {
    if (!tipEl) {
      tipEl = document.createElement("div");
      tipEl.className = "tooltip";
      tipEl.hidden = true;
      tipEl.setAttribute("role", "tooltip");
    }
    // Re-attach so the tooltip is visible in fullscreen mode too.
    const host = document.fullscreenElement || document.body;
    if (tipEl.parentNode !== host) host.appendChild(tipEl);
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
    if (tipEl) tipEl.hidden = true;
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
      .map((it) => `<span><i style="background:${it.color}"></i>${esc(it.label)}${it.sub ? ` <em>${esc(it.sub)}</em>` : ""}</span>`)
      .join("")}</div>`;
  }

  // ---------- Completion ring (donut of level counts) ----------
  // segs: [{ color, value, label }]
  function ring(segs, { size = 132, stroke = 14, center = "", caption = "" } = {}) {
    const r = (size - stroke) / 2;
    const c = 2 * Math.PI * r;
    const total = segs.reduce((n, s) => n + s.value, 0) || 1;
    let off = 0;
    const gap = segs.filter((s) => s.value).length > 1 ? 1.5 : 0;
    const arcs = segs
      .filter((s) => s.value)
      .map((s) => {
        const len = (s.value / total) * c;
        const a = `<circle r="${r}" cx="${size / 2}" cy="${size / 2}" fill="none" stroke="${s.color}" stroke-width="${stroke}"
          stroke-dasharray="${Math.max(len - gap, 0.01)} ${c}" stroke-dashoffset="${-off}"><title>${esc(s.label)}: ${fmt(s.value)}</title></circle>`;
        off += len;
        return a;
      })
      .join("");
    return `<div class="ring" style="width:${size}px;height:${size}px">
      <svg viewBox="0 0 ${size} ${size}" style="transform:rotate(-90deg)">
        <circle r="${r}" cx="${size / 2}" cy="${size / 2}" fill="none" stroke="var(--grid)" stroke-width="${stroke}"/>${arcs}
      </svg>
      <div class="ring-center"><b>${center}</b>${caption ? `<span>${esc(caption)}</span>` : ""}</div>
    </div>`;
  }

  // ---------- Stacked horizontal bars ----------
  // rows: [{ key, label, counts: {segKey: n}, total }]
  // segs: [{ key, label, color }]
  // opts: { activeKey, onSelect, endLabel(row) -> html, tipFooter(row) -> html, iconOf(row) -> html }
  function stackedBars(container, rows, segs, opts = {}) {
    if (!rows.length) {
      container.innerHTML = `<div class="empty">No items match the current filters.</div>`;
      return;
    }
    const max = Math.max(...rows.map((r) => r.total), 1);
    const ak = opts.activeKey;
    const isAct = (k) => (Array.isArray(ak) ? ak.includes(k) : ak != null && ak !== "" && ak === k);
    container.innerHTML =
      legend(segs) +
      `<div class="hbars${rows.some((r) => isAct(r.key)) ? " has-active" : ""}">${rows
        .map(
          (r, i) => `
        <div class="name${isAct(r.key) ? " active" : ""}" data-i="${i}" title="${esc(r.label)}">${opts.iconOf ? opts.iconOf(r) : ""}<span>${esc(r.label)}</span></div>
        <div class="track${isAct(r.key) ? " active" : ""}" data-i="${i}" tabindex="0" role="button" aria-label="${esc(r.label)}: ${r.total} activity lines">
          <div class="stack" style="width:${(r.total / max) * 100}%">${segs
            .filter((s) => r.counts[s.key])
            .map((s) => `<span style="flex:${r.counts[s.key]};background:${s.color}"></span>`)
            .join("")}</div>
          <span class="total">${opts.endLabel ? opts.endLabel(r) : fmt(r.total)}</span>
        </div>`
        )
        .join("")}</div>` +
      (opts.onSelect ? `<div class="hint">Click a bar to filter the dashboard by it; click again to clear.</div>` : "");

    container.querySelectorAll("[data-i]").forEach((el) => {
      const r = rows[+el.dataset.i];
      if (el.classList.contains("track")) {
        bindTip(
          el,
          () =>
            `<div class="t-title">${esc(r.label)}</div>` +
            segs.map((s) => tipRow(s.label, fmt(r.counts[s.key] || 0), s.color)).join("") +
            (opts.tipFooter ? opts.tipFooter(r) : "")
        );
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
  // data: [{ label, full, values: {seriesKey: n} }], series: [{ key, label, color }]
  // opts: { tipFooter(d) -> html, ariaLabel }
  function groupedColumns(container, data, series, opts = {}) {
    const W = opts.width || 760, H = opts.height || 260, m = { t: 14, r: 8, b: 26, l: 52 };
    const iw = W - m.l - m.r, ih = H - m.t - m.b;
    const maxV = Math.max(1, ...data.flatMap((d) => series.map((s) => d.values[s.key] || 0)));
    const step = niceStep(maxV / 4);
    const top = Math.ceil(maxV / step) * step;
    const y = (v) => m.t + ih - (v / top) * ih;
    const band = iw / data.length;
    const barW = Math.min(20, (band - 12) / series.length - 2);
    const groupW = series.length * barW + (series.length - 1) * 2;
    const short = (v) => (v >= 1e6 ? fmt(Math.round(v / 1e5) / 10) + "M" : v >= 1e4 ? fmt(Math.round(v / 100) / 10) + "k" : fmt(v));

    let g = "";
    for (let v = 0; v <= top; v += step) {
      g += `<line class="${v === 0 ? "baseline" : "gridline"}" x1="${m.l}" x2="${W - m.r}" y1="${y(v)}" y2="${y(v)}"/>`;
      g += `<text x="${m.l - 6}" y="${y(v) + 4}" text-anchor="end">${short(v)}</text>`;
    }
    data.forEach((d, i) => {
      const x0 = m.l + i * band + (band - groupW) / 2;
      series.forEach((s, j) => {
        const v = d.values[s.key] || 0;
        if (!v) return;
        const x = x0 + j * (barW + 2);
        const h = Math.max((v / top) * ih, 1);
        g += `<path d="${roundedTopRect(x, m.t + ih - h, barW, h, Math.min(4, h))}" fill="${s.color}"/>`;
      });
      g += `<text x="${m.l + i * band + band / 2}" y="${H - 8}" text-anchor="middle">${esc(d.label)}</text>`;
      g += `<rect class="hit" data-i="${i}" x="${m.l + i * band}" y="${m.t}" width="${band}" height="${ih}" tabindex="0"/>`;
    });

    container.innerHTML =
      legend(series) + `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(opts.ariaLabel || "Values by month")}">${g}</svg>`;
    container.querySelectorAll("rect.hit").forEach((el) => {
      const d = data[+el.dataset.i];
      bindTip(
        el,
        () =>
          `<div class="t-title">${esc(d.full || d.label)}</div>` +
          series.map((s) => tipRow(s.label, fmt(d.values[s.key] || 0), s.color)).join("") +
          (opts.tipFooter ? opts.tipFooter(d) : "")
      );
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

  window.FOD.charts = { stackedBars, groupedColumns, ring, legend, bindTip, tipRow, icon, esc, fmt, pct };
})();
