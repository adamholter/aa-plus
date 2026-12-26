// Loads the unpacked extension in a headless Chromium and checks it on the live Artificial Analysis site.
//   node test/run.mjs [--base http://localhost:48766] [--shots <dir>]
// No window opens. The profile is a throwaway directory, never a real Chrome profile.
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const PLAYWRIGHT = process.env.PLAYWRIGHT ?? "playwright";
const { chromium } = await import(PLAYWRIGHT);
const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; };
const ext = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), base = arg("--base"), shots = arg("--shots");
if (shots) mkdirSync(shots, { recursive: true });
const failures = [];
const check = async (name, fn) => { try { await fn(); console.log(`ok   ${name}`); } catch (e) { failures.push(name); console.error(`FAIL ${name}: ${e.message.split("\n")[0]}${process.env.AAPLUS_STACK ? `\n${(e.stack ?? "").split("\n").filter((l) => l.includes("run.mjs")).slice(0, 2).join("\n")}` : ""}`); } };

await check("the page-side copy of the shared code matches the original", async () => {
  // Chrome injects one file into one world only, so the page-side script loads a copy. `cp shared.js shared.page.js` after editing.
  assert.equal(readFileSync(path.join(ext, "shared.page.js"), "utf8"), readFileSync(path.join(ext, "shared.js"), "utf8"));
});

await check("nothing about models, plans or benchmarks is written into the extension", async () => {
  // All of it is fetched from Priors (background.js) or read from the page; a name in the source would be a frozen copy.
  for (const file of readdirSync(ext).filter((f) => /\.(js|html)$/.test(f))) {
    const hit = readFileSync(path.join(ext, file), "utf8").match(/claude|gpt-\d|gemini|grok|opus|sonnet|briefcase|omniscience|frontiercode|chatgpt plus|claude pro/i);
    assert.equal(hit, null, `${file} names "${hit?.[0]}"`);
  }
});

const profile = mkdtempSync(path.join(tmpdir(), "aaplus-test-"));
const ctx = await chromium.launchPersistentContext(profile, { channel: "chromium", headless: true, viewport: { width: 1440, height: 1000 }, args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`] });
try {
  const worker = ctx.serviceWorkers()[0] ?? await ctx.waitForEvent("serviceworker", { timeout: 15000 });
  const id = new URL(worker.url()).host;
  if (base) await worker.evaluate((b) => chrome.storage.local.set({ base: b }), base);
  const fetched = new Set();
  worker.on("request", (r) => { if (/\/api\/(plan-prices|aa-strengths)$/.test(r.url())) fetched.add(new URL(r.url()).pathname); });
  ctx.on("request", (r) => { if (/\/api\/(plan-prices|aa-strengths)$/.test(r.url())) fetched.add(new URL(r.url()).pathname); });
  const page = await ctx.newPage();
  const errors = [];
  let loads = 0;
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (/AA Plus:/.test(m.text())) errors.push(m.text()); });
  page.on("load", () => loads++);
  const shot = async (name) => { if (shots) await page.screenshot({ path: path.join(shots, `${name}.png`) }); };
  const head = page.locator('[data-aaplus-bar][data-at="head"]'), scopeBar = page.locator('[data-aaplus-bar][data-at="scope"]');
  // A row's own controls, not the copies inside its Settings panel (the Plans tab has a pricing switch too, Display a theme switch).
  const H = (sel) => head.locator(`${sel}:not(.aap-pop *)`), SB = (sel) => scopeBar.locator(`${sel}:not(.aap-pop *)`);
  /** Opens the row's Settings panel on one of its tabs. */
  const settingsTab = async (bar, tab) => {
    const panel = bar.locator('details[data-pop="settings"]');
    if (!(await panel.evaluate((d) => d.open))) await panel.locator("summary").click();
    await panel.locator(`[data-aaplus-tab="${tab}"]`).click();
    await page.waitForTimeout(300);
    return panel;
  };
  /** A headline card as AA Plus draws it: its bars left to right, each with the model's label and the value shown. */
  const card = (title) => page.evaluate((t) => {
    const c = [...document.querySelectorAll("h3")].find((h) => h.textContent.trim().startsWith(t) && !h.closest("[data-aaplus-scope]"))?.closest(".rounded-lg");
    return [...(c?.querySelectorAll("[data-aaplus-plot] svg > g:last-child > g") ?? [])].map((g) => ({ x: Number(/translate\(([\d.-]+)/.exec(g.getAttribute("transform"))[1]), value: g.querySelector('text[text-anchor="middle"]').textContent, name: [...g.querySelectorAll("tspan")].map((s) => s.textContent).join(" ") })).sort((a, b) => a.x - b.x);
  }, title);
  const dollars = (bars) => bars.map((b) => Number(b.value.replace(/[$,]/g, "")));
  /** Every AA chart under its model store whose title carries the pricing switch, with the dollar figures it draws. */
  const switched = async () => {
    const height = await page.evaluate(() => document.documentElement.scrollHeight);
    for (let y = 0; y < Math.min(height, 20000); y += 700) { await page.evaluate((to) => window.scrollTo(0, to), y); await page.waitForTimeout(250); }
    await page.waitForTimeout(1200);
    const out = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll("[data-aaplus-scope] h3")].filter((h) => h.querySelector("[data-aaplus-note]")).map((h, i) => {
      let box = h.parentElement;
      while (box.parentElement && !box.querySelector(".recharts-surface")) box = box.parentElement;
      return [`${i} ${[...h.childNodes].filter((n) => n.nodeType === 3 || !n.hasAttribute?.("data-aaplus-ui")).map((n) => n.textContent).join("").trim()}`, [...box.querySelectorAll("svg text")].map((t) => t.textContent.trim()).filter((t) => /^\$[\d.,]+[kKmM]?$/.test(t)).join(" ")];
    })));
    await page.evaluate(() => window.scrollTo(0, 0));
    return out;
  };
  const models = async () => Number((await page.locator("text=/^\\d+ of \\d+ models$/").first().innerText()).split(" ")[0]);

  await page.goto("https://artificialanalysis.ai/", { waitUntil: "domcontentloaded", timeout: 60000 });
  await head.waitFor({ timeout: 45000 });
  await page.waitForTimeout(2500);

  let plan;
  await check("the controls sit inline where AA's effort switch was, and the cost card opens on subscription pricing", async () => {
    assert.equal(await page.locator('[role="group"][aria-label="Effort level"]').isVisible(), false, "AA's own Max | API Default switch is replaced");
    const text = (await head.innerText()).replace(/\s+/g, " ");
    for (const word of ["AA Plus", "Pricing", "API", "Subscription", "Effort", "Highest", "API default", "High", "Max"]) assert.ok(text.includes(word), `the row has "${word}": ${text}`);
    // Where the row is short of room the word Settings goes before the labels, and the icon keeps its name.
    assert.equal(await head.locator('details[data-pop="settings"] > summary').getAttribute("aria-label"), "Settings");
    assert.deepEqual(await H('[aria-pressed="true"]').allInnerTexts(), ["Subscription", "Highest"]);
    plan = await card("Cost per Task");
    assert.ok(plan.length >= 8, `the cost card is drawn (${plan.length} bars)`);
    assert.deepEqual(dollars(plan), [...dollars(plan)].sort((a, b) => a - b), "cheapest first");
    assert.equal(await page.locator("#aaplus-root").count(), 0, "no floating panel");
    await shot("home-plan");
  });

  await check("switching to API updates the cards in place, with the bars moving through the values between", async () => {
    await H('[data-aaplus-pricing="api"]').click();
    await page.waitForTimeout(200);
    const mid = await card("Cost per Task");
    await page.waitForTimeout(900);
    const api = await card("Cost per Task");
    assert.ok(Math.max(...dollars(api)) > Math.max(...dollars(plan)) * 2, `API costs are well above plan costs (${Math.max(...dollars(api))} vs ${Math.max(...dollars(plan))})`);
    assert.deepEqual(dollars(api), [...dollars(api)].sort((a, b) => a - b), "still cheapest first");
    const top = Math.max(...dollars(mid));
    assert.ok(top > Math.max(...dollars(plan)) && top < Math.max(...dollars(api)), `a frame in between shows a value in between (${top})`);
    assert.equal(loads, 1, "the page was not reloaded");
    assert.deepEqual(await page.locator('h3:has-text("Cost per Task") [data-aaplus-note] [aria-pressed="true"]').first().allInnerTexts(), ["API"], "the switch on the card follows");
    await shot("home-api");
  });

  await check("an effort pick changes which configuration each headline model shows", async () => {
    const before = await card("Intelligence");
    await H('[data-aaplus-effort="high"]').click();
    await page.waitForTimeout(1100);
    const high = await card("Intelligence");
    assert.ok(high.length >= 5, `bars at high effort: ${high.map((b) => b.name).join(", ")}`);
    for (const b of high) assert.ok(!/\((max|xhigh|medium|low)\)/.test(b.name), `${b.name} is not another effort`);
    assert.ok(high.some((b) => /\(high\)/.test(b.name)) && before.some((b) => /\(max\)/.test(b.name)), "labels name the effort shown");
    assert.deepEqual(await H('[aria-pressed="true"]').allInnerTexts(), ["API", "High"]);
    await H('[data-aaplus-effort="default"]').click();
    await page.waitForTimeout(1100);
    const marked = await card("Intelligence");
    assert.notDeepEqual(marked.map((b) => b.name), before.map((b) => b.name), "API default differs from highest");
    await H('[data-aaplus-effort="highest"]').click();
    await page.waitForTimeout(1100);
    assert.deepEqual((await card("Intelligence")).map((b) => b.name), before.map((b) => b.name), "Highest restores AA's own set");
  });

  await check("every control in the row above the cards can be clicked, at either pricing and at narrower widths", async () => {
    // The row once wrapped onto a second line under Subscription pricing, and the line it pushed up sat under AA's sticky tabs.
    const covered = () => page.evaluate(() => {
      const bar = document.querySelector('[data-aaplus-bar][data-at="head"]'), tabs = [...document.querySelectorAll(".sticky")].find((e) => e.querySelector('[aria-current]'));
      const bad = [...bar.querySelectorAll("button, summary")].filter((b) => b.checkVisibility()).filter((b) => { const r = b.getBoundingClientRect(), hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return !hit || !b.contains(hit); }).map((b) => b.textContent.trim() || b.getAttribute("aria-label"));
      return { bad, under: tabs ? bar.getBoundingClientRect().top < tabs.getBoundingClientRect().bottom - 1 : null, flow: bar.getAttribute("data-flow"), tight: bar.hasAttribute("data-tight") };
    });
    const seen = [];
    for (const pricing of ["plan", "api"]) {
      await H(`[data-aaplus-pricing="${pricing}"]`).click();
      for (const width of [1440, 1280, 1024]) {
        await page.setViewportSize({ width, height: 1000 });
        await page.waitForTimeout(700);
        const got = await covered();
        seen.push(`${pricing}@${width}:${got.flow ?? (got.tight ? "tight" : "full")}`);
        assert.deepEqual(got.bad, [], `${pricing} pricing at ${width}px: covered controls: ${got.bad.join(", ")}`);
        assert.equal(got.under, false, `${pricing} pricing at ${width}px: the row reaches under AA's tabs`);
      }
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.waitForTimeout(700);
    const at = await head.boundingBox();
    await H('[data-aaplus-pricing="plan"]').click();
    await page.waitForTimeout(700);
    assert.deepEqual(await head.boundingBox(), at, "the row keeps its place when the pricing changes");
    await H('[data-aaplus-effort="medium"]').click();
    await page.waitForTimeout(900);
    assert.deepEqual(await H('[aria-pressed="true"]').allInnerTexts(), ["Subscription", "Medium"], `an effort pick under Subscription pricing (${seen.join(" ")})`);
    await H('[data-aaplus-effort="highest"]').click();
    await H('[data-aaplus-pricing="api"]').click();
    await page.waitForTimeout(900);
  });

  let apiCharts;
  await check("AA's own charts follow: the switch beside a cost chart's title reprices it without a reload", async () => {
    apiCharts = await switched();
    assert.ok(Object.keys(apiCharts).length >= 2, `cost charts with a switch: ${Object.keys(apiCharts).join(" | ")}`);
    const first = page.locator("[data-aaplus-scope] h3:has([data-aaplus-note])").first();
    await first.scrollIntoViewIfNeeded();
    await first.locator('[data-aaplus-pricing="plan"]').click();
    await page.waitForTimeout(2500);
    const planCharts = await switched();
    const same = Object.entries(planCharts).filter(([title, figures]) => !figures || figures === apiCharts[title]).map(([title]) => title);
    for (const [title, figures] of Object.entries(planCharts)) console.log(`     ${title}: plan [${figures.slice(0, 60)}] api [${(apiCharts[title] ?? "").slice(0, 60)}]`);
    assert.deepEqual(same, [], "charts carrying the switch whose figures did not change");
    assert.equal(loads, 1, "still the same page load");
    assert.deepEqual(await H('[aria-pressed="true"]').allInnerTexts(), ["Subscription", "Highest"], "every copy of the control agrees");
  });

  await check("on a wide window the controls stand in AA's section column beside the charts, and return above them when it is narrow or short", async () => {
    const where = () => scopeBar.evaluate((bar) => {
      const b = bar.getBoundingClientRect(), list = bar.closest("aside")?.firstElementChild;
      const chart = document.querySelector("[data-aaplus-scope] .recharts-responsive-container")?.getBoundingClientRect();
      return { side: bar.hasAttribute("data-side"), inAside: !!bar.closest("aside"), sticky: list ? getComputedStyle(list).position : null, right: b.right, chartLeft: chart?.left ?? null, w: b.width };
    });
    const wide = await where();
    assert.ok(wide.side && wide.inAside && wide.sticky === "sticky", `in the sticky section column: ${JSON.stringify(wide)}`);
    assert.ok(wide.chartLeft == null || wide.right <= wide.chartLeft, "left of the charts, not over them");
    for (const size of [{ width: 900, height: 1000 }, { width: 1440, height: 640 }]) {
      await page.setViewportSize(size);
      await page.waitForTimeout(800);
      const w = await where();
      assert.ok(!w.side && !w.inAside, `${size.width}x${size.height}: a row above the charts (${JSON.stringify(w)})`);
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.waitForTimeout(800);
    assert.ok((await where()).side, "back in the column");
  });

  await check("the row above AA's charts picks efforts for them, and Highest puts the selection back", async () => {
    await scopeBar.scrollIntoViewIfNeeded();
    const before = await models();
    await SB('[data-aaplus-effort="medium"]').click();
    await page.waitForTimeout(2500);
    const medium = await models();
    assert.notEqual(medium, before, `the selection changed (${before} -> ${medium})`);
    await SB('[data-aaplus-effort="max"]').click();
    await page.waitForTimeout(2500);
    assert.ok(await models() > medium, "a second effort adds configurations");
    assert.deepEqual(await SB('[aria-pressed="true"]').allInnerTexts(), ["Subscription", "Medium", "Max"]);
    await SB('[data-aaplus-effort="highest"]').click();
    await page.waitForTimeout(2500);
    assert.equal(await models(), before, "back to AA's own selection");
    await shot("scope-bar");
  });

  await check("a plan picked for a lab reprices its models, and the added chart moves with it", async () => {
    await page.evaluate(() => window.scrollTo(0, 0));
    const before = await card("Cost per Task");
    const chart = page.locator("[data-aaplus-card]:not([data-aaplus-radar])");
    assert.equal(await chart.locator("h3").innerText(), "Plan Price vs. API Price");
    const shares = () => chart.locator('svg text[text-anchor="middle"]').allTextContents();
    const sharesBefore = await shares();
    assert.ok(sharesBefore.length >= 4 && sharesBefore.every((t) => /^\d+(\.\d)?%$/.test(t)), `every bar carries its share: ${sharesBefore.join(" ")}`);
    // Settings opens on Plans: one row per lab with the plan it is on and its API value per dollar.
    const panel = await settingsTab(head, "plans");
    const row = panel.locator('[data-aaplus-open-lab="anthropic"]');
    assert.match(await row.innerText(), /\d+(\.\d)?x$/, "the lab's row ends in its value per dollar");
    await row.click();
    const plans = panel.locator('[data-aaplus-plan-lab="anthropic"]:not([data-aaplus-plan=""])');
    await plans.first().waitFor();
    assert.ok(await plans.count() >= 3, "opening the row lists the lab's plans");
    const values = (await plans.allInnerTexts()).map((t) => Number(t.match(/([\d.]+)x\s*$/)?.[1] ?? 0));
    assert.deepEqual(values, [...values].sort((a, b) => b - a), `biggest value first: ${values.join(" ")}`);
    // Not every plan a lab lists sells the models on the card (Priors lists resellers too): the first one that does.
    let changed = false, picked;
    for (let i = 0, n = await plans.count(); i < n && !changed; i++) {
      if (await plans.nth(i).evaluate((b) => b.classList.contains("is-on"))) continue;
      picked = await plans.nth(i).getAttribute("data-aaplus-plan");
      await plans.nth(i).click();
      await page.waitForTimeout(1200);
      changed = JSON.stringify(dollars(await card("Cost per Task"))) !== JSON.stringify(dollars(before));
    }
    assert.ok(changed, "the cost card changed for one of the lab's plans");
    assert.notDeepEqual(await shares(), sharesBefore, "the added chart changed");
    assert.ok(await panel.locator(`[data-aaplus-plan="${picked}"].is-on`).isVisible(), "the plan list stays open while the page redraws, on the pick");
    assert.match(await row.innerText(), new RegExp(picked.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), "the row says the plan it is on now");
    await panel.locator(`[data-aaplus-plan="${picked}"]`).click();
    await page.waitForTimeout(1200);
    assert.deepEqual(dollars(await card("Cost per Task")), dollars(before), "clicking the pick again puts the default back");
    await page.mouse.click(300, 300);
    assert.equal(await panel.evaluate((d) => d.open), false, "a click elsewhere closes it");
    if (shots) { await chart.scrollIntoViewIfNeeded(); await chart.screenshot({ path: path.join(shots, "added-chart.png") }); }
  });

  await check("a plan spent in one coding tool names it, with Priors' note", async () => {
    await page.evaluate(() => window.scrollTo(0, 0));
    const panel = await settingsTab(head, "plans"), labs = await worker.evaluate(() => chrome.storage.local.get("cache").then((g) => g.cache?.data?.labs ?? []));
    const lab = labs.find((l) => l.plans.some((p) => p.usedIn));
    assert.ok(lab, "Priors names the tool for at least one lab's plans");
    const row = panel.locator(`[data-aaplus-open-lab="${lab.id}"]`);
    if (!await row.count()) await panel.locator("[data-aaplus-more-labs]").click();
    const text = await row.innerText(), plan = lab.plans.find((p) => p.usedIn && text.includes(p.plan));
    assert.ok(plan && text.includes(plan.usedIn), `the row names the tool: ${text}`);
    await row.click();
    await page.waitForTimeout(400);   // the list opens with a short animation
    assert.ok((await panel.locator(".aap-lab-plans").innerText()).includes(plan.note), "the open lab shows the note");
    if (shots) await panel.screenshot({ path: path.join(shots, "plan-tool.png") });
    await row.click(); await page.mouse.click(300, 300);
  });

  await check("a plan budget puts every lab on Priors' pick for it in one step, and Reset goes back", async () => {
    await page.evaluate(() => window.scrollTo(0, 0));
    const before = await card("Cost per Task");
    const panel = await settingsTab(head, "plans");
    const tiers = panel.locator("[data-aaplus-tier]:not(.aap-link)");
    assert.deepEqual(await tiers.allInnerTexts(), ["Default", "$20", "$100", "$200"]);
    const stored = () => worker.evaluate(() => chrome.storage.local.get(["settings", "cache"]).then((g) => ({ plans: g.settings?.plans ?? {}, labs: g.cache?.data?.labs ?? [] })));
    await panel.locator('[data-aaplus-tier="20"]').click();
    await page.waitForTimeout(1500);
    const at20 = await stored(), want = Object.fromEntries(at20.labs.filter((l) => l.tiers?.[20]).map((l) => [l.id, l.tiers[20]]));
    assert.ok(Object.keys(want).length >= 5, `Priors names a $20 plan for most labs (${Object.keys(want).join(", ")})`);
    assert.deepEqual(at20.plans, want, "every lab is on its $20 plan");
    assert.deepEqual(await panel.locator('[data-aaplus-tier][aria-pressed="true"]').allInnerTexts(), ["$20"]);
    assert.notDeepEqual(dollars(await card("Cost per Task")), dollars(before), "the cost card follows the budget");
    assert.match(await panel.innerText(), /up to \$20\/mo/);
    // A pick by hand on top of a budget is no budget any more: none of the four is pressed, and Reset clears every pick.
    await panel.locator('[data-aaplus-open-lab="openai"]').click();
    await panel.locator('[data-aaplus-plan-lab="openai"]:not(.is-on):not([data-aaplus-plan=""])').first().click();
    await page.waitForTimeout(800);
    assert.deepEqual(await panel.locator('[data-aaplus-tier][aria-pressed="true"]').allInnerTexts(), [], "a hand pick leaves the budgets");
    await panel.locator(".aap-link[data-aaplus-tier]").click();
    await page.waitForTimeout(1500);
    assert.deepEqual((await stored()).plans, {}, "Reset clears the picks");
    assert.deepEqual(await panel.locator('[data-aaplus-tier][aria-pressed="true"]').allInnerTexts(), ["Default"]);
    assert.deepEqual(dollars(await card("Cost per Task")), dollars(before), "and the card is back where it was");
    await page.mouse.click(300, 300);
  });

  await check("under API pricing the Plans tab stays, dimmed, with a way back to subscription pricing", async () => {
    await H('[data-aaplus-pricing="api"]').click();
    await page.waitForTimeout(800);
    const panel = await settingsTab(head, "plans");
    assert.ok(await panel.locator(".aap-rows.is-off").isVisible(), "the rows are dimmed");
    const back = panel.locator('.aap-link[data-aaplus-pricing="plan"]');
    assert.equal(await back.innerText(), "Use subscription");
    await back.click();
    await page.waitForTimeout(800);
    assert.deepEqual(await H('[aria-pressed="true"]').allInnerTexts(), ["Subscription", "Highest"]);
    await page.mouse.click(300, 300);
  });

  await check("Models filters lab by lab with logo chips, and the Settings badge counts what is set", async () => {
    const panel = await settingsTab(head, "models");
    const chips = panel.locator("[data-aaplus-chip-lab]");
    assert.ok(await chips.count() >= 5, "a chip per lab on the page");
    assert.ok(await chips.locator("img").count() >= 3, "with the labs' logos");
    const before = await card("Intelligence"), chip = chips.first(), lab = await chip.innerText();
    await chip.click();
    await page.waitForTimeout(2000);
    assert.equal(await panel.locator(`[data-aaplus-chip-lab="${await chip.getAttribute("data-aaplus-chip-lab")}"]`).getAttribute("aria-pressed"), "false");
    assert.notDeepEqual((await card("Intelligence")).map((b) => b.name), before.map((b) => b.name), `turning ${lab} off changes the card`);
    assert.equal(await panel.locator(".aap-count").innerText(), "1", "the badge counts one filter");
    await panel.locator('[data-aaplus-tab="plans"]').click();
    assert.equal(await panel.locator(".aap-count").innerText(), "1", "plan picks are not counted as filters");
    await panel.locator("[data-aaplus-reset]").click();
    await page.waitForTimeout(2000);
    assert.equal(await panel.locator(".aap-count").count(), 0, "Reset filters clears it");
    assert.deepEqual((await card("Intelligence")).map((b) => b.name), before.map((b) => b.name), "and the card is back");
    await page.mouse.click(300, 300);
  });

  await check("with something typed in AA's model picker, Select all selects what the search shows; with nothing typed it selects every model", async () => {
    const trig = page.locator("[data-aaplus-scope] button", { hasText: /^\d+ of \d+ models$/ }).first();
    await trig.scrollIntoViewIfNeeded();
    await page.evaluate(() => window.scrollBy(0, -260));
    await page.waitForTimeout(500);
    const count = async () => Number((await trig.textContent()).split(" ")[0]);
    const start = await count();
    await trig.click();
    const pop = page.locator('[role="dialog"]:has([cmdk-root])').last();
    await pop.getByRole("button", { name: "Clear" }).click();
    await page.waitForTimeout(600);
    assert.equal(await count(), 0, "cleared");
    await pop.locator("[cmdk-input]").fill("openai");
    await page.waitForTimeout(600);
    const shown = (await pop.locator("[cmdk-item]").evaluateAll((els) => els.map((e) => e.getAttribute("data-value")).filter((v) => !v.startsWith("group:")))).length;
    assert.ok(shown > 3, `the search shows some models (${shown})`);
    await pop.getByRole("button", { name: "Select all" }).click();
    await page.waitForTimeout(1200);
    assert.equal(await count(), shown, "Select all with a search selects exactly what it shows");
    await pop.locator("[cmdk-input]").fill("");
    await page.waitForTimeout(400);
    await pop.getByRole("button", { name: "Select all" }).click();
    await page.waitForTimeout(1200);
    const all = Number((await trig.textContent()).match(/of (\d+)/)[1]);
    assert.equal(await count(), all, "with nothing typed, AA's own Select all selects every model");
    await pop.getByRole("button", { name: "Reset (to default)" }).click();
    await page.waitForTimeout(1200);
    assert.equal(await count(), start, "Reset puts AA's default selection back");
    await page.keyboard.press("Escape");
    await page.waitForTimeout(400);
  });

  await check("the Pareto line is drawn through the repriced points, at either pricing", async () => {
    // AA computes the line from its full model list, not the selection; every vertex must sit on a point the chart draws.
    const frontier = async () => {
      const h = page.locator("[data-aaplus-scope] h3", { hasText: "Intelligence Index vs. Cost per Task" }).first();
      await h.scrollIntoViewIfNeeded();
      await page.waitForTimeout(2500);
      // Read from what the chart draws: the dotted Pareto path and the points (AA's React internals change between builds).
      return page.evaluate(() => {
        const h3 = [...document.querySelectorAll("[data-aaplus-scope] h3")].find((e) => e.textContent.trim().startsWith("Intelligence Index vs. Cost per Task") && !/Release/.test(e.textContent));
        let box = h3.parentElement;
        while (!box.querySelector(".recharts-surface")) box = box.parentElement;
        const svg = box.querySelector(".recharts-surface");
        const path = [...svg.querySelectorAll("path[stroke-dasharray]")].find((p) => /^0\.1[ ,]+6$/.test(p.getAttribute("stroke-dasharray")) && p.closest("g[clip-path]"));
        const line = path ? [...(path.getAttribute("d") ?? "").matchAll(/[ML]\s*(-?[\d.]+(?:e[+-]?\d+)?)[ ,]\s*(-?[\d.]+(?:e[+-]?\d+)?)/gi)].map((m) => [Number(m[1]), Number(m[2])]) : null;
        const items = [...svg.querySelectorAll("circle[data-chart-item-id]")].map((c) => [Number(c.getAttribute("cx")), Number(c.getAttribute("cy"))]);
        // AA no longer widens the axis to the whole frontier: vertices outside the plot area have no point drawn, with or without AA Plus.
        const clip = svg.querySelector("clipPath rect"), [cx, cy, cw, ch] = ["x", "y", "width", "height"].map((k) => Number(clip?.getAttribute(k)));
        const inside = ([x, y]) => !clip || (x >= cx - 0.5 && x <= cx + cw + 0.5 && y >= cy - 0.5 && y <= cy + ch + 0.5);
        const ticks = [...svg.querySelectorAll("text")].map((t) => t.textContent.trim()).filter((t) => /^\$[\d.,]+$/.test(t));
        return { line: line?.filter(inside), items, ticks };
      });
    };
    const onPoints = ({ line, items }) => line.filter(([x, y]) => !items.some(([ix, iy]) => Math.abs(ix - x) < 0.5 && Math.abs(iy - y) < 0.5));
    await SB('[data-aaplus-pricing="plan"]').click();
    const plan = await frontier();
    assert.ok(plan.line?.length >= 2 && plan.items?.length >= 10, "the chart's line and points were read");
    assert.deepEqual(onPoints(plan), [], "vertices of the line that are not on a drawn point, at plan prices");
    await SB('[data-aaplus-pricing="api"]').click();
    const api = await frontier();
    assert.deepEqual(onPoints(api), [], "vertices of the line that are not on a drawn point, at API prices");
    assert.ok(plan.ticks.length >= 3, "the cost axis was read");
    assert.notDeepEqual(api.ticks, plan.ticks, "the cost axis moved with the prices");
    await SB('[data-aaplus-pricing="plan"]').click();
    await page.waitForTimeout(1500);
    await shot("scatter-plan");
  });

  await check("every model on the Pareto line has its name, and isolation is chart-local, reversible, and follows repricing", async () => {
    const heading = page.locator("[data-aaplus-scope] h3", { hasText: "Intelligence Index vs. Cost per Task" }).first();
    await heading.scrollIntoViewIfNeeded();
    await page.waitForTimeout(1500);
    const box = heading.locator("xpath=following::span[normalize-space()='Pareto line'][1]/ancestor::div[.//*[contains(@class,'recharts-surface')]][1]");
    const toggle = box.getByRole("switch", { name: "Isolate Pareto Line" });
    const countBefore = await models();
    assert.equal(await toggle.isChecked(), false, "starts off");
    // Points on the line that AA leaves faded and unnamed are drawn in full and named.
    const line = await box.evaluate((b) => {
      const svg = b.querySelector(".recharts-surface"), path = [...svg.querySelectorAll("path[stroke-dasharray]")].find((p) => p.getAttribute("stroke-dasharray") === "0.1 6" && p.closest("g[clip-path]")), clip = Number(svg.querySelector("clipPath rect")?.getAttribute("x"));
      const at = [...path.getAttribute("d").matchAll(/[ML]\s*(-?[\d.]+)[ ,]\s*(-?[\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])]);
      const faded = [...svg.querySelectorAll("circle[data-chart-item-id]")].filter((c) => { const x = Number(c.getAttribute("cx")), y = Number(c.getAttribute("cy")); return Number(c.getAttribute("opacity")) < 1 && x >= clip && at.some(([a, b]) => Math.abs(a - x) < 0.01 && Math.abs(b - y) < 0.01); });
      return { faded: faded.length, lit: faded.filter((c) => c.style.opacity === "1").length, names: [...svg.querySelectorAll(".aap-pareto-names text")].map((t) => t.textContent) };
    });
    assert.ok(line.faded > 0 && line.lit === line.faded && line.names.length >= line.faded && line.names.every((n) => n.length > 2), `every faded point on the line is named: ${JSON.stringify(line)}`);
    await toggle.check();
    await page.waitForTimeout(500);
    const details = await toggle.evaluate(e => {
      let box = e; while (box && !box.querySelector(".recharts-surface")) box = box.parentElement;
      const svg = box?.querySelector(".recharts-surface"), circles = [...(svg?.querySelectorAll("circle[data-chart-item-id]") ?? [])];
      const paths = [...(svg?.querySelectorAll("path[stroke-dasharray]") ?? [])].filter(p => p.getAttribute("stroke-dasharray") === "0.1 6" && p.closest("g[clip-path]"));
      const vertices = [...(paths[0]?.getAttribute("d") ?? "").matchAll(/([ML])\s*(-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)\s*[, ]\s*(-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)/gi)].map(m => [Number(m[2]), Number(m[3])]);
      return { active: box?.hasAttribute("data-aap-pareto-active"), circles: circles.length, paths: paths.length, vertices: vertices.length, matches: circles.filter(c => vertices.some(([x,y]) => Math.abs(x - Number(c.getAttribute("cx"))) < 1e-6 && Math.abs(y - Number(c.getAttribute("cy"))) < 1e-6)).length, unmatchedLabels: [...(svg?.querySelectorAll('g[aria-hidden="true"][pointer-events="none"] > g') ?? [])].filter(g => { const key = Object.entries(g).find(([k]) => k.startsWith("__reactFiber$"))?.[1]?.key; return !circles.some(c => c.dataset.chartItemId === key); }).length };
    });
    assert.equal(await box.getAttribute("data-aap-pareto-active"), "", `isolation active: ${JSON.stringify(details)}`);
    assert.ok(await box.locator(".recharts-scatter-symbol[data-aap-pareto-hidden]").count() > 0, "non-frontier points hidden");
    assert.ok(await box.locator('g[aria-hidden="true"][pointer-events="none"] > g[data-aap-pareto-hidden]').count() > 0, "their labels hidden");
    assert.equal(await models(), countBefore, "selection unchanged");
    const others = page.getByRole("switch", { name: "Isolate Pareto Line" });
    assert.ok(await others.count() > 1, "more than one chart has a control");
    assert.equal(await others.nth(1).isChecked(), false, "another chart remains off");
    await SB('[data-aaplus-pricing="api"]').click();
    await page.waitForTimeout(1800);
    assert.equal(await box.getAttribute("data-aap-pareto-active"), "", "still active after repricing");
    assert.ok(await box.locator(".recharts-scatter-symbol[data-aap-pareto-hidden]").count() > 0, "mask updated");
    await toggle.uncheck();
    assert.equal(await box.locator("[data-aap-pareto-hidden]").count(), 0, "all marks restored");
    assert.equal(await models(), countBefore, "selection still unchanged");
    await SB('[data-aaplus-pricing="plan"]').click();
  });

  await check("the strengths radar sits in the Benchmarks section and says what each evaluation measures", async () => {
    const radar = page.locator("[data-aaplus-radar]");
    // Below the sticky row, which would otherwise sit over the card's own controls.
    await radar.evaluate((el) => window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 260));
    await page.waitForTimeout(1200);
    assert.ok(await radar.evaluate((el) => { const h2 = [...document.querySelectorAll("h2")].find((h) => h.textContent.trim() === "Benchmarks"), section = h2.closest("section"); return section.contains(el) && !!(h2.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING); }), "inside the Benchmarks section, after its heading");
    const shapes = () => radar.locator("svg > g:nth-of-type(2) > g").count(), legend = () => radar.locator(".aap-legend li[data-key]").allInnerTexts();
    assert.equal(await shapes(), 4, "four models by default");
    const spokes = await radar.locator('svg g[style*="help"]').count();
    assert.ok(spokes >= 5, `one spoke per evaluation in the index (${spokes})`);
    await radar.locator('svg g[style*="help"]').nth(1).hover();
    const tip = await radar.locator(".aap-tip").innerText();
    assert.match(tip, /% of the index/);
    assert.ok(tip.split("\n").some((line) => line.length > 40), `the card describes the evaluation: ${tip.slice(0, 120)}`);
    assert.ok((await legend()).every((name) => tip.includes(name.split("\n")[0].trim().replace(/\s*\d+$/, ""))), "and gives each charted model's score");
    await page.mouse.move(5, 500);
    // Under load the redraw can lag a fixed wait: poll until it settles.
    const until = async (f, ok, ms = 8000) => { const end = Date.now() + ms; let v; while (Date.now() < end) { v = await f(); if (ok(v)) return v; await page.waitForTimeout(250); } return v; };
    // A Models picker, as on Priors: the models selected on AA's page, top 4 drawn until some are picked.
    const pick = radar.locator(".aap-pick"), summary = pick.locator("summary");
    assert.match(await summary.innerText(), /^Models · 4 of \d+$/);
    await summary.click();
    const boxes = pick.locator("[data-aaplus-radar-pick]");
    const total = await boxes.count();
    assert.ok(total > 4, `the picker lists the selected models (${total})`);
    // By model id: the list redraws on every tick, and a locator by checked state would move to the next box if Playwright retried.
    const byId = async (loc) => pick.locator(`[data-aaplus-radar-pick="${await loc.getAttribute("data-aaplus-radar-pick")}"]`);
    const firstOn = await byId(pick.locator("[data-aaplus-radar-pick]:checked").first()), firstName = (await firstOn.locator("xpath=..").innerText()).split("\n")[0].trim();
    await firstOn.uncheck();
    assert.equal(await until(shapes, (n) => n === 3), 3, "unticking a model takes it off");
    assert.ok(!(await legend()).some((l) => l.startsWith(firstName)), "and out of the legend");
    const off = await byId(pick.locator("[data-aaplus-radar-pick]:not(:checked)").nth(3));
    const offName = (await off.locator("xpath=..").innerText()).split("\n")[0].trim();
    await off.check();
    assert.equal(await until(shapes, (n) => n === 4), 4, "ticking another adds it");
    assert.ok((await legend()).some((l) => l.startsWith(offName)), `${offName} is drawn`);
    await pick.locator("[data-aaplus-radar-search]").fill(offName.slice(0, 6));
    assert.ok(await pick.locator("label[data-name]:visible").count() < total, "the search narrows the list without redrawing");
    await pick.locator("[data-aaplus-radar-search]").fill("");
    await pick.locator("[data-aaplus-radar-none]").click();
    await until(() => radar.locator(".aap-empty").isVisible(), Boolean);
    assert.ok(await radar.locator(".aap-empty").isVisible(), "None leaves an empty radar that says how to pick");
    await radar.locator("[data-aaplus-radar-reset]").click();
    assert.equal(await until(shapes, (n) => n === 4), 4, "Top 4 goes back to following the top models");
    await page.mouse.click(5, 500);
    const before = await legend();
    await SB('[data-aaplus-effort="high"]').click();
    await page.waitForTimeout(3000);
    assert.notDeepEqual(await legend(), before, "the radar follows the effort picked for AA's charts");
    await SB('[data-aaplus-effort="highest"]').click();
    await page.waitForTimeout(2500);
    // It follows AA's own selection: picks first, then a model deselected on the page leaves the radar and comes back with it.
    await summary.click();
    await (await byId(pick.locator("[data-aaplus-radar-pick]:checked").first())).uncheck();
    await page.waitForTimeout(700);
    await page.mouse.click(5, 500);
    const drawn = (await legend())[0].split("\n")[0].trim();
    const trig = page.locator("[data-aaplus-scope] button", { hasText: /^\d+ of \d+ models$/ }).first();
    const toggleOnAA = async (name) => {
      await trig.scrollIntoViewIfNeeded(); await page.evaluate(() => window.scrollBy(0, -260)); await trig.click();
      const pop = page.locator('[role="dialog"]:has([cmdk-root])').last();
      await pop.locator("[cmdk-input]").fill(name);
      await page.waitForTimeout(500);
      // AA names configurations its own way ("Claude Fable 5.2 (max)"): the search narrows to the model, take its first row.
      const items = pop.locator('[cmdk-item]:not([data-value^="group:"])');
      await items.first().click();
      await page.keyboard.press("Escape");
      await page.waitForTimeout(1500);
      await radar.evaluate((el) => window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 260));
      await page.waitForTimeout(800);
    };
    await toggleOnAA(drawn);
    await until(legend, (l) => !l.some((x) => x.startsWith(drawn)));
    assert.ok(!(await legend()).some((l) => l.startsWith(drawn)), `deselecting ${drawn} on AA's page takes it off the radar`);
    await toggleOnAA(drawn);
    await until(legend, (l) => l.some((x) => x.startsWith(drawn)));
    assert.ok((await legend()).some((l) => l.startsWith(drawn)), `selecting ${drawn} again brings it back`);
    await radar.locator(".aap-pick summary").click();
    await radar.locator("[data-aaplus-radar-reset]").click();
    await page.mouse.click(5, 500);
    await page.waitForTimeout(1200);
    if (shots) await radar.screenshot({ path: path.join(shots, "radar.png") });
  });

  await check("dark mode inverts the page but not its photos, and is on before the first paint next time", async () => {
    await page.evaluate(() => window.scrollTo(0, 0));
    const look = () => page.evaluate(() => ({ theme: document.documentElement.getAttribute("data-aaplus-theme"), page: getComputedStyle(document.documentElement).filter, photo: (() => { const img = [...document.querySelectorAll("img")].find((i) => !/logos|\.svg/.test(i.getAttribute("src") ?? "")); return img ? getComputedStyle(img).filter : null; })(), logo: (() => { const img = document.querySelector('img[src*="logos"]'); return img ? getComputedStyle(img).filter : "none"; })() }));
    assert.equal((await look()).theme, null, "light to begin with (the test browser's system setting is light)");
    await H("[data-aaplus-theme]").click();
    await page.waitForTimeout(600);
    const dark = await look();
    assert.equal(dark.theme, "dark");
    assert.match(dark.page, /invert/);
    // The page is marked dark with the same attribute the moon button carries; a click on the page must not be taken for the button's.
    assert.equal(await page.evaluate(() => { const e = new MouseEvent("click", { bubbles: true, cancelable: true }); document.body.dispatchEvent(e); return e.defaultPrevented; }), false, "a click on the page is left to the page");
    if (dark.photo !== null) assert.match(dark.photo, /invert\(1\)/, "a photo is turned back");
    assert.equal(dark.logo, "none", "a logo is left inverted with the page");
    await shot("dark");
    await page.goto("https://artificialanalysis.ai/", { waitUntil: "commit", timeout: 60000 });
    assert.equal(await page.evaluate(() => document.documentElement.getAttribute("data-aaplus-theme")), "dark", "set as soon as the next page starts");
    await head.waitFor({ timeout: 45000 });
    await page.waitForTimeout(2000);
    await H("[data-aaplus-theme]").click();
    await page.waitForTimeout(400);
    assert.equal((await look()).theme, null, "and off again");
    loads = 1;
  });

  await check("the sticky row leaves with the language-model charts", async () => {
    const media = page.locator("[data-aaplus-scope] h2", { hasText: "More from Artificial Analysis" });
    if (!(await media.count())) return;
    await page.locator("h2", { hasText: "Benchmarks" }).first().scrollIntoViewIfNeeded();
    await page.waitForTimeout(500);
    assert.ok(await scopeBar.isVisible(), "there among the charts");
    await media.evaluate((el) => window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY + 300, behavior: "instant" }));
    await page.waitForFunction(() => [...document.querySelectorAll("[data-aaplus-scope] h2")].some((h) => h.textContent.trim().startsWith("More from Artificial Analysis") && h.getBoundingClientRect().top < 0), null, { timeout: 5000 });
    await scopeBar.waitFor({ state: "hidden", timeout: 5000 });
    assert.equal(await scopeBar.isVisible(), false, "gone below them");
    await page.evaluate(() => window.scrollTo(0, 0));
  });

  await check("plan prices and evaluation scores were fetched from Priors", async () => {
    assert.deepEqual([...fetched].sort(), ["/api/aa-strengths", "/api/plan-prices"]);
    const stored = await worker.evaluate(() => chrome.storage.local.get(["cache", "strengths"]));
    const age = (iso) => (Date.now() - Date.parse(iso)) / 3600000;
    assert.ok(age(stored.cache.data.generatedAt) < 6, `plan prices come from a snapshot built ${age(stored.cache.data.generatedAt).toFixed(1)}h ago`);
    assert.ok(age(stored.strengths.data.generatedAt) < 6, "so do the evaluation scores");
  });

  await check("the toolbar popup edits the same settings, and the open page follows", async () => {
    const pop = await ctx.newPage();
    await pop.setViewportSize({ width: 340, height: 520 });
    await pop.goto(`chrome-extension://${id}/popup.html`);
    await pop.locator('button[data-pricing][aria-pressed="true"]').waitFor();
    assert.deepEqual(await pop.locator('#pricing [aria-pressed="true"]').allInnerTexts(), ["Subscription"]);
    assert.deepEqual(await pop.locator("#tiers button").allInnerTexts(), ["Default", "$20", "$100", "$200"], "the same plan budgets");
    await pop.locator("#plans-title").click();
    assert.ok(await pop.locator("#labs .lab-row").count() >= 5, "and the same lab rows");
    assert.match(await pop.locator("#labs .lab-row").first().innerText(), /\d+(\.\d)?x$/, "each with its value per dollar");
    if (shots) await pop.screenshot({ path: path.join(shots, "popup.png") });
    await pop.locator('button[data-pricing="api"]').click();
    await pop.locator('button[data-effort="high"]').click();
    await pop.close();
    await page.bringToFront();
    await page.waitForTimeout(1500);
    assert.deepEqual(await H('[aria-pressed="true"]').allInnerTexts(), ["API", "High"]);
    assert.ok((await card("Intelligence")).some((b) => /\(high\)/.test(b.name)));
    assert.equal(loads, 1, "still no reload");
  });

  await check("the GitHub star ask shows once, on a second visit after an AA Plus click, and never again", async () => {
    assert.equal(await page.locator(".aap-toast").count(), 0, "no ask during the first visit");
    const star = () => worker.evaluate(() => chrome.storage.local.get("star").then((g) => g.star));
    assert.ok((await star())?.clicked, "the clicks so far are counted");
    // A second visit: AA opened again after more than half an hour away.
    await worker.evaluate(() => chrome.storage.local.get("star").then(({ star }) => chrome.storage.local.set({ star: { ...star, visits: 1, last: Date.now() - 31 * 60 * 1000, clicked: false } })));
    await page.goto("https://artificialanalysis.ai/", { waitUntil: "domcontentloaded" });
    await head.waitFor({ timeout: 45000 });
    await page.waitForTimeout(3500);
    assert.equal((await star()).visits, 2, "the visit is counted");
    assert.equal(await page.locator(".aap-toast").count(), 0, "no ask before an AA Plus control is used");
    await head.scrollIntoViewIfNeeded();
    await H('[data-aaplus-pricing="api"]').click();
    const toast = page.locator(".aap-toast");
    await toast.waitFor({ timeout: 5000 });
    assert.equal(await toast.locator("a").getAttribute("href"), "https://github.com/adamholter/aa-plus");
    await shot("star-ask");
    await toast.locator("button").click();
    await page.waitForTimeout(500);
    assert.equal(await toast.count(), 0, "closed");
    assert.equal((await star()).shown, true);
    await worker.evaluate(() => chrome.storage.local.get("star").then(({ star }) => chrome.storage.local.set({ star: { ...star, last: Date.now() - 2 * 60 * 60 * 1000 } })));
    await page.reload({ waitUntil: "domcontentloaded" });
    await head.waitFor({ timeout: 45000 });
    await H('[data-aaplus-pricing="plan"]').click();
    await page.waitForTimeout(2500);
    assert.equal(await page.locator(".aap-toast").count(), 0, "never shown again");
  });

  await check("an evaluation's page gets the same pricing switch, and its cost charts follow it", async () => {
    // These pages keep their models in a store with other names (selectedModels / allModels) but the same shape.
    await page.goto("https://artificialanalysis.ai/evaluations/terminalbench-4-0", { waitUntil: "domcontentloaded", timeout: 60000 });
    await scopeBar.waitFor({ timeout: 45000 });
    await page.waitForTimeout(2500);
    await SB('[data-aaplus-pricing="plan"]').click();
    await page.waitForTimeout(1500);
    const planCharts = await switched();
    await SB('[data-aaplus-pricing="api"]').click();
    await page.waitForTimeout(2500);
    const apiCharts = await switched();
    for (const [title, figures] of Object.entries(planCharts)) console.log(`     ${title}: plan [${figures.slice(0, 50)}] api [${(apiCharts[title] ?? "").slice(0, 50)}]`);
    assert.ok(Object.keys(planCharts).length >= 2, "cost charts on the evaluation's page carry the switch");
    assert.deepEqual(Object.entries(planCharts).filter(([title, figures]) => !figures || figures === apiCharts[title]).map(([title]) => title), [], "charts carrying the switch whose figures did not change");
    await SB('[data-aaplus-pricing="plan"]').click();
    await page.waitForTimeout(1000);
    await shot("evaluation-plan");
  });

  await check("the models page works the same way, and nothing threw", async () => {
    await page.goto("https://artificialanalysis.ai/models", { waitUntil: "domcontentloaded", timeout: 60000 });
    await head.waitFor({ timeout: 45000 });
    await page.waitForTimeout(3000);
    const high = await card("Intelligence");
    assert.ok(high.length >= 5 && high.some((b) => /\(high\)/.test(b.name)), `the settings carried over: ${high.map((b) => b.name).join(", ")}`);
    await H('[data-aaplus-effort="highest"]').click();
    await H('[data-aaplus-pricing="plan"]').click();
    await page.waitForTimeout(1500);
    assert.ok(Math.max(...dollars(await card("Cost per Task"))) < 10, "plan costs on the models page");
    const planCharts = await switched();
    await H('[data-aaplus-pricing="api"]').click();
    await page.waitForTimeout(2500);
    const apiCharts = await switched();
    for (const [title, figures] of Object.entries(planCharts)) console.log(`     ${title}: plan [${figures.slice(0, 50)}] api [${(apiCharts[title] ?? "").slice(0, 50)}]`);
    assert.ok(Object.keys(planCharts).length >= 1, "cost charts on /models carry the switch");
    assert.deepEqual(Object.entries(planCharts).filter(([title, figures]) => !figures || figures === apiCharts[title]).map(([title]) => title), [], "charts on /models carrying the switch whose figures did not change");
    await H('[data-aaplus-pricing="plan"]').click();
    await page.evaluate(() => window.scrollTo(0, 600));
    await shot("models-plan");
    assert.deepEqual(errors.filter((e) => /aaplus|AA Plus|chrome-extension/i.test(e)), []);
  });
  if (errors.length) console.log(`page errors seen (the site's own included): ${errors.slice(0, 5).join(" | ")}`);
} finally {
  await ctx.close();
  rmSync(profile, { recursive: true, force: true });
}
if (failures.length) { console.error(`\n${failures.length} failed`); process.exit(1); }
console.log("\nall checks passed");
