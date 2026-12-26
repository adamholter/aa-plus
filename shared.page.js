// Logic both halves of the extension need: the page-side bridge (page.js) and the UI (content.js, popup.js).
// Loaded into each world separately; nothing here touches the DOM.
// eslint-disable-next-line no-unused-vars
var __aaPlusShared = (() => {
  /** Reasoning efforts, lowest first. `default` is a model with a single configuration: it is always shown. */
  const EFFORTS = ["none", "minimal", "low", "medium", "high", "xhigh", "max"];
  const RANK = { none: 0, minimal: 1, low: 2, medium: 3, default: 3.5, high: 4, xhigh: 5, max: 6 };
  const EFFORT_LABEL = { none: "None", minimal: "Minimal", low: "Low", medium: "Medium", high: "High", xhigh: "XHigh", max: "Max" };
  const THEMES = ["auto", "light", "dark"], RADAR_SIZES = [3, 4, 6];
  /** Model age filter, in months. "all" keeps every model. */
  const RELEASED = ["all", "3", "6", "12", "24"], WEIGHTS = ["all", "open", "closed"];
  const ADVANCED = { costSource: "aa", timeSource: "aa", released: "all", weights: "all", labsOff: [], planOnly: false, freeTiers: false, reading: null };
  const DEFAULTS = { pricing: "plan", plans: {}, efforts: { mode: "highest", list: [] }, chart: true, radar: true, radarTop: 4, radarPicks: null, theme: "auto", ...ADVANCED };
  /** Monthly budgets per lab, as on Priors: each picks every lab's highest regular first-party plan up to that fee (Priors sends the picks). */
  const TIERS = [20, 100, 200];

  /** AA names a model's configuration in its `suffix`: "Max, Default Fallback", "Non-reasoning", "Reasoning", none at all. */
  function effortOf(suffix) {
    const first = String(suffix ?? "").toLowerCase().split(",")[0].trim();
    if (first in RANK && first !== "default") return first;
    return first === "non-reasoning" ? "none" : "default";
  }

  /**
   * Which of one model's configurations to show. `rows`: [{ id, eff, ii }] for a single model.
   * - highest: its highest effort (what AA calls Max).
   * - default: the one AA marks as the API default, when it marks one; otherwise as highest.
   * - pick: every configuration at a picked effort.
   * A configuration AA has not scored (`ii` null) is never chosen over one it has.
   */
  function choose(rows, efforts, defaultIds) {
    const scored = rows.filter((r) => r.ii != null), pool = scored.length ? scored : rows;
    const top = () => pool.reduce((a, b) => (RANK[b.eff] - RANK[a.eff] || (b.ii ?? -1) - (a.ii ?? -1)) > 0 ? b : a);
    if (!pool.length) return [];
    if (efforts?.mode === "pick" && efforts.list?.length) return pool.filter((r) => r.eff === "default" || efforts.list.includes(r.eff));
    if (efforts?.mode === "default") { const marked = pool.find((r) => defaultIds?.has(r.id)); return [marked ?? top()]; }
    return [top()];
  }

  /**
   * The share of API price a subscriber pays for this model; null when no plan sells it. In order: the plan picked for its lab, when
   * that plan sells it; the chosen reading of its plan rate; free, when free tiers count; its own default plan. `cfg` holds the settings.
   * Costs from another source are at today's list price, so they take the list share where Artificial Analysis's needed an adjusted one.
   */
  function share(prices, cfg, slug) {
    const id = prices?.slugs?.[slug], m = id && prices.models?.[id];
    if (!m) return null;
    const listed = !!cfg?.costSource && cfg.costSource !== "aa", of = (p) => (listed ? p?.l : undefined) ?? p?.r;
    const on = m.plans?.[cfg?.plans?.[m.lab]];
    if (on) return of(on);
    const read = cfg?.reading ? m.readings?.[cfg.reading] : null;
    if (read) return read.r;
    if (m.free && cfg?.freeTiers) return 0;
    return m.r > 0 ? of(m) : null;
  }

  /** Keep only the shapes the UI reads from Priors' `/api/plan-prices`. A free tier is not a price: a free model uses its paid plan. */
  function adoptPrices(data, at) {
    const models = {}, slugs = {};
    for (const m of Array.isArray(data?.models) ? data.models : []) {
      const p = m.free ? m.paid : m;
      if (!m.free && !(p?.ratio > 0)) continue;
      models[m.id] = {
        name: String(m.name), lab: String(m.lab), r: p?.ratio > 0 ? p.ratio : 0, l: p?.listRatio > 0 ? p.listRatio : undefined, free: !!m.free, plan: String(p?.plan ?? m.plan), fee: Number.isFinite(p?.feeUsd) ? p.feeUsd : undefined, conf: String(p?.confidence ?? m.confidence),
        plans: m.plans ? Object.fromEntries(Object.entries(m.plans).filter(([, v]) => v?.ratio > 0).map(([k, v]) => [k, { r: v.ratio, l: v.listRatio > 0 ? v.listRatio : undefined, fee: Number.isFinite(v.feeUsd) ? v.feeUsd : undefined }])) : undefined,
        readings: Array.isArray(m.readings) ? Object.fromEntries(m.readings.filter((x) => x?.id && x.ratio > 0).map((x) => [String(x.id), { name: String(x.name), r: x.ratio, note: String(x.note ?? "") }])) : undefined,
      };
      for (const slug of m.aa ?? []) slugs[String(slug)] = m.id;
    }
    const tiersOf = (t) => t && typeof t === "object" ? Object.fromEntries(TIERS.filter((k) => typeof t[k] === "string" && t[k]).map((k) => [k, String(t[k])])) : {};
    const labs = (Array.isArray(data?.labs) ? data.labs : []).map((l) => ({ id: String(l.id), name: String(l.name), tiers: tiersOf(l.tiers), plans: (Array.isArray(l.plans) ? l.plans : []).map((p) => ({ plan: String(p.plan), ...(Number.isFinite(p.feeUsd) ? { feeUsd: p.feeUsd } : {}), ...(p.usedIn ? { usedIn: String(p.usedIn) } : {}), ...(p.note ? { note: String(p.note) } : {}), ...(/^https:\/\//.test(p.source ?? "") ? { source: String(p.source) } : {}) })) }));
    return { date: String(data?.date ?? ""), at, labs, models, slugs };
  }

  /** Priors' other measurements of cost and time, from `/api/aa-task-metrics`: per source, value by Artificial Analysis slug. */
  function adoptMetrics(data, at) {
    const part = (m) => m && typeof m.models === "object" ? { note: String(m.description ?? ""), per: String(m.per ?? "task"), models: Object.fromEntries(Object.entries(m.models).filter(([, v]) => typeof v === "number" && v > 0)) } : null;
    return { date: String(data?.date ?? ""), at, sources: (Array.isArray(data?.sources) ? data.sources : []).map((s) => ({ id: String(s.id), name: String(s.name), cost: part(s.cost), time: part(s.time) })) };
  }
  /** The chosen source's measurement of `kind` ("cost" or "time"), or null for Artificial Analysis's own. */
  const metricOf = (metrics, id, kind) => id && id !== "aa" ? metrics?.sources?.find((s) => s.id === id)?.[kind] ?? null : null;

  const median = (xs) => { const s = [...xs].sort((a, b) => a - b), h = s.length >> 1; return s.length ? (s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2) : undefined; };
  /**
   * The plan picker's rows, as on Priors: per lab with more than one plan, every plan that prices one of its models with its fee and
   * its API value per dollar (the median over the lab's models on it), and the plan the lab is on now: the pick, else the plan most of
   * its models default to, with how many sit on other plans. `charted`: the models on the page, which put their labs first.
   */
  function labPlans(prices, settings, charted) {
    const out = [];
    for (const lab of prices?.labs ?? []) {
      const models = Object.values(prices.models).filter((m) => m.lab === lab.id), shown = charted ? models.filter((m) => charted.has(m)) : [];
      const plans = lab.plans.map((p) => {
        const on = models.filter((m) => m.plans?.[p.plan]);
        return { ...p, models: on.length, here: shown.filter((m) => m.plans?.[p.plan]), multiple: median(on.map((m) => 1 / m.plans[p.plan].r)) };
      }).filter((p) => p.models);
      if (plans.length < 2) continue;
      const counts = new Map();
      // The plan a lab is on is the one most of its models default to: those on the page, when it charts any.
      for (const m of shown.length ? shown : models) if (plans.some((p) => p.plan === m.plan)) counts.set(m.plan, (counts.get(m.plan) ?? 0) + 1);
      const defaults = [...counts].sort((a, b) => b[1] - a[1]), pick = settings?.plans?.[lab.id];
      const current = pick ? { plan: pick, picked: true, others: 0 } : { plan: defaults[0]?.[0], picked: false, others: defaults.slice(1).reduce((a, d) => a + d[1], 0) };
      out.push({ lab, plans, shown, models, defaults: new Set(defaults.map((d) => d[0])), current, readings: models.filter((m) => m.readings) });
    }
    return out.sort((a, b) => b.shown.length - a.shown.length);
  }
  /** Every lab's plan at a monthly budget, from Priors' picks. */
  const tierPicks = (prices, tier) => Object.fromEntries((prices?.labs ?? []).filter((l) => l.tiers?.[tier]).map((l) => [l.id, l.tiers[tier]]));
  /** The budget the plan picks match exactly, if any. */
  function activeTier(prices, settings) {
    const now = settings?.plans ?? {}, keys = Object.keys(now);
    return TIERS.find((t) => { const want = tierPicks(prices, t), k = Object.keys(want); return k.length && k.length === keys.length && k.every((id) => now[id] === want[id]); });
  }
  /** What Priors says about where a plan's figures apply (a plan spent in one coding tool), with its source. */
  const planNote = (p, cls) => p?.note ? `<p class="${cls}"><span>${esc(p.note)}${p.source ? ` <a href="${esc(p.source)}" target="_blank" rel="noreferrer">Source</a>` : ""}</span></p>` : "";
  /** API value per dollar, as Priors writes it: 29x, 7.4x. */
  const times = (m) => m == null ? "" : `${m >= 10 ? Math.round(m) : m.toFixed(1)}x`;
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  /** How many of the filters and data choices under Advanced differ from the defaults. */
  const advancedCount = (s) => (s.costSource !== "aa") + (s.timeSource !== "aa") + (s.released !== "all") + (s.weights !== "all") + (s.labsOff.length > 0) + !!s.planOnly + !!s.freeTiers + !!s.reading;
  const filterKey = (s) => JSON.stringify([s.released, s.weights, s.labsOff, s.planOnly && s.pricing === "plan"]);
  const filtering = (s) => s.released !== "all" || s.weights !== "all" || s.labsOff.length > 0 || (s.planOnly && s.pricing === "plan");
  /** Whether a configuration survives the filters. `row`: { slug, lab, date, open }. A model with an unknown release date is never filtered by age. */
  function passes(row, s, prices, now = Date.now()) {
    if (row.lab && s.labsOff?.includes(row.lab)) return false;
    if (s.weights === "open" && row.open !== true) return false;
    if (s.weights === "closed" && row.open !== false) return false;
    if (s.released && s.released !== "all" && row.date) { const cut = new Date(now); cut.setMonth(cut.getMonth() - Number(s.released)); if (Date.parse(row.date) < cut.getTime()) return false; }
    if (s.planOnly && s.pricing === "plan" && prices && share(prices, s, row.slug) == null) return false;
    return true;
  }

  const settingsOf = (stored) => ({
    ...DEFAULTS, ...stored, plans: { ...stored?.plans },
    costSource: typeof stored?.costSource === "string" ? stored.costSource : "aa", timeSource: typeof stored?.timeSource === "string" ? stored.timeSource : "aa",
    released: RELEASED.includes(stored?.released) ? stored.released : "all", weights: WEIGHTS.includes(stored?.weights) ? stored.weights : "all",
    labsOff: Array.isArray(stored?.labsOff) ? stored.labsOff.map(String).slice(0, 200) : [], planOnly: !!stored?.planOnly, freeTiers: !!stored?.freeTiers, reading: typeof stored?.reading === "string" && stored.reading ? stored.reading : null,
    efforts: { ...DEFAULTS.efforts, ...stored?.efforts, list: [...(stored?.efforts?.list ?? [])].filter((e) => EFFORTS.includes(e)) },
    theme: THEMES.includes(stored?.theme) ? stored.theme : DEFAULTS.theme, radarTop: RADAR_SIZES.includes(stored?.radarTop) ? stored.radarTop : DEFAULTS.radarTop,
    // The models picked for the radar (AA model release ids). null: the top models of AA's selection.
    radarPicks: Array.isArray(stored?.radarPicks) ? stored.radarPicks.map(String).slice(0, 24) : null,
  });

  /**
   * Keep only the shapes the radar reads from Priors' `/api/aa-strengths`: the index's evaluations, and each
   * configuration's score on them by AA slug. A spoke runs from the field's lowest score to its highest.
   */
  function adoptStrengths(data, at) {
    const num = (v) => typeof v === "number" && Number.isFinite(v) ? v : null;
    const axes = (Array.isArray(data?.axes) ? data.axes : []).map((a) => ({ id: String(a.id), name: String(a.name), label: String(a.label ?? a.name), description: String(a.description ?? ""), unit: String(a.unit ?? ""), higherIsBetter: a.higherIsBetter !== false, share: num(a.share) ?? 0, min: num(a.min) ?? 0, max: num(a.max) ?? 0, median: num(a.median) }));
    const models = {};
    for (const [slug, row] of Object.entries(data?.models && typeof data.models === "object" ? data.models : {})) if (Array.isArray(row)) models[slug] = axes.map((_, i) => num(row[i]));
    return { date: String(data?.date ?? ""), index: String(data?.index ?? ""), at, axes, models };
  }
  /** Where a score sits on its spoke: 0.1 at the field's worst, 1 at its best. */
  function spoke(axis, value) {
    if (value == null || !(axis.max > axis.min)) return null;
    const t = Math.min(1, Math.max(0, (value - axis.min) / (axis.max - axis.min)));
    return 0.1 + 0.9 * (axis.higherIsBetter ? t : 1 - t);
  }
  /** A score as its evaluation publishes it. */
  const score = (axis, value) => value == null ? "no score" : axis.unit === "percent" ? `${value.toFixed(1)}%` : axis.unit === "elo" ? value.toFixed(0) : String(+value.toFixed(2));
  /** A description for a place that already shows the name: the "Name: " opening is dropped. */
  function blurb(name, description) {
    const text = String(description ?? "").trim(), lead = text.match(/^([^:]{2,60}):\s+(?=\S)/);
    return lead && name.toLowerCase().startsWith(lead[1].toLowerCase()) ? text.slice(lead[0].length).replace(/^[a-z]/, (c) => c.toUpperCase()) : text;
  }
  const isDark = (theme) => theme === "dark" || (theme !== "light" && typeof matchMedia === "function" && matchMedia("(prefers-color-scheme: dark)").matches);

  /** The effort setting after a click on one control of the picker. */
  function toggleEffort(efforts, what) {
    if (what === "highest" || what === "default") return { mode: what, list: [] };
    const list = efforts.mode === "pick" ? (efforts.list.includes(what) ? efforts.list.filter((e) => e !== what) : [...efforts.list, what]) : [what];
    return list.length ? { mode: "pick", list: EFFORTS.filter((e) => list.includes(e)) } : { mode: "highest", list: [] };
  }

  return { TIERS, planNote, labPlans, tierPicks, activeTier, times, esc, EFFORTS, RANK, EFFORT_LABEL, DEFAULTS, ADVANCED, THEMES, RADAR_SIZES, RELEASED, WEIGHTS, effortOf, choose, share, adoptPrices, adoptStrengths, adoptMetrics, metricOf, advancedCount, filterKey, filtering, passes, spoke, score, blurb, isDark, settingsOf, toggleEffort };
})();
