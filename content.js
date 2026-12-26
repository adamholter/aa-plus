// The UI half of AA Plus on artificialanalysis.ai. Everything it adds sits inline, in AA's own look:
//  - a control row (pricing, effort, settings) where AA's "Effort: Max | API Default" switch was, and
//    again above the main charts;
//  - an API | Subscription switch beside the title of every cost chart it can really reprice;
//  - the three headline cards, redrawn so they follow the same controls and animate between states;
//  - one added chart, "Plan Price vs. API Price";
//  - one Settings panel with Priors' tabs: Plans (budgets, then a row per lab), Models (filters), Data (cost and time
//    sources) and Display, with a way to report a problem.
// Settings live in chrome.storage (the toolbar popup edits the same ones) and nothing reloads the page:
// page.js hands AA's own chart store new rows, and the headline cards tween.
/* global AAPlusChart, __aaPlusShared, chrome */
(() => {
  const S = __aaPlusShared, C = AAPlusChart, esc = C.esc;
  let settings = S.settingsOf(), prices = null, strengths = null, metrics = null, rows = null, rowsPath = null, state = null, rev = 1, openPop = null, alive = true;
  try { localStorage.removeItem("aaplus:v1"); } catch { /* an older version kept its settings here */ }

  /* ---------------- dark mode ----------------
   * Artificial Analysis has no dark theme, so AA Plus makes one: the page is inverted and its hues turned
   * back, which keeps every chart colour recognisable, and photos and videos are inverted a second time so
   * they look as they were. Logos stay inverted (most are black marks). The choice is remembered in the
   * page's own storage too, so it is applied before the first paint instead of flashing white. */
  const THEME_KEY = "aaplus:theme";
  const THEME_STYLE = `
html[data-aaplus-theme="dark"]{filter:invert(.93) hue-rotate(180deg);background:#fff!important}
html[data-aaplus-theme="dark"] :is(img,video,canvas,iframe):not([src*="logos"]):not([src$=".svg"]){filter:invert(1) hue-rotate(180deg)}
html[data-aaplus-theme="dark"] .aap-brand svg{filter:invert(1) hue-rotate(180deg)}`;
  function applyTheme(theme) {
    const root = document.documentElement;
    if (!root) return;
    if (!document.getElementById("aaplus-theme-style")) { const style = document.createElement("style"); style.id = "aaplus-theme-style"; style.textContent = THEME_STYLE; (document.head ?? root).append(style); }
    root.toggleAttribute("data-aaplus-theme", false);
    if (S.isDark(theme)) root.setAttribute("data-aaplus-theme", "dark");
  }
  try { applyTheme(S.settingsOf({ theme: localStorage.getItem(THEME_KEY) }).theme); } catch { /* storage blocked: the theme arrives with the settings */ }
  try { matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => applyTheme(settings.theme)); } catch { /* fine */ }

  /* ---------------- settings and plan prices ---------------- */

  const effortKey = () => JSON.stringify([settings.efforts, S.filterKey(settings)]);
  const metric = (kind) => S.metricOf(metrics, settings[`${kind}Source`], kind);
  const sourceName = (kind) => metrics?.sources?.find((s) => s.id === settings[`${kind}Source`])?.name ?? "";
  const costOf = (r) => { const m = metric("cost"); return m ? m.models[r.slug] ?? null : r.cost; };
  const timeOf = (r) => { const m = metric("time"); return m ? m.models[r.slug] ?? null : r.time; };
  function configure() {
    window.postMessage({ aaplus: "config", settings, rev, cost: metric("cost")?.models ?? null, time: metric("time")?.models ?? null, prices: prices && { models: prices.models, slugs: prices.slugs } }, location.origin);
  }
  /** The plan-only filter depends on the prices, so new prices must reapply it. */
  function adoptNewPrices(next) { prices = next; if (settings.planOnly && settings.pricing === "plan") rev++; }
  function adopt(next) {
    const before = effortKey();
    settings = S.settingsOf(next);
    if (effortKey() !== before) rev++;
    try { localStorage.setItem(THEME_KEY, settings.theme); } catch { /* fine */ }
    applyTheme(settings.theme);
    configure(); render();
  }
  function change(patch) {
    adopt({ ...settings, ...patch });
    try { chrome.storage.local.set({ settings }); } catch { alive = false; }
  }
  try {
    chrome.storage.local.get(["settings", "cache", "strengths", "metrics"], (got) => {
      if (got?.cache?.data) prices = S.adoptPrices(got.cache.data, got.cache.at);
      if (got?.strengths?.data) strengths = S.adoptStrengths(got.strengths.data, got.strengths.at);
      if (got?.metrics?.data) metrics = S.adoptMetrics(got.metrics.data, got.metrics.at);
      adopt(got?.settings);
      // Both come from Priors' live snapshot; the stored copies only cover the moment before the answers arrive.
      chrome.runtime.sendMessage({ type: "prices" }, (res) => { if (!chrome.runtime.lastError && res?.ok) { adoptNewPrices(S.adoptPrices(res.data, res.at)); configure(); render(); } });
      chrome.runtime.sendMessage({ type: "strengths" }, (res) => { if (!chrome.runtime.lastError && res?.ok) { strengths = S.adoptStrengths(res.data, res.at); render(); } });
      chrome.runtime.sendMessage({ type: "metrics" }, (res) => { if (!chrome.runtime.lastError && res?.ok) { metrics = S.adoptMetrics(res.data, res.at); configure(); render(); } });
    });
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local") return;
      if (changes.cache?.newValue?.data) adoptNewPrices(S.adoptPrices(changes.cache.newValue.data, changes.cache.newValue.at));
      if (changes.strengths?.newValue?.data) strengths = S.adoptStrengths(changes.strengths.newValue.data, changes.strengths.newValue.at);
      if (changes.metrics?.newValue?.data) metrics = S.adoptMetrics(changes.metrics.newValue.data, changes.metrics.newValue.at);
      if (changes.settings) adopt(changes.settings.newValue); else if (changes.cache || changes.strengths || changes.metrics) { configure(); render(); }
    });
  } catch { alive = false; }

  window.addEventListener("message", (e) => {
    if (e.source !== window || !e.data || typeof e.data !== "object") return;
    if (e.data.aaplus === "rows" && Array.isArray(e.data.rows)) { rows = e.data.rows; rowsPath = e.data.path; render(); }
    else if (e.data.aaplus === "state") { state = e.data; render(); }
  });

  const share = (slug) => S.share(prices, settings, slug);
  const plan = () => settings.pricing === "plan";

  /* ---------------- styles ---------------- */

  const STYLE = `
[data-aaplus-off="row"]{display:none!important}
[data-aaplus-off="chart"]{position:absolute!important;left:16px;right:16px;opacity:0!important;pointer-events:none!important}
[data-aaplus-bar]{display:flex;flex-wrap:wrap;align-items:center;justify-content:flex-end;gap:6px 14px;font:12px/1.2 suisseIntl,ui-sans-serif,system-ui,sans-serif;color:inherit;position:relative;z-index:5}
[data-aaplus-bar][data-at="scope"]{justify-content:flex-start;margin:0 0 20px;padding:8px 12px;border:1px solid rgba(128,128,128,.32);border-radius:8px;position:sticky;top:118px;z-index:20;background:#fff}
@media (min-width:768px){[data-aaplus-bar][data-at="head"]{position:absolute;bottom:100%;right:0;margin-bottom:4px;flex-wrap:nowrap;width:max-content}}
@media (max-width:767px){[data-aaplus-bar][data-at="head"]{align-self:flex-end;margin-bottom:8px}}
[data-aaplus-bar][data-at="head"][data-flow]{position:static;width:auto;flex-wrap:wrap;margin:0 0 8px}
[data-aaplus-bar][data-at="head"][data-flow="narrow"]{margin:0 0 -16px}
[data-aaplus-bar][data-at="head"]{gap:6px 10px}
[data-aaplus-bar][data-at="head"] .aap-seg button{padding:0 7px}
[data-aaplus-bar][data-at="head"] .aap-group{gap:6px}
[data-aaplus-bar][data-tight="labels"] .aap-lbl{display:none}
[data-aaplus-bar][data-tight] .aap-settings>summary>.aap-word{display:none}
[data-aaplus-bar][data-at="scope"][data-away]{visibility:hidden}
[data-aaplus-bar][data-at="scope"][data-side]{position:static;flex-direction:column;flex-wrap:nowrap;align-items:flex-start;gap:12px;margin:20px 0 0;padding:12px;background:transparent}
[data-aaplus-bar][data-side] .aap-group{flex-direction:column;align-items:flex-start;gap:6px}
[data-aaplus-bar][data-side] .aap-seg{flex-wrap:wrap}
[data-aaplus-bar][data-side] .aap-seg i{display:none}
[data-aaplus-bar][data-side] .aap-plans{position:relative;width:100%}
[data-aaplus-bar][data-side] .aap-plans>summary{justify-content:space-between;width:100%}
[data-aaplus-bar][data-side] .aap-pop{left:calc(100% + 16px);right:auto;top:-8px}
.aap-group{display:inline-flex;align-items:center;gap:8px}
.aap-brand{display:inline-flex;align-items:center;gap:6px;font-weight:500;white-space:nowrap}
.aap-brand svg{width:18px;height:18px;border-radius:4px;display:block}
.aap-lbl{color:rgb(82,82,82);white-space:nowrap}
.aap-seg{display:inline-flex;align-items:center;gap:4px;border-radius:4px;background:rgb(241,242,244);padding:2px}
.aap-seg button,.aap-plans>summary{height:28px;padding:0 9px;border:1px solid transparent;border-radius:4px;background:transparent;font:500 12px/1 suisseIntl,ui-sans-serif,system-ui,sans-serif;color:inherit;cursor:pointer;white-space:nowrap}
.aap-seg button[aria-pressed="true"]{background:#fff;border-color:rgb(231,231,231)}
.aap-seg i{width:1px;height:16px;background:rgba(128,128,128,.4);margin:0 2px}
.aap-plans{position:relative}
.aap-pick .aap-pop{width:300px}
.aap-pick-head{display:flex;gap:6px;align-items:center;margin-bottom:6px}
.aap-pick-head input{flex:1;min-width:0;height:28px;padding:0 8px;border:1px solid rgb(217,217,217);border-radius:4px;font:inherit;font-size:12.5px;background:#fff;color:#000}
.aap-pick-head button{height:28px;padding:0 8px;border:1px solid rgb(231,231,231);border-radius:4px;background:#fff;font:500 12px/1 suisseIntl,ui-sans-serif,system-ui,sans-serif;cursor:pointer;color:#000}
.aap-pick label{justify-content:flex-start}
.aap-pick label[hidden]{display:none}
.aap-pick label input{margin:0}
.aap-pick label small{margin-left:auto;color:rgb(130,130,130)}
.aap-pick .aap-note{margin:4px 0 2px;font-size:11.5px;color:rgb(130,130,130)}
[data-aaplus-radar] .aap-empty{padding:40px 0;text-align:center;color:rgb(130,130,130);font-size:13px}
.aap-plans>summary{display:inline-flex;align-items:center;gap:5px;list-style:none;border-color:rgb(231,231,231)}
.aap-plans>summary::-webkit-details-marker{display:none}
[data-at="head"] .aap-adv>summary::after{display:none}
.aap-plans[data-idle]>summary{color:rgb(130,130,130)}
.aap-plans>summary::after{content:"";width:6px;height:6px;border-right:1.5px solid currentColor;border-bottom:1.5px solid currentColor;transform:translateY(-2px) rotate(45deg)}
.aap-pop{position:absolute;right:0;top:calc(100% + 6px);z-index:60;width:290px;max-height:360px;overflow:auto;background:#fff;color:#000;border:1px solid rgb(217,217,217);border-radius:8px;box-shadow:0 8px 30px rgba(0,0,0,.14);padding:10px 12px}
[data-at="scope"] .aap-pop{right:auto;left:0}
.aap-pop p{margin:0 0 8px;font-size:11.5px;line-height:1.4;opacity:.65}
.aap-pop label{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-top:6px;font-size:12.5px}
.aap-pop select{max-width:170px;height:28px;border:1px solid rgb(217,217,217);border-radius:4px;background:transparent;color:inherit;padding:0 6px;font:12px suisseIntl,ui-sans-serif,system-ui,sans-serif}
.aap-mini{display:inline-flex;vertical-align:middle;margin-left:10px;position:relative;top:-2px}
.aap-mini button{height:22px;padding:0 8px;font-size:11px}
[data-aaplus-plot]{width:100%;overflow-x:auto;overflow-y:hidden}
[data-aaplus-card]{border:1px solid rgba(128,128,128,.32);border-radius:8px;padding:16px;margin-top:16px;position:relative}
[data-aaplus-card] .ap-head{display:flex;align-items:baseline;gap:8px;margin-bottom:12px}
[data-aaplus-card] .ap-sq{width:16px;height:16px;flex:none;background:#8841FD}
[data-aaplus-card] h3{font-family:victorSerifBasic,Georgia,Cambria,serif;font-size:24px;line-height:32px;font-weight:500;margin:0}
[data-aaplus-card] .ap-sub,[data-aaplus-card] .ap-foot{font-size:12px;line-height:16px;opacity:.6}
[data-aaplus-card] .ap-sub{margin-bottom:16px}
[data-aaplus-card] .ap-foot{margin-top:10px}
[data-aaplus-card] a{text-decoration:underline;text-underline-offset:2px}
[data-aaplus-card] .ap-head .aap-group{margin-left:auto;font:12px/1.2 suisseIntl,ui-sans-serif,system-ui,sans-serif}
.aap-theme{display:inline-flex;align-items:center;justify-content:center;width:30px;height:30px;padding:0;border:1px solid rgb(231,231,231);border-radius:4px;background:transparent;color:inherit;cursor:pointer}
.aap-theme svg{width:15px;height:15px}
.aap-legend{display:flex;flex-wrap:wrap;gap:6px 18px;margin:0 0 6px;padding:0;list-style:none;font-size:14px}
.aap-legend li{display:flex;align-items:center;gap:7px;cursor:default}
.aap-legend svg{flex:none}
.aap-legend small{font-size:12px;opacity:.55}
.aap-tip{position:absolute;z-index:30;width:min(290px,100%);background:#fff;color:#000;border:1px solid rgb(217,217,217);border-radius:8px;box-shadow:0 8px 30px rgba(0,0,0,.14);padding:10px 12px;font:12px/1.45 suisseIntl,ui-sans-serif,system-ui,sans-serif;pointer-events:none}
.aap-tip strong{display:block;font-size:13px;font-weight:500}
.aap-tip .sub{display:block;opacity:.55;margin-bottom:5px}
.aap-tip p{margin:0 0 7px;padding-bottom:7px;border-bottom:1px solid rgb(231,231,231);opacity:.8}
.aap-tip .row{display:grid;grid-template-columns:10px 1fr auto;align-items:center;gap:7px}
.aap-tip .row i{width:8px;height:8px;border-radius:50%}
.aap-tip .row b{font-weight:500}
.aap-adv .aap-pop{width:340px;max-height:min(72vh,560px)}
.aap-plans-pop{width:340px!important;max-height:min(72vh,520px)!important}
.aap-pop h4{margin:12px 0 2px;font:500 11px/1.3 suisseIntl,ui-sans-serif,system-ui,sans-serif;letter-spacing:.03em;text-transform:uppercase;color:rgb(115,115,115)}
.aap-pop h4:first-child{margin-top:0}
.aap-pop .aap-help{margin:4px 0 0;font-size:11.5px;line-height:1.35;opacity:.65}
.aap-pop .aap-warn{margin:6px 0 0;font-size:11.5px;line-height:1.35;color:rgb(161,75,0);opacity:1}
.aap-pop .aap-check{justify-content:flex-start;gap:7px}
.aap-pop .aap-check input{margin:0}
.aap-pop .aap-lab-note{display:block;margin:2px 0 4px;font-size:11px;line-height:1.3;opacity:.62}
.aap-labs{max-height:138px;overflow:auto;margin-top:4px;padding-right:3px}
.aap-labs label{margin-top:3px}
.aap-row-btns{display:flex;align-items:center;gap:6px;margin-top:4px}
.aap-link{padding:0;border:0;background:none;color:inherit;font:inherit;font-size:11.5px;text-decoration:underline;text-underline-offset:2px;cursor:pointer;opacity:.75}
.aap-link:hover{opacity:1}
.aap-pop-foot{display:flex;justify-content:space-between;gap:10px;margin-top:12px;padding-top:9px;border-top:1px solid rgb(231,231,231)}
.aap-src{margin-left:8px;font:400 11.5px/1 suisseIntl,ui-sans-serif,system-ui,sans-serif;color:rgb(115,115,115);white-space:nowrap}
.aap-toast{position:fixed;right:20px;bottom:20px;z-index:2147483000;display:flex;align-items:center;gap:12px;max-width:min(380px,calc(100vw - 40px));padding:12px 12px 12px 14px;background:#fff;color:#000;border:1px solid rgb(217,217,217);border-radius:8px;box-shadow:0 8px 30px rgba(0,0,0,.14);font:13px/1.4 suisseIntl,ui-sans-serif,system-ui,sans-serif;opacity:0;transform:translateY(8px);transition:opacity .25s ease,transform .25s ease}
.aap-toast[data-in]{opacity:1;transform:none}
.aap-toast .aap-brand svg{width:22px;height:22px}
.aap-toast p{margin:0;flex:1}
.aap-toast a{flex:none;height:30px;display:inline-flex;align-items:center;padding:0 11px;border-radius:4px;background:#000;color:#fff;font-weight:500;text-decoration:none;white-space:nowrap}
.aap-toast button{flex:none;width:26px;height:26px;padding:0;border:0;border-radius:4px;background:transparent;color:inherit;font-size:18px;line-height:1;cursor:pointer;opacity:.55}
.aap-toast button:hover{opacity:1;background:rgb(241,242,244)}
.aap-panel{width:372px!important;max-height:min(78vh,620px)!important;padding:10px 12px!important}
.aap-panel:has(> .aap-tabs){padding:0!important}
.aap-tabs{display:flex;gap:2px;margin:10px 12px 0;padding:2px;border-radius:4px;background:rgb(241,242,244)}
.aap-tabs button{flex:1;height:28px;border:1px solid transparent;border-radius:4px;background:none;font:500 12px/1 suisseIntl,ui-sans-serif,system-ui,sans-serif;color:rgb(100,100,100);cursor:pointer}
.aap-tabs button[aria-selected="true"]{background:#fff;border-color:rgb(231,231,231);color:#000}
.aap-tab-body{padding:2px 12px 0}
.aap-tabs~.aap-pop-foot{margin:10px 0 0;padding:9px 12px 10px}
.aap-pop .aap-field{display:flex;align-items:center;justify-content:space-between;gap:10px;margin:10px 0 0;font-size:12.5px;line-height:1.3}
.aap-pop .aap-field.aap-stack{flex-direction:column;align-items:stretch;gap:6px}
.aap-fill{display:flex!important}.aap-fill button{flex:1 1 auto}
.aap-pop .aap-pnote{display:flex;justify-content:space-between;align-items:baseline;gap:10px;margin:6px 0 0;font-size:11.5px;line-height:1.4;color:rgb(115,115,115);opacity:1}
.aap-pop .aap-pnote .aap-link{flex:none;color:#000}
.aap-lab-plans .aap-pnote{margin:6px 6px 2px}.aap-pop .aap-pnote a{color:#000;text-decoration:underline}
.aap-pop .aap-warn{color:rgb(161,75,0)}
.aap-foot-note{margin-top:10px!important}
.aap-rows{display:flex;flex-direction:column;margin:8px -6px 0}
.aap-rows.is-off{opacity:.42}
.aap-lab-row,.aap-plan{display:grid;grid-template-columns:12px 18px minmax(0,1fr) 58px 32px;align-items:center;gap:8px;width:100%;min-height:34px;padding:0 6px;border:0;border-radius:4px;background:none;color:inherit;font:12.5px/1.25 suisseIntl,ui-sans-serif,system-ui,sans-serif;text-align:left;cursor:pointer}
.aap-lab-row:hover,.aap-plan:hover:not(:disabled){background:rgb(245,245,246)}
.aap-lab[data-open]>.aap-lab-row{background:rgb(241,242,244)}
.aap-chev{color:rgb(140,140,140);transition:transform .18s ease}
[aria-expanded="true"]>.aap-chev{transform:rotate(90deg)}
.aap-logo{width:18px;height:18px;object-fit:contain;display:block}
.aap-initial{display:grid;place-items:center;border-radius:4px;background:rgb(231,231,231);font-size:10px;font-weight:600;line-height:1}
.aap-cur,.aap-pname>span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.aap-pname{display:flex;align-items:center;min-width:0}.aap-pname small{flex:none}
.aap-cur.is-picked{font-weight:500}
.aap-cur b{font-weight:500}
.aap-cur small{color:rgb(130,130,130);font-size:11px}
.aap-line{height:4px;border-radius:2px;background:rgb(228,228,231);overflow:hidden}
.aap-line i{display:block;height:100%;border-radius:2px;background:rgb(60,60,60);transition:width .3s ease}
.aap-num{text-align:right;font-size:12px;font-variant-numeric:tabular-nums}
.aap-lab-plans{margin:2px 0 6px 25px;padding-left:5px;border-left:1px solid rgb(225,225,225)}
.aap-lab[data-new] .aap-lab-plans{animation:aap-in .18s ease-out}
@keyframes aap-in{from{opacity:0;transform:translateY(-4px)}}
.aap-plan{grid-template-columns:minmax(0,1fr) auto 50px 32px;min-height:30px}
.aap-plan.is-on{background:rgb(241,242,244);font-weight:500}
.aap-plan:disabled{cursor:default}
.aap-pname small{margin-left:6px;padding:1px 4px;border:1px solid rgb(217,217,217);border-radius:3px;font-size:10.5px;font-weight:400;color:rgb(115,115,115)}
.aap-fee{color:rgb(115,115,115);font-size:11.5px;font-weight:400;font-variant-numeric:tabular-nums}
.aap-back{display:block;margin:6px 6px 2px}
.aap-more{display:block;margin:6px 0 0}
.aap-reading{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:8px 6px 2px;font-size:12px}
.aap-reading>span:first-child{border-bottom:1px dotted rgb(150,150,150);cursor:help}
.aap-reading .aap-seg button{height:24px;padding:0 7px;font-size:11.5px}
.aap-pop .aap-seg button{height:26px}
.aap-chips{display:flex;flex-wrap:wrap;gap:4px;margin-top:6px}
.aap-chip{display:inline-flex;align-items:center;gap:5px;height:26px;padding:0 8px;border:1px solid rgb(225,225,225);border-radius:4px;background:#fff;color:inherit;font:500 12px/1 suisseIntl,ui-sans-serif,system-ui,sans-serif;cursor:pointer;transition:background .15s,color .15s}
.aap-chip img{width:14px;height:14px;object-fit:contain}
.aap-chip[aria-pressed="false"]{color:rgb(160,160,160);background:rgb(248,248,249);border-color:rgb(236,236,236)}
.aap-chip[aria-pressed="false"] img{opacity:.35;filter:grayscale(1)}
.aap-pop .aap-check-row{cursor:pointer}
.aap-pop .aap-check-row input{margin:0}
.aap-toggle{width:100%;padding:0;border:0;background:none;color:inherit;font:inherit;text-align:left;cursor:pointer}
.aap-toggle i{flex:none;position:relative;width:28px;height:16px;border-radius:8px;background:rgb(210,210,212);transition:background .18s}
.aap-toggle i::after{content:"";position:absolute;top:2px;left:2px;width:12px;height:12px;border-radius:50%;background:#fff;transition:transform .18s}
.aap-toggle[aria-checked="true"] i{background:#000}
.aap-toggle[aria-checked="true"] i::after{transform:translateX(12px)}
.aap-settings>summary svg{flex:none}
.aap-count{display:inline-grid;place-items:center;min-width:16px;height:16px;padding:0 4px;border-radius:8px;background:#000;color:#fff;font-size:10.5px}
`;
  const MOON = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" aria-hidden="true"><path d="M13.2 9.6A5.6 5.6 0 0 1 6.4 2.8a5.6 5.6 0 1 0 6.8 6.8Z"/></svg>';
  const SLIDERS = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true"><path d="M2 4.5h7M13 4.5h1M2 11.5h1M7 11.5h7"/><circle cx="11" cy="4.5" r="1.8"/><circle cx="5" cy="11.5" r="1.8"/></svg>';
  const FLAG = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 14V2.5M3.5 3h8.2l-1.6 3 1.6 3H3.5"/></svg>';
  const SUN = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true"><circle cx="8" cy="8" r="2.9"/><path d="M8 1.4v1.5M8 13.1v1.5M1.4 8h1.5M13.1 8h1.5M3.3 3.3l1.1 1.1M11.6 11.6l1.1 1.1M3.3 12.7l1.1-1.1M11.6 4.4l1.1-1.1"/></svg>';
  const LOGO = '<svg viewBox="0 0 200 200" aria-hidden="true"><rect width="200" height="200" rx="40" fill="#8841FD"/><g fill="#fff"><g transform="translate(-9 9)"><path d="M100 43h28.5v28.5H118L89.5 100H43V71.5h28.5z"/><rect x="128.5" y="71.5" width="28.5" height="28.5"/><path d="M100 100h28.5v28.5H118L89.5 157H43v-28.5h28.5z"/><rect x="128.5" y="128.5" width="28.5" height="28.5"/></g><path d="M149.5 29h11v12.5H173v11h-12.5V65h-11V52.5H137v-11h12.5z"/></g></svg>';

  /* ---------------- the control row ---------------- */

  const textOf = (h) => [...h.childNodes].filter((n) => !(n.nodeType === 1 && n.hasAttribute("data-aaplus-ui"))).map((n) => n.textContent).join("").trim();
  const pricingSeg = (cls = "") => `<span class="aap-seg ${cls}" role="group" aria-label="Cost pricing"><button type="button" data-aaplus-pricing="plan" aria-pressed="${plan()}" title="Each model at its plan's share of API price (data: Priors). Models with no plan stay at API price.">Subscription</button><button type="button" data-aaplus-pricing="api" aria-pressed="${!plan()}" title="Artificial Analysis's own costs, at API prices">API</button></span>`;

  const listNames = (names, most = 5) => names.length > most ? `${names.slice(0, most).join(", ")} and ${names.length - most} more` : names.join(", ");
  /** The models on the page's charts now, one per model, with what Priors knows about their plans. */
  function charted() {
    const top = state?.path === location.pathname ? state.selection?.top ?? [] : [], seen = new Set(), list = [];
    for (const r of top) { if (seen.has(r.rel)) continue; seen.add(r.rel); const id = prices?.slugs?.[r.slug]; list.push({ ...r, model: id ? prices.models[id] : null }); }
    return list;
  }
  /* ---------------- plans, as on Priors: budgets, then one row per lab ---------------- */

  let openLab = null, justOpened = null, moreLabs = false, openTab = "plans";
  const feeText = (v) => v == null ? "" : `$${Number.isInteger(v) ? v : v.toFixed(2)}/mo`;
  const CHEV = '<svg class="aap-chev" width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3.5 10.5 8 6 12.5"/></svg>';
  /** Each Priors lab's logo, as AA draws it for one of that lab's models on this page. */
  function logos() {
    const out = new Map();
    for (const r of [...(state?.selection?.top ?? []), ...(rows ?? [])]) { const id = prices?.slugs?.[r.slug], lab = id && prices.models[id]?.lab; if (lab && r.logo && !out.has(lab)) out.set(lab, r.logo); }
    return out;
  }
  const logoHTML = (src, name) => src ? `<img class="aap-logo" src="${esc(src)}" alt="">` : `<span class="aap-logo aap-initial" aria-hidden="true">${esc(name.slice(0, 1))}</span>`;
  /** API value per dollar as a line, on one log scale for every lab (1x at the left). */
  const lineHTML = (m, high) => `<span class="aap-line" aria-hidden="true">${m != null ? `<i style="width:max(3px,${(Math.log(Math.max(m, 1)) / Math.log(high) * 100).toFixed(1)}%)"></i>` : ""}</span>`;
  const chartedModels = () => new Set(charted().map((r) => r.model).filter(Boolean));
  const tiersOn = () => S.TIERS.filter((t) => (prices?.labs ?? []).some((l) => l.tiers?.[t]));
  const picks = () => Object.keys(settings.plans).length;
  /** The budget buttons: Priors' plan budget per lab. */
  function budgetHTML() {
    const active = S.activeTier(prices, settings), sub = plan(), none = !picks();
    const btn = (v, text, on, title) => `<button type="button" data-aaplus-tier="${v}" aria-pressed="${on}" title="${esc(title)}">${text}</button>`;
    return `${btn(0, "Default", sub && none, "Each lab's best common plan")}${tiersOn().map((t) => btn(t, `$${t}`, sub && active === t, `Each lab's highest regular plan up to $${t}/mo`)).join("")}`;
  }
  function planNoteHTML() {
    if (!plan()) return '<p class="aap-pnote"><span>Plans only apply to subscription pricing.</span><button type="button" class="aap-link" data-aaplus-pricing="plan">Use subscription</button></p>';
    const n = picks(), tier = S.activeTier(prices, settings);
    const text = tier ? `Each lab is on its highest regular plan up to $${tier}/mo. Models with no such plan keep their default.` : n ? `${n} ${n === 1 ? "lab" : "labs"} picked by hand.` : "Each lab starts on its best common plan. Lines show API value per dollar.";
    return `<p class="aap-pnote"><span>${text}</span>${n ? '<button type="button" class="aap-link" data-aaplus-tier="0">Reset</button>' : ""}</p>`;
  }
  /** Two readings of one plan rate, as a switch at the end of that lab's list. */
  function readingHTML(x) {
    if (!x.readings.length) return "";
    const options = Object.entries(x.readings[0].readings), cur = settings.reading && x.readings[0].readings[settings.reading] ? settings.reading : options[0][0];
    const words = x.readings.map((m) => m.name.split(" ")[0]), who = words.every((w) => w === words[0]) ? words[0] : listNames(x.readings.map((m) => m.name), 2);
    return `<div class="aap-reading"><span title="${esc(options.map(([, o]) => `${o.name}: ${o.note}`).join("\n\n"))}">${esc(who)} counts</span><span class="aap-seg">${options.map(([id, o], i) => `<button type="button" data-aaplus-reading="${i ? esc(id) : ""}" aria-pressed="${id === cur}" title="${esc(o.note)}">${esc(o.name)}</button>`).join("")}</span></div>`;
  }
  function planRowsHTML() {
    const list = S.labPlans(prices, settings, chartedModels()), logo = logos(), off = !plan();
    if (!list.length) return "";
    const high = Math.max(100, ...list.flatMap((x) => x.plans.map((p) => p.multiple ?? 1)));
    const here = list.filter((x) => x.shown.length), shown = moreLabs || !here.length ? list : here;
    const row = (x) => {
      const mine = x.plans.find((p) => p.plan === x.current.plan), open = openLab === x.lab.id, id = esc(x.lab.id);
      const head = `<button type="button" class="aap-lab-row" data-aaplus-open-lab="${id}" aria-expanded="${open}" title="${esc(x.lab.name)}">${CHEV}${logoHTML(logo.get(x.lab.id), x.lab.name)}<span class="aap-cur${x.current.picked ? " is-picked" : ""}">${logo.has(x.lab.id) ? "" : `<b>${esc(x.lab.name)}</b> · `}${esc(x.current.plan ?? "No plan")}${mine?.usedIn ? `<small> · ${esc(mine.usedIn)}</small>` : ""}${x.current.others ? `<small> · ${x.current.others} on other plans</small>` : ""}</span>${lineHTML(mine?.multiple, high)}<span class="aap-num">${S.times(mine?.multiple)}</span></button>`;
      if (!open) return `<div class="aap-lab">${head}</div>`;
      const plans = [...x.plans].sort((a, b) => (b.multiple ?? -1) - (a.multiple ?? -1) || (a.feeUsd ?? 0) - (b.feeUsd ?? 0));
      const items = plans.map((p) => { const on = p.plan === x.current.plan; return `<button type="button" role="radio" aria-checked="${on}" class="aap-plan${on ? " is-on" : ""}"${off ? " disabled" : ""} data-aaplus-plan-lab="${id}" data-aaplus-plan="${esc(p.plan)}" title="${esc(p.plan)}${x.shown.length ? `: prices ${p.here.length} of the ${x.shown.length} ${esc(x.lab.name)} models on this page` : ""}"><span class="aap-pname"><span>${esc(p.plan)}</span>${x.defaults.has(p.plan) ? "<small>default</small>" : ""}</span><span class="aap-fee">${feeText(p.feeUsd)}</span>${lineHTML(p.multiple, high)}<span class="aap-num">${S.times(p.multiple)}</span></button>`; }).join("");
      const left = x.current.picked ? x.shown.filter((m) => !m.plans?.[x.current.plan]).map((m) => m.name) : [];
      const note = left.length ? `<p class="aap-pnote"><span>${esc(listNames(left))} ${left.length === 1 ? "is" : "are"} not on this plan and ${left.length === 1 ? "keeps its" : "keep their"} default.</span></p>` : "";
      const back = x.current.picked && !off ? `<button type="button" class="aap-link aap-back" data-aaplus-plan-lab="${id}" data-aaplus-plan="">Back to the default</button>` : "";
      return `<div class="aap-lab" data-open${justOpened === x.lab.id ? " data-new" : ""}>${head}<div class="aap-lab-plans" role="radiogroup" aria-label="${esc(x.lab.name)} plan">${items}${S.planNote(mine, "aap-pnote")}${note}${back}${readingHTML(x)}</div></div>`;
    };
    return `<div class="aap-rows${off ? " is-off" : ""}">${shown.map(row).join("")}</div>${here.length && list.length > here.length ? `<button type="button" class="aap-link aap-more" data-aaplus-more-labs>${moreLabs ? "Only labs on this page" : `${list.length - here.length} more labs`}</button>` : ""}`;
  }
  const freeHTML = () => Object.values(prices?.models ?? {}).some((m) => m.free) ? `<div class="aap-field"><span>Free tiers</span><span class="aap-seg"><button type="button" data-aaplus-free="0" aria-pressed="${!settings.freeTiers}" title="A model free today is priced on its paid plan">Paid plan</button><button type="button" data-aaplus-free="1" aria-pressed="${!!settings.freeTiers}" title="A model free today costs $0">$0</button></span></div>` : "";
  function coverageHTML() {
    const list = charted(), missing = list.filter((r) => share(r.slug) == null).map((r) => r.name);
    return list.length && missing.length ? `<p class="aap-pnote aap-foot-note"><span>${list.length - missing.length} of ${list.length} charted models have plan prices. At API price: ${esc(listNames(missing, 4))}.</span></p>` : "";
  }
  /** The Plans tab: the pricing switch, the budget, then the lab rows. */
  function plansPanelHTML() {
    if (!prices) return '<p class="aap-pnote"><span>Plan data loads from Priors.</span></p>';
    return `<div class="aap-field"><span>Pricing</span>${pricingSeg()}</div>${tiersOn().length ? `<div class="aap-field aap-stack"><span>Plan budget per lab</span><span class="aap-seg aap-fill" role="group" aria-label="Plan budget per lab">${budgetHTML()}</span></div>` : ""}${planNoteHTML()}${planRowsHTML()}${freeHTML()}${coverageHTML()}`;
  }

  /* ---------------- filters, data and display ---------------- */

  const sourceSelect = (kind, label) => {
    const sources = (metrics?.sources ?? []).filter((s) => s[kind]), now = metric(kind);
    if (!sources.length) return "";
    return `<label class="aap-field">${label}<select data-aaplus-set="${kind}Source"><option value="aa">Artificial Analysis</option>${sources.map((s) => `<option value="${esc(s.id)}"${settings[`${kind}Source`] === s.id ? " selected" : ""}>${esc(s.name)} · ${Object.keys(s[kind].models).length}</option>`).join("")}</select></label>${now ? `<p class="aap-pnote"><span>${esc(now.note)}. Models it has not measured leave this ${kind} chart.</span></p>` : ""}`;
  };
  const choice = (key, value, text) => `<option value="${value}"${settings[key] === value ? " selected" : ""}>${text}</option>`;
  const segOf = (attr, items, cur) => `<span class="aap-seg">${items.map(([v, t]) => `<button type="button" ${attr}="${v}" aria-pressed="${cur === v}">${t}</button>`).join("")}</span>`;
  function modelsHTML() {
    const labs = state?.labs ?? [], count = state?.selection?.count, on = labs.length - labs.filter((l) => settings.labsOff.includes(l.id)).length;
    return `<label class="aap-field">Released<select data-aaplus-set="released">${choice("released", "all", "All time")}${["3", "6", "12", "24"].map((m) => choice("released", m, `Last ${m} months`)).join("")}</select></label>
<div class="aap-field"><span>Weights</span>${segOf("data-aaplus-weights", [["all", "All"], ["open", "Open"], ["closed", "Closed"]], settings.weights)}</div>
<label class="aap-field aap-check-row">Only models with plan prices<input type="checkbox" data-aaplus-check="planOnly"${settings.planOnly ? " checked" : ""}></label>
${labs.length ? `<div class="aap-field"><span>Labs · ${on} of ${labs.length}</span><span><button type="button" class="aap-link" data-aaplus-labs="all">All</button> <button type="button" class="aap-link" data-aaplus-labs="none">None</button></span></div><div class="aap-chips">${labs.map((l) => `<button type="button" class="aap-chip" data-aaplus-chip-lab="${esc(l.id)}" aria-pressed="${!settings.labsOff.includes(l.id)}">${l.logo ? `<img src="${esc(l.logo)}" alt="">` : ""}${esc(l.name)}</button>`).join("")}</div>` : ""}
${state?.noMatch ? '<p class="aap-pnote aap-warn"><span>No model on this page passes these filters, so the charts stay as they were.</span></p>' : Number.isFinite(count) ? `<p class="aap-pnote"><span>${count} configuration${count === 1 ? "" : "s"} on the charts. Models you add with Artificial Analysis's own picker follow these filters too.</span></p>` : ""}`;
  }
  const dataHTML = () => sourceSelect("cost", "Cost") + sourceSelect("time", "Time");
  const switchRow = (key, text) => `<button type="button" class="aap-field aap-toggle" data-aaplus-toggle="${key}" role="switch" aria-checked="${!!settings[key]}"><span>${text}</span><i aria-hidden="true"></i></button>`;
  const displayHTML = () => `${switchRow("chart", "Plan Price vs. API Price chart")}${switchRow("radar", "Strengths radar, in Benchmarks")}<div class="aap-field"><span>Theme</span>${segOf("data-aaplus-theme", [["auto", "Auto"], ["light", "Light"], ["dark", "Dark"]], settings.theme)}</div>`;
  const TAB_NAME = { plans: "Plans", models: "Models", data: "Data", display: "Display" };
  const footHTML = () => '<div class="aap-pop-foot"><button type="button" class="aap-link" data-aaplus-reset>Reset filters</button><button type="button" class="aap-link" data-aaplus-report>Report a bug or request a feature</button></div>';
  function tabsHTML(tabs) {
    const have = tabs.filter((t) => t !== "data" || dataHTML()), cur = have.includes(openTab) ? openTab : have[0];
    const body = { plans: () => plansPanelHTML(), models: modelsHTML, data: dataHTML, display: displayHTML }[cur]();
    return `<div class="aap-tabs" role="tablist">${have.map((t) => `<button type="button" role="tab" data-aaplus-tab="${t}" aria-selected="${t === cur}">${TAB_NAME[t]}</button>`).join("")}</div><div class="aap-tab-body">${body}</div>${footHTML()}`;
  }
  const isOpen = (at, kind) => openPop?.at === at && openPop.kind === kind ? " open" : "";
  const pop = (at, kind, summary, body, { cls = "", title = "", label = "", idle = false } = {}) => `<details class="aap-plans ${cls}" data-pop="${kind}"${isOpen(at, kind)}${idle ? " data-idle" : ""}><summary${title ? ` title="${esc(title)}"` : ""}${label ? ` aria-label="${esc(label)}"` : ""}>${summary}</summary><div class="aap-pop aap-panel">${body}</div></details>`;

  function effortParts() {
    const e = settings.efforts, on = (what) => e.mode === what;
    const known = state?.available?.length ? state.available : ["low", "medium", "high", "xhigh", "max"];
    const efforts = S.EFFORTS.filter((x) => known.includes(x) || (e.mode === "pick" && e.list.includes(x)));
    const presets = `<button type="button" data-aaplus-effort="highest" aria-pressed="${on("highest")}" title="Each model at its highest effort">Highest</button>${state?.headline?.defaultIds?.length ? `<button type="button" data-aaplus-effort="default" aria-pressed="${on("default")}" title="The effort Artificial Analysis marks as each model's API default, where it marks one">API default</button>` : ""}`;
    const picks = efforts.map((x) => `<button type="button" data-aaplus-effort="${x}" aria-pressed="${e.mode === "pick" && e.list.includes(x)}" title="Show models at ${esc(S.EFFORT_LABEL[x])} effort">${esc(S.EFFORT_LABEL[x])}</button>`).join("");
    return { presets, picks };
  }
  const effortRow = () => { const f = effortParts(); return `<span class="aap-group"><span class="aap-lbl">Effort</span><span class="aap-seg" role="group" aria-label="Reasoning effort">${f.presets}<i></i>${f.picks}</span></span>`; };
  const brand = `<span class="aap-brand" title="These controls are added by the AA Plus extension, not by Artificial Analysis">${LOGO}AA Plus</span>`;
  const themeBtn = () => `<button type="button" class="aap-theme" data-aaplus-theme="${S.isDark(settings.theme) ? "light" : "dark"}" aria-pressed="${S.isDark(settings.theme)}" aria-label="Dark mode" title="${S.isDark(settings.theme) ? "Back to the light page" : "Dark mode"}">${S.isDark(settings.theme) ? SUN : MOON}</button>`;
  const flagBtn = (at) => at === "scope" ? `<button type="button" class="aap-theme" data-aaplus-report aria-label="Report a bug or request a feature" title="Report a bug or request a feature">${FLAG}</button>` : "";

  /** The row: pricing and effort, where they get used, then one Settings panel with Priors' tabs, Plans first. */
  function barHTML(at) {
    const extras = S.advancedCount(settings);
    return `${brand}<span class="aap-group"><span class="aap-lbl">Pricing</span>${pricingSeg()}</span>${effortRow()}
${pop(at, "settings", `${SLIDERS}<span class="aap-word">Settings</span>${extras ? `<span class="aap-count">${extras}</span>` : ""}`, tabsHTML(["plans", "models", "data", "display"]), { cls: "aap-settings", title: "Plans, filters, data sources and display", label: `Settings${extras ? `, ${extras} set` : ""}` })}${flagBtn(at)}${themeBtn()}`;
  }

  /** The row above the cards is one line beside AA's tabs when it fits (the word Settings goes first, then the labels), and
   *  otherwise a row of its own above the cards. It never wraps upward: a second line would sit under AA's sticky tab row,
   *  where nothing can be clicked. */
  function fitHead(bar, alone) {
    const kids = [...bar.children], need = () => kids.reduce((w, k) => w + k.offsetWidth, 0) + 10 * (kids.length - 1);
    bar.removeAttribute("data-tight");
    let flow = alone ? "alone" : "";
    if (!flow && innerWidth >= 768) {
      const room = bar.parentElement.clientWidth - 440;
      for (const step of ["icon", "labels"]) if (need() > room) bar.setAttribute("data-tight", step);
      if (need() > room) { bar.removeAttribute("data-tight"); flow = "narrow"; }
    }
    if (flow) bar.setAttribute("data-flow", flow); else bar.removeAttribute("data-flow");
  }

  function placeBar(at, where, how) {
    let bar = document.querySelector(`[data-aaplus-bar][data-at="${at}"]`);
    if (!where) { bar?.remove(); return; }
    if (!bar) { bar = document.createElement("div"); bar.dataset.aaplusBar = ""; bar.dataset.at = at; bar.setAttribute("data-aaplus-ui", ""); }
    if (how === "append" ? where.lastElementChild !== bar : how === "after" ? where.nextElementSibling !== bar : where.previousElementSibling !== bar) where[how](bar);
    const html = barHTML(at);
    // Rebuilt only when something it shows changed, keeping the open panel's scroll position and the control in use.
    if (bar.dataset.key !== html) {
      const scroll = [...bar.querySelectorAll(".aap-pop")].map((p) => [p.parentElement.dataset.pop, p.scrollTop]), focus = bar.contains(document.activeElement) ? document.activeElement : null;
      const mark = focus && ["data-aaplus-lab", "data-aaplus-set", "data-aaplus-check", "data-aaplus-off-lab"].find((a) => focus.hasAttribute(a)), value = mark && focus.getAttribute(mark);
      bar.dataset.key = html; bar.innerHTML = html;
      for (const [pop, top] of scroll) { const p = bar.querySelector(`[data-pop="${pop}"] .aap-pop`); if (p) p.scrollTop = top; }
      if (mark) [...bar.querySelectorAll(`[${mark}]`)].find((el) => el.getAttribute(mark) === value)?.focus({ preventScroll: true });
    }
  }

  /* ---------------- headline cards ---------------- */

  const CARDS = [
    { title: "Intelligence", value: (r) => r.ii, sort: (a, b) => b.value - a.value, format: (v) => v.toFixed(0), label: "inside", priced: false },
    { title: "Time per Task", value: (r) => timeOf(r) == null ? null : timeOf(r) / 60, sort: (a, b) => a.value - b.value, format: (v) => v.toFixed(1), label: "inside", priced: false },
    { title: "Cost per Task", value: (r, ratio) => costOf(r) == null ? null : costOf(r) * (ratio ?? 1), sort: (a, b) => a.value - b.value, format: C.usd, label: "top", priced: true },
  ];
  const charts = new WeakMap();
  /** One configuration per headline model under an effort choice: its best-scoring one when several qualify. */
  function variants(head, efforts) {
    const byId = new Map(rows.map((r) => [r.id, r])), rels = [...new Set(head.ids.map((id) => byId.get(id)?.rel).filter(Boolean))];
    const defaults = new Set(head.defaultIds), checked = new Set(Object.keys(head.patterns ?? {}).map((id) => byId.get(id)?.rel));
    return rels.flatMap((rel) => {
      const best = S.choose(rows.filter((r) => r.rel === rel && S.passes(r, settings, prices)), efforts, defaults).reduce((a, b) => (a && (a.ii ?? -1) >= (b.ii ?? -1) ? a : b), null);
      return best ? [{ ...best, pattern: checked.has(rel) }] : [];
    });
  }
  function headlineCards() {
    const head = state?.headline, ready = head && rows && rowsPath === location.pathname && state.path === location.pathname;
    const found = CARDS.map((def) => [...document.querySelectorAll("h3")].find((h) => !h.closest("[data-aaplus-scope], [data-aaplus-card]") && textOf(h) === def.title)?.closest(".rounded-lg"));
    const picked = ready ? variants(head, settings.efforts) : [];
    const ok = ready && picked.length >= 3 && found.every(Boolean);
    const row = document.querySelector('[role="group"][aria-label="Effort level"]')?.parentElement;
    if (!ok) {
      // Not enough to redraw them faithfully: leave AA's own cards and switch exactly as they are.
      for (const card of found) { if (!card) continue; card.querySelector('[data-aaplus-off="chart"]')?.removeAttribute("data-aaplus-off"); card.querySelector("[data-aaplus-plot]")?.remove(); charts.delete(card); }
      row?.removeAttribute("data-aaplus-off");
      placeBar("head", null);
      return false;
    }
    // In AA's own switch's place, where it sits above the cards; on a page without one, in a row of its own before them.
    if (row) { row.setAttribute("data-aaplus-off", "row"); placeBar("head", row, "after"); } else placeBar("head", found[0].parentElement, "before");
    fitHead(document.querySelector('[data-aaplus-bar][data-at="head"]'), !row);
    const draw = (def, list, pricing) => list.map((r) => { const ratio = def.priced && pricing ? share(r.slug) : null, value = def.value(r, ratio); return value == null ? null : { key: r.rel, name: r.name, color: r.color, logo: r.logo, pattern: r.pattern, value, title: `${r.name}: ${def.format(value)}${def.priced ? (ratio != null ? ` at ${C.pct(ratio)} of API price (${C.usd(costOf(r))})` : " at API price") : ""}` }; }).filter(Boolean).sort(def.sort);
    CARDS.forEach((def, i) => {
      const card = found[i], theirs = [...card.children].find((c) => c.querySelector(".recharts-responsive-container") && !c.hasAttribute("data-aaplus-plot"));
      let host = card.querySelector("[data-aaplus-plot]"), chart = charts.get(card);
      const width = Math.floor(card.clientWidth - 32);
      if (!host || !chart) {
        host?.remove();
        host = document.createElement("div"); host.dataset.aaplusPlot = ""; host.setAttribute("data-aaplus-ui", "");
        (theirs ?? card.lastElementChild).after(host);
        chart = new C.Bars(host, { height: theirs?.firstElementChild?.clientHeight || 288, format: def.format, label: def.label, ariaLabel: def.title });
        charts.set(card, chart);
        // Start from what AA itself shows (highest effort, API prices), so the first change is seen happening.
        chart.update(draw(def, variants(head, { mode: "highest", list: [] }), false), { width });
        chart.key = "";
      }
      theirs?.setAttribute("data-aaplus-off", "chart");
      const items = draw(def, picked, plan()), key = JSON.stringify([items.map((x) => [x.key, x.name, x.value]), width]);
      if (chart.key !== key) { chart.key = key; chart.update(items, { width }); }
    });
    return true;
  }

  /* ---------------- switches on cost charts, and the added chart ---------------- */

  const sourceNote = (kind) => { const m = metric(kind); return m ? `<span class="aap-src" title="${esc(m.note)}">${esc(sourceName(kind))}, per ${esc(m.per)}</span>` : ""; };
  function chartSwitches(cardsOurs) {
    for (const h of document.querySelectorAll("h2, h3")) {
      if (h.closest("[data-aaplus-card]")) continue;
      const mine = h.querySelector(":scope > [data-aaplus-note]"), text = textOf(h);
      // Only where the pricing really applies: charts under AA's model store, and the headline card AA Plus draws.
      const wants = /\bCost\b/.test(text) && !/Image|Video|Speech|Music|Audio/.test(text) && (h.closest("[data-aaplus-scope]") ? !!state?.scope : cardsOurs && text === "Cost per Task" && !!h.closest(".rounded-lg"));
      // A time chart drawn from another source says so too; it has no pricing switch.
      if (!wants && /\bTime\b/.test(text) && /\bTask\b/.test(text) && sourceNote("time") && (h.closest("[data-aaplus-scope]") ? !!state?.scope : cardsOurs)) {
        const html = sourceNote("time");
        if (!mine) { const s = document.createElement("span"); s.dataset.aaplusNote = ""; s.setAttribute("data-aaplus-ui", ""); s.dataset.key = html; s.innerHTML = html; h.append(s); }
        else if (mine.dataset.key !== html) { mine.dataset.key = html; mine.innerHTML = html; }
        continue;
      }
      if (!wants) { mine?.remove(); continue; }
      const html = pricingSeg("aap-mini") + sourceNote("cost");
      if (!mine) { const s = document.createElement("span"); s.dataset.aaplusNote = ""; s.setAttribute("data-aaplus-ui", ""); s.dataset.key = html; s.innerHTML = html; h.append(s); }
      else if (mine.dataset.key !== html) { mine.dataset.key = html; mine.innerHTML = html; }
    }
  }

  let added = null;
  function addedChart() {
    const old = document.querySelector("[data-aaplus-card]:not([data-aaplus-radar])");
    const heads = [...document.querySelectorAll("h2, h3")].filter((h) => !h.closest("[data-aaplus-card]"));
    const where = !settings.chart || !rows || !prices || rowsPath !== location.pathname ? null
      : heads.find((h) => textOf(h) === "Cost per Task")?.closest(".rounded-lg")?.parentElement ?? heads.find((h) => /^Cost per Intelligence Index Task|^Cost to Run/.test(textOf(h)))?.closest('[class*="scroll-mt"]') ?? null;
    const pick = (list) => {
      const seen = new Map(); let left = 0;
      for (const row of list) {
        const id = prices.slugs[row.slug], m = id && prices.models[id], r = share(row.slug), cost = costOf(row);
        if (!m || r == null) { left++; continue; }
        const chosen = settings.plans[m.lab] && m.plans?.[settings.plans[m.lab]] ? settings.plans[m.lab] : m.plan;
        const fee = chosen === m.plan ? m.fee : m.plans[chosen].fee;
        if (!seen.has(id)) seen.set(id, { key: id, name: m.name, color: row.color, logo: row.logo, value: r, title: `${m.name}: ${C.pct(r)} of API price on ${chosen}${fee ? ` ($${fee}/mo)` : ""}. Confidence: ${m.conf}.${cost != null ? ` Cost per task: ${C.usd(cost * r)} on the plan, ${C.usd(cost)} at API price.` : ""}` });
      }
      return { items: [...seen.values()].sort((a, b) => a.value - b.value), left };
    };
    let data = where ? pick(rows.filter((r) => r.sel)) : { items: [], left: 0 };
    if (where && data.items.length < 4) data = pick(rows.filter((r) => r.ii != null).sort((a, b) => b.ii - a.ii).slice(0, 40));
    if (!where || data.items.length < 3) { old?.remove(); added = null; return; }
    let card = old;
    if (!card || !added) {
      old?.remove();
      card = document.createElement("div"); card.dataset.aaplusCard = ""; card.setAttribute("data-aaplus-ui", "");
      card.innerHTML = '<div class="ap-head"><div class="ap-sq"></div><h3>Plan Price vs. API Price</h3></div><div class="ap-sub">Share of the API price a subscriber pays for the same tokens (%) · Lower is better</div><div data-aaplus-plot></div><div class="ap-foot"></div>';
      added = new C.Bars(card.querySelector("[data-aaplus-plot]"), { height: 300, format: C.pct, label: "top", ariaLabel: "Plan price as a share of API price, by model" });
      added.key = "";
    }
    if (card.previousElementSibling !== where) where.after(card);
    const width = Math.floor(card.clientWidth - 34), key = JSON.stringify([data.items.map((x) => [x.key, x.value]), width]);
    if (added.key !== key) { added.key = key; added.update(data.items, { width }); }
    const foot = `Added by AA Plus, not Artificial Analysis. Plan data from <a href="https://mypriors.com" target="_blank" rel="noreferrer">Priors</a>, ${esc(prices.date)}.${data.left ? ` ${data.left} charted model${data.left === 1 ? " has" : "s have"} no first-party plan and ${data.left === 1 ? "is" : "are"} left out.` : ""}`;
    const footEl = card.querySelector(".ap-foot");
    if (footEl.dataset.key !== foot) { footEl.dataset.key = foot; footEl.innerHTML = foot; }
  }

  /* ---------------- strengths radar, in the Benchmarks section ---------------- */

  let radar = null, radarOpen = false, radarQuery = "", lastCand = null, lastPath = null;
  /** Most shapes the radar overlays before it says so; picks past it still draw. */
  const RADAR_READABLE = 6;
  const DASHES = [undefined, "7 4", "2 3"];
  const swatch = (color, dash) => `<svg width="22" height="10" aria-hidden="true"><line x1="1" y1="5" x2="21" y2="5" stroke="${esc(color)}" stroke-width="2.5" stroke-linecap="round"${dash ? ` stroke-dasharray="${esc(dash)}"` : ""}/></svg>`;
  function strengthsCard() {
    const old = document.querySelector("[data-aaplus-radar]");
    const h2 = [...document.querySelectorAll("h2")].find((h) => textOf(h) === "Benchmarks"), section = h2?.closest("section");
    const header = section && [...section.children].find((c) => c.contains(h2));
    const top = state?.selection?.top;
    // A spoke runs from the worst to the best of the models AA is charting, so the leaders spread out instead of
    // crowding the rim as they would against every small model ever scored. With too few of them, Priors' whole field.
    const axes = (strengths?.axes ?? []).map((axis, i) => {
      const scores = (top ?? []).map((row) => strengths.models[row.slug]?.[i]).filter((v) => v != null).sort((x, y) => x - y);
      if (scores.length < 5) return axis;
      const mid = scores.length >> 1;
      return { ...axis, min: scores[0], max: scores.at(-1), median: scores.length % 2 ? scores[mid] : (scores[mid - 1] + scores[mid]) / 2 };
    });
    // The models it can draw: those selected on AA's page that the index's evaluations cover, one per model (its best
    // configuration), by Intelligence Index. As on Priors, it shows the top ones until models are picked; then the picks stick.
    const cand = [], seen = new Set();
    for (const row of settings.radar && header && top && axes.length >= 3 && state.path === location.pathname ? top : []) {
      const scores = strengths.models[row.slug];
      if (seen.has(row.rel) || !scores || scores.filter((v) => v != null).length < 3) continue;
      seen.add(row.rel); cand.push(row);
    }
    // It follows AA's selection: a model selected on the page joins the picks, one deselected leaves the radar (and comes back with it).
    const cur = new Set(cand.map((r) => r.rel));
    let picks = settings.radarPicks;
    const prevCand = lastPath === location.pathname ? lastCand : null;
    if (cand.length) { lastCand = cur; lastPath = location.pathname; }
    if (picks && prevCand && cand.length) {
      const added = [...cur].filter((r) => !prevCand.has(r) && !picks.includes(r));
      // Saved after this draw: saving redraws, and this one already uses them.
      if (added.length) { picks = [...picks, ...added].slice(0, 24); const next = picks; setTimeout(() => change({ radarPicks: next }), 0); }
    }
    const shown = picks ? cand.filter((r) => picks.includes(r.rel)) : cand.slice(0, settings.radarTop);
    const tint = new Map(), series = [];
    for (const row of shown) {
      const scores = strengths.models[row.slug];
      const color = row.color || "#888", used = tint.get(color) ?? 0;
      tint.set(color, used + 1);
      series.push({ key: row.rel, name: row.name, color, dash: DASHES[used % DASHES.length], ii: row.ii, scores, points: scores.map((v, i) => S.spoke(axes[i], v)) });
    }
    if (!cand.length) { old?.remove(); radar = null; return; }
    let card = old;
    if (!card || !radar) {
      old?.remove();
      card = document.createElement("div"); card.dataset.aaplusCard = ""; card.dataset.aaplusRadar = ""; card.setAttribute("data-aaplus-ui", "");
      card.innerHTML = '<div class="ap-head"><div class="ap-sq"></div><h3>Strengths by Evaluation</h3><span class="aap-group aap-pick-host"></span></div><div class="ap-sub"></div><ul class="aap-legend"></ul><p class="aap-empty" hidden>No models picked. Pick some under Models.</p><div data-aaplus-plot></div><div class="ap-foot"></div>';
      card.style.margin = "0 0 32px";
      radar = new C.Radar(card.querySelector("[data-aaplus-plot]"), { size: 380, tip: (i) => radar.tipHTML?.(i) ?? "" });
      radar.key = "";
      card.querySelector(".aap-legend").addEventListener("mouseover", (e) => radar?.focus(e.target.closest("li")?.dataset.key ?? null));
      card.querySelector(".aap-legend").addEventListener("mouseleave", () => radar?.focus(null));
    }
    if (header.nextElementSibling !== card) header.after(card);
    const set = (sel, html) => { const node = card.querySelector(sel); if (node.dataset.key !== html) { node.dataset.key = html; node.innerHTML = html; } };
    const on = new Set(shown.map((r) => r.rel));
    set(".aap-pick-host", `<details class="aap-plans aap-pick"${radarOpen ? " open" : ""}><summary title="Which models the radar draws">Models · ${shown.length} of ${cand.length}</summary><div class="aap-pop"><div class="aap-pick-head"><input type="search" placeholder="Search models" aria-label="Search models" data-aaplus-radar-search><button type="button" data-aaplus-radar-reset title="The top ${settings.radarTop} by Intelligence Index">Top ${settings.radarTop}</button><button type="button" data-aaplus-radar-none>None</button></div><p class="aap-note">The models selected on this page. Select more there and they join the radar.</p>${shown.length > RADAR_READABLE ? `<p class="aap-note">More than ${RADAR_READABLE} overlaid shapes get hard to read.</p>` : ""}${cand.map((r) => `<label data-name="${esc(r.name.toLowerCase())}"><input type="checkbox" data-aaplus-radar-pick="${esc(r.rel)}"${on.has(r.rel) ? " checked" : ""}>${esc(r.name)}<small>${esc(r.ii.toFixed(0))}</small></label>`).join("")}</div></details>`);
    const search = card.querySelector("[data-aaplus-radar-search]");
    if (search && search.value !== radarQuery) search.value = radarQuery;
    filterPicks(card);
    card.querySelector(".aap-empty").hidden = series.length > 0;
    card.querySelector("[data-aaplus-plot]").hidden = series.length === 0;
    card.querySelector(".aap-legend").hidden = series.length === 0;
    if (!series.length) return;
    set(".ap-sub", `The top charted models on each evaluation in the ${esc(strengths.index || "Intelligence Index")} · A spoke runs from the lowest score among the charted models to the highest · Hover an evaluation for what it measures`);
    set(".aap-legend", series.map((s) => `<li data-key="${esc(s.key)}">${swatch(s.color, s.dash)}${esc(s.name)}<small>${esc(s.ii.toFixed(0))}</small></li>`).join("") + '<li><svg width="18" height="10" aria-hidden="true"><rect x="1" y="1" width="16" height="8" rx="2" fill="currentColor" fill-opacity=".08" stroke="currentColor" stroke-opacity=".5" stroke-dasharray="2 2"/></svg><small>Median of charted models</small></li>');
    set(".ap-foot", `Added by AA Plus, not Artificial Analysis. Scores and descriptions from <a href="https://mypriors.com" target="_blank" rel="noreferrer">Priors</a>, ${esc(strengths.date)}, as Artificial Analysis published them.`);
    radar.tipHTML = (i) => { const a = axes[i]; return `<strong>${esc(a.name)}</strong><span class="sub">${esc(a.share.toFixed(0))}% of the index</span><p>${esc(S.blurb(a.name, a.description))}</p>${series.map((s) => `<span class="row"><i style="background:${esc(s.color)}"></i><span>${esc(s.name)}</span><b>${esc(S.score(a, s.scores[i]))}</b></span>`).join("")}`; };
    const key = JSON.stringify([axes.map((a) => a.id), series.map((s) => [s.key, s.name, s.color, s.dash, s.points])]);
    if (radar.key !== key) { radar.key = key; radar.update({ axes: axes.map((a) => ({ key: a.id, name: a.label })), series, ghost: axes.map((a) => S.spoke(a, a.median)) }); }
  }

  /** The picker's search narrows its list in place, so typing never redraws the card. */
  function filterPicks(root = document) {
    const q = radarQuery.trim().toLowerCase();
    for (const l of root.querySelectorAll(".aap-pick label[data-name]")) l.hidden = !!q && !l.dataset.name.includes(q);
  }

  /* ---------------- drawing, and staying on the page ---------------- */

  let queued = false, started = false;
  function render() {
    // Nothing is added before start(): React must first claim the page's markup, and a changed page makes it throw that work away.
    if (queued || !started || !document.body) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      try {
        if (!document.getElementById("aaplus-style")) { const s = document.createElement("style"); s.id = "aaplus-style"; s.textContent = STYLE; document.head.append(s); }
        const ours = headlineCards();
        const scope = state?.scope && state.path === location.pathname ? document.querySelector("[data-aaplus-scope]") : null;
        // Beside the charts, AA's section list has empty room under it: on screens wide enough to show that column, the row stands there
        // as a column of its own and scrolls with the list. Narrower screens keep it as a row above the charts.
        const side = scope && sideColumn(scope);
        if (side) placeBar("scope", side, "append"); else placeBar("scope", scope, "before");
        document.querySelector('[data-aaplus-bar][data-at="scope"]')?.toggleAttribute("data-side", !!side);
        stickyRow();
        chartSwitches(ours);
        addedChart();
        strengthsCard();
        rememberPage();
      } catch (e) { console.warn("AA Plus:", e); }
    });
  }

  /* What the report form and the toolbar popup need to know about the page: nothing about the person, only how AA Plus is doing here. */
  let lastDiag = "", diagTimer = 0;
  function rememberPage() {
    if (!alive || !state || state.path !== location.pathname) return;
    const list = charted(), diag = { version: chrome.runtime.getManifest().version, path: location.pathname, charted: list.length, priced: list.filter((r) => share(r.slug) != null).length, noPlan: list.filter((r) => share(r.slug) == null).map((r) => r.slug).slice(0, 10), noMatch: !!state.noMatch, labs: (state.labs ?? []).map(({ id, name }) => ({ id, name })), models: [...new Set(list.map((r) => prices?.slugs?.[r.slug]).filter(Boolean))].slice(0, 80), rows: rows?.length ?? 0 }, sig = JSON.stringify(diag);
    if (sig === lastDiag) return;
    lastDiag = sig; clearTimeout(diagTimer);
    diagTimer = setTimeout(() => { try { chrome.storage.local.set({ diag }); } catch { alive = false; } }, 1200);
  }

  /* ---------------- a one-time ask for a GitHub star ----------------
   * Shown once ever, to someone who has come back to AA with AA Plus (a second visit: AA opened again after half an hour
   * or more away) and has clicked at least one AA Plus control, here or in the popup. Never again after it has shown. */
  const STAR_KEY = "star", VISIT_GAP_MS = 30 * 60 * 1000, REPO = "https://github.com/adamholter/aa-plus";
  let star = null, asked = false;
  function starAsk() {
    if (asked || !star || star.shown || star.visits < 2 || !star.clicked || !alive) return;
    asked = true; star.shown = true;
    try { chrome.storage.local.set({ [STAR_KEY]: star }); } catch { alive = false; return; }
    setTimeout(() => {
      const toast = document.createElement("div");
      toast.className = "aap-toast"; toast.setAttribute("data-aaplus-ui", ""); toast.setAttribute("role", "status");
      toast.innerHTML = `<span class="aap-brand">${LOGO}</span><p>Finding AA Plus useful? A star on GitHub helps other people find it.</p><a href="${REPO}" target="_blank" rel="noopener">Star on GitHub</a><button type="button" aria-label="Close">×</button>`;
      const close = () => { toast.removeAttribute("data-in"); setTimeout(() => toast.remove(), 300); };
      toast.querySelector("a").addEventListener("click", close);
      toast.querySelector("button").addEventListener("click", close);
      document.body.append(toast);
      requestAnimationFrame(() => requestAnimationFrame(() => toast.setAttribute("data-in", "")));
    }, 1500);
  }
  function starVisit() {
    try {
      chrome.storage.local.get(STAR_KEY, (got) => {
        star = { visits: 0, last: 0, clicked: false, shown: false, ...(got?.[STAR_KEY] ?? {}) };
        if (star.shown) return;
        const now = Date.now();
        if (now - star.last >= VISIT_GAP_MS) star.visits++;
        star.last = now;
        chrome.storage.local.set({ [STAR_KEY]: star });
        starAsk();
      });
      // Time on AA keeps a visit going: what counts as away is half an hour without AA open.
      setInterval(() => { if (star && !star.shown && document.visibilityState === "visible") { star.last = Date.now(); try { chrome.storage.local.set({ [STAR_KEY]: star }); } catch { alive = false; } } }, 5 * 60 * 1000);
      chrome.storage.onChanged.addListener((changes, area) => { if (area === "local" && changes[STAR_KEY]?.newValue) { const n = changes[STAR_KEY].newValue; star = { ...star, ...n, clicked: !!(star?.clicked || n.clicked), shown: !!(star?.shown || n.shown) }; starAsk(); } });
    } catch { alive = false; }
  }
  function starClicked() {
    if (!star || star.shown || star.clicked) return;
    star.clicked = true;
    try { chrome.storage.local.set({ [STAR_KEY]: star }); } catch { alive = false; }
    starAsk();
  }

  document.addEventListener("click", (e) => {
    const t = e.target instanceof Element ? e.target.closest("button:is([data-aaplus-pricing], [data-aaplus-effort], [data-aaplus-theme], [data-aaplus-radar-top], [data-aaplus-radar-reset], [data-aaplus-radar-none], [data-aaplus-report], [data-aaplus-reset], [data-aaplus-labs], [data-aaplus-tier], [data-aaplus-open-lab], [data-aaplus-plan-lab], [data-aaplus-more-labs], [data-aaplus-tab], [data-aaplus-reading], [data-aaplus-free], [data-aaplus-chip-lab], [data-aaplus-weights], [data-aaplus-toggle])") : null;
    if (!t) {
      // A click elsewhere closes an open plan list or model picker.
      if ((openPop || radarOpen) && !(e.target instanceof Element && e.target.closest(".aap-plans"))) { openPop = null; radarOpen = false; for (const d of document.querySelectorAll(".aap-plans[open]")) d.open = false; }
      return;
    }
    e.preventDefault(); e.stopPropagation();
    if (!alive) return;
    if (t.hasAttribute("data-aaplus-report")) { try { chrome.runtime.sendMessage({ type: "open-report" }); } catch { alive = false; } return; }
    // Opening a lab's plans, a tab or the other labs only changes what the panel shows.
    if (t.dataset.aaplusOpenLab) { openLab = openLab === t.dataset.aaplusOpenLab ? null : t.dataset.aaplusOpenLab; justOpened = openLab; render(); return; }
    if (t.dataset.aaplusTab) { openTab = t.dataset.aaplusTab; render(); return; }
    if (t.hasAttribute("data-aaplus-more-labs")) { moreLabs = !moreLabs; render(); return; }
    starClicked();
    justOpened = null;
    if (t.dataset.aaplusTier != null) { const tier = Number(t.dataset.aaplusTier); change({ pricing: "plan", plans: tier ? S.tierPicks(prices, tier) : {} }); return; }
    if (t.dataset.aaplusPlanLab) {
      const lab = t.dataset.aaplusPlanLab, want = t.dataset.aaplusPlan, next = { ...settings.plans }, now = S.labPlans(prices, settings).find((x) => x.lab.id === lab)?.current;
      // Clicking the plan a lab is on goes back to its default; any other plan prices the lab on it.
      if (!want || (now?.plan === want)) delete next[lab]; else next[lab] = want;
      change({ plans: next, pricing: "plan" }); return;
    }
    if (t.dataset.aaplusReading != null) { change({ reading: t.dataset.aaplusReading || null }); return; }
    if (t.dataset.aaplusFree) { change({ freeTiers: t.dataset.aaplusFree === "1" }); return; }
    if (t.dataset.aaplusChipLab) { const id = t.dataset.aaplusChipLab; change({ labsOff: settings.labsOff.includes(id) ? settings.labsOff.filter((l) => l !== id) : [...settings.labsOff, id] }); return; }
    if (t.dataset.aaplusWeights) { change({ weights: t.dataset.aaplusWeights }); return; }
    if (t.dataset.aaplusToggle) { change({ [t.dataset.aaplusToggle]: !settings[t.dataset.aaplusToggle] }); return; }
    if (t.hasAttribute("data-aaplus-reset")) change({ ...S.ADVANCED, labsOff: [] });
    else if (t.dataset.aaplusLabs) change({ labsOff: t.dataset.aaplusLabs === "all" ? [] : (state?.labs ?? []).map((l) => l.id) });
    else if (t.dataset.aaplusPricing) { if (t.dataset.aaplusPricing !== settings.pricing) change({ pricing: t.dataset.aaplusPricing }); }
    else if (t.dataset.aaplusTheme) change({ theme: t.dataset.aaplusTheme });
    else if (t.dataset.aaplusRadarTop) change({ radarTop: Number(t.dataset.aaplusRadarTop) });
    else if (t.hasAttribute("data-aaplus-radar-reset")) change({ radarPicks: null });
    else if (t.hasAttribute("data-aaplus-radar-none")) change({ radarPicks: [] });
    else change({ efforts: S.toggleEffort(settings.efforts, t.dataset.aaplusEffort) });
  }, true);
  document.addEventListener("toggle", (e) => {
    if (!(e.target instanceof Element) || !e.target.classList.contains("aap-plans")) return;
    if (e.target.classList.contains("aap-pick")) { radarOpen = e.target.open; return; }
    const at = e.target.closest("[data-aaplus-bar]")?.dataset.at, kind = e.target.dataset.pop;
    if (e.target.open) {
      openPop = { at, kind };
      // One panel at a time.
      for (const d of document.querySelectorAll("[data-aaplus-bar] details[open]")) if (d !== e.target) d.open = false;
      placePanels();
    } else if (openPop?.at === at && openPop.kind === kind) openPop = null;
  }, true);
  document.addEventListener("input", (e) => {
    if (!(e.target instanceof Element) || !e.target.hasAttribute("data-aaplus-radar-search")) return;
    radarQuery = e.target.value; filterPicks();
  }, true);
  document.addEventListener("change", (e) => {
    const pick = e.target instanceof Element ? e.target.getAttribute("data-aaplus-radar-pick") : null;
    if (pick && alive) {
      // The first pick starts from what is drawn now (the top models), so ticking one adds it rather than replacing them.
      const boxes = [...document.querySelectorAll("[data-aaplus-radar-pick]")], listed = new Set(boxes.map((i) => i.getAttribute("data-aaplus-radar-pick")));
      // Picks for models not selected on the page right now are kept, so selecting one again brings it back.
      const kept = (settings.radarPicks ?? []).filter((r) => !listed.has(r));
      change({ radarPicks: [...kept, ...boxes.filter((i) => i.checked).map((i) => i.getAttribute("data-aaplus-radar-pick"))] });
      return;
    }
    if (e.target instanceof Element && alive) {
      const key = e.target.getAttribute("data-aaplus-set"), check = e.target.getAttribute("data-aaplus-check"), off = e.target.getAttribute("data-aaplus-off-lab");
      if (key || check || off) {
        starClicked();
        if (key) change({ [key]: e.target.value });
        else if (check) change({ [check]: e.target.checked });
        else change({ labsOff: e.target.checked ? settings.labsOff.filter((l) => l !== off) : [...settings.labsOff, off] });
        return;
      }
    }
    const lab = e.target instanceof Element ? e.target.getAttribute("data-aaplus-lab") : null;
    if (!lab || !alive) return;
    starClicked();
    const plans = { ...settings.plans };
    if (e.target.value) plans[lab] = e.target.value; else delete plans[lab];
    // A plan only shows under Subscription pricing, so picking one turns it on.
    change(e.target.value && !plan() ? { plans, pricing: "plan" } : { plans });
  }, true);

  /** AA's sticky section list beside the charts (its left column), when the page shows it; the column's own end keeps it with the charts. */
  function sideColumn(scope) {
    const aside = [scope, ...scope.querySelectorAll("aside")].find((el) => el.tagName === "ASIDE") ?? scope.querySelector("aside");
    const list = aside?.firstElementChild;
    if (!list || getComputedStyle(aside).display === "none" || aside.clientWidth < 160 || getComputedStyle(list).position !== "sticky") return null;
    // A sticky column taller than the window would hide its last controls: then the row stays above the charts. The row's own height is
    // over-estimated while it is elsewhere, so a window at the edge does not flip it back and forth.
    const bar = document.querySelector('[data-aaplus-bar][data-at="scope"]');
    const need = list.offsetHeight + (bar && list.contains(bar) ? 0 : 380) + (parseFloat(getComputedStyle(list).top) || 0) + 16;
    return need <= innerHeight ? list : null;
  }

  /** Beside the charts a panel is pinned to the window, so all of it can be reached however far down the column its button sits. */
  function placePanels() {
    for (const d of document.querySelectorAll("[data-aaplus-bar][data-side] details[open]")) {
      const pop = d.querySelector(":scope > .aap-pop"), r = d.getBoundingClientRect(), most = Math.min(560, innerHeight - 24);
      pop.style.position = "fixed"; pop.style.left = `${Math.round(r.right + 16)}px`; pop.style.maxHeight = `${most}px`;
      pop.style.top = `${Math.round(Math.max(12, Math.min(r.top - 8, innerHeight - 12 - Math.min(pop.scrollHeight, most))))}px`;
    }
  }

  /** The sticky row belongs to AA's charts: once they have scrolled away, so has it. In the side column it ends with the column. */
  function stickyRow() {
    const bar = document.querySelector('[data-aaplus-bar][data-at="scope"]');
    if (!bar) return;
    placePanels();
    if (bar.hasAttribute("data-side")) { bar.removeAttribute("data-away"); return; }
    // On the home page AA's store also wraps the image, video and speech sections that follow; the row stops where they start.
    const media = [...document.querySelectorAll("[data-aaplus-scope] h2")].find((h) => /^More from/.test(textOf(h)));
    let bottom = -Infinity;
    for (const el of document.querySelectorAll("[data-aaplus-scope]")) bottom = Math.max(bottom, el.getBoundingClientRect().bottom);
    if (media) bottom = Math.min(bottom, media.getBoundingClientRect().top);
    bar.toggleAttribute("data-away", bottom < 260);
  }

  function start() {
    started = true;
    configure(); render(); starVisit();
    let ticking = false;
    window.addEventListener("scroll", () => { if (ticking) return; ticking = true; requestAnimationFrame(() => { ticking = false; stickyRow(); }); }, { passive: true });
    window.postMessage({ aaplus: "ask" }, location.origin);
    // AA is a single-page app: sections come and go, and it redraws its own headings.
    // A pending redraw is left to run: restarting its wait on every change would put it off for as long as the page stays busy.
    let timer = 0;
    const soon = (ms) => { if (!timer) timer = setTimeout(() => { timer = 0; render(); }, ms); };
    new MutationObserver((list) => {
      if (list.every((m) => (m.target.nodeType === 1 ? m.target : m.target.parentElement)?.closest?.("[data-aaplus-ui]"))) return;
      soon(250);
    }).observe(document.body, { childList: true, subtree: true });
    window.addEventListener("resize", () => soon(150));
  }
  // After the page has drawn itself, so nothing is added while React is still claiming its markup.
  if (document.readyState === "complete") start(); else window.addEventListener("load", () => setTimeout(start, 200));
})();
