// Data source layer. Everything else in the dashboard consumes the normalized
// shapes produced here. To switch to our own system later, replace fetchRaw()/normalize()
// with an API call that returns records of the same shape; aggregate() can stay.
//
// Record (one sheet row):
// { type: "target" | "accomplishment", banner, mfo, mfoGroup, province, provinceCode,
//   municipality, municipalityCode, activity, activityCode, unit,
//   quantity, amount, male, female, beneficiaries, groups, month (1-12|null), quarter (1-4|null),
//   category, sheetRow }
//
// Line (records combined per program + MFO + location + activity):
// { key, banner, mfo, …location/activity fields…, target, accomplished, percent, status,
//   targetAmount, accomplishedAmount, targetBeneficiaries, targetMale, targetFemale,
//   beneficiaries, male, female,
//   targetGroups, groups, entries: Record[], entryCount }
window.FOD = window.FOD || {};

(function () {
  const cfg = window.FOD.config;

  // Completion levels (keys stored on each line; labels and colours live in app.js / config.js).
  const STATUS = {
    DONE: "done", // Nakdeng — 100% or more of target
    NEARLY: "nearly", // Makmakdeng — 90–99%
    PARTIAL: "partial", // Daan makdeng — 50–89%
    BEHIND: "behind", // Manrugi pay lang — 0–49%
    NO_TARGET: "notarget", // accomplishment reported without a target
  };

  const NOT_SPECIFIED = "(Not specified)";
  const clean = (s) => (s || "").replace(/\s+/g, " ").trim();

  function toNumber(s) {
    const v = clean(s).replace(/,/g, "");
    if (v === "") return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }

  // "10.October" -> 10
  function toMonth(s) {
    const m = clean(s).match(/^(\d{1,2})\./);
    const n = m ? Number(m[1]) : null;
    return n >= 1 && n <= 12 ? n : null;
  }

  // "1400100000.Abra" -> { code: "1400100000", name: "Abra" }
  function splitCoded(s) {
    const v = clean(s);
    const m = v.match(/^(\d{6,})\.(.+)$/);
    if (m) return { code: m[1], name: m[2].trim() };
    if (/^region[_ ]wide$/i.test(v)) return { code: "", name: "Region-wide" };
    if (/^province[_ ]wide$/i.test(v)) return { code: "", name: "Province-wide" };
    return { code: "", name: v };
  }

  // "259.Rice Information Campaign - (number)" -> code 259, name, unit "number"
  function splitActivity(s) {
    let v = clean(s);
    let code = "";
    let unit = "";
    const c = v.match(/^(\d+)\.(.*)$/);
    if (c) {
      code = c[1];
      v = c[2].trim();
    }
    const u = v.match(/\s*-\s*\(([^()]+)\)\s*$/);
    if (u) {
      unit = u[1].trim();
      v = v.slice(0, u.index).trim();
    }
    return { code, name: v, unit };
  }

  function statusOf(target, accomplished) {
    if (!target) return accomplished ? STATUS.NO_TARGET : STATUS.BEHIND;
    const p = (accomplished || 0) / target;
    if (p >= 1) return STATUS.DONE;
    if (p >= 0.9) return STATUS.NEARLY;
    if (p >= 0.5) return STATUS.PARTIAL;
    return STATUS.BEHIND;
  }

  function normalize(rows) {
    const c = cfg.columns;
    const out = [];
    rows.forEach((r, i) => {
      if (i === 0) return; // header
      const get = (k) => (c[k] < r.length ? r[c[k]] : "");
      const typeRaw = clean(get("reportType")).toUpperCase();
      const type = typeRaw.startsWith("ACC") ? "accomplishment" : typeRaw.startsWith("TAR") ? "target" : null;
      const act = splitActivity(get("activity"));
      if (!type || !act.name) return; // blank or malformed row

      const prov = splitCoded(get("province"));
      const mun = splitCoded(get("municipality"));
      const male = toNumber(get("male")) || 0;
      const female = toNumber(get("female")) || 0;
      const month = toMonth(get("month"));

      out.push({
        type,
        sheetRow: i + 1,
        banner: clean(get("banner")).replace(/_PROGRAM$/, "") || NOT_SPECIFIED,
        mfo: clean(get("mfo")) || NOT_SPECIFIED,
        mfoGroup: clean(get("mfoGroup")),
        province: prov.name || NOT_SPECIFIED,
        provinceCode: prov.code,
        municipality: mun.name || NOT_SPECIFIED,
        municipalityCode: mun.code,
        activity: act.name,
        activityCode: act.code,
        activityKey: clean(get("activity")).toLowerCase(),
        unit: (act.unit || clean(get("unit")) || "—").toLowerCase(),
        quantity: toNumber(get("quantity")) || 0,
        amount: (toNumber(get("amount")) || 0) * (cfg.amountMultiplier || 1),
        male,
        female,
        beneficiaries: Math.max(toNumber(get("total")) || 0, male + female),
        groups: toNumber(get("groups")) || 0,
        month,
        quarter: month ? Math.ceil(month / 3) : null,
        category: clean(get("category")),
      });
    });
    return out;
  }

  // Combine every TARGET and ACCOMPLISHMENT row for the same program + MFO + location + activity.
  function aggregate(records) {
    const lines = new Map();
    for (const r of records) {
      const key = [r.banner, r.mfo, r.province, r.municipality, r.activityKey].join("|");
      let l = lines.get(key);
      if (!l) {
        l = {
          key,
          banner: r.banner,
          mfo: r.mfo,
          mfoGroup: r.mfoGroup,
          province: r.province,
          municipality: r.municipality,
          activity: r.activity,
          activityCode: r.activityCode,
          unit: r.unit,
          target: 0,
          accomplished: 0,
          targetAmount: 0,
          accomplishedAmount: 0,
          targetBeneficiaries: 0,
          targetMale: 0,
          targetFemale: 0,
          beneficiaries: 0,
          male: 0,
          female: 0,
          targetGroups: 0,
          groups: 0,
          hasTarget: false,
          entries: [],
        };
        lines.set(key, l);
      }
      if (r.type === "target") {
        l.hasTarget = true;
        l.target += r.quantity;
        l.targetAmount += r.amount;
        l.targetBeneficiaries += r.beneficiaries;
        l.targetMale += r.male;
        l.targetFemale += r.female;
        l.targetGroups += r.groups;
      } else {
        l.accomplished += r.quantity;
        l.accomplishedAmount += r.amount;
        l.beneficiaries += r.beneficiaries;
        l.male += r.male;
        l.female += r.female;
        l.groups += r.groups;
      }
      l.entries.push(r);
    }
    for (const l of lines.values()) {
      if (!l.hasTarget) l.target = null;
      l.percent = l.target ? l.accomplished / l.target : null;
      l.status = statusOf(l.target, l.accomplished);
      l.entries.sort((a, b) => (a.month || 13) - (b.month || 13) || (a.type < b.type ? 1 : -1));
      l.entryCount = l.entries.length;
    }
    return [...lines.values()];
  }

  async function fetchRaw() {
    // Cache-buster so the browser never serves a stale copy; Google itself caches ~5 min.
    const url = cfg.sheetCsvUrl + (cfg.sheetCsvUrl.includes("?") ? "&" : "?") + "_=" + Date.now();
    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok) throw new Error("Sheet request failed (HTTP " + res.status + ")");
    const text = await res.text();
    if (/^\s*<!DOCTYPE html/i.test(text)) {
      throw new Error("The sheet returned a sign-in page. Check that the tab is still published to the web as CSV.");
    }
    return text;
  }

  async function load() {
    try {
      const text = await fetchRaw();
      const records = normalize(window.FOD.parseCsv(text));
      const fetchedAt = new Date().toISOString();
      try {
        localStorage.setItem(cfg.cacheKey, JSON.stringify({ fetchedAt, text }));
      } catch (_) {
        /* storage full or disabled — non-fatal */
      }
      return { records, fetchedAt, fromCache: false };
    } catch (err) {
      const cached = localStorage.getItem(cfg.cacheKey);
      if (cached) {
        const { fetchedAt, text } = JSON.parse(cached);
        return { records: normalize(window.FOD.parseCsv(text)), fetchedAt, fromCache: true, error: err };
      }
      throw err;
    }
  }

  window.FOD.STATUS = STATUS;
  window.FOD.dataSource = { load, normalize, aggregate, statusOf };
})();
