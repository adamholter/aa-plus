# AA Plus

A Chrome and Firefox extension that puts [Priors](https://mypriors.com) controls on artificialanalysis.ai, inline and in AA's own look. [Install it from the Chrome Web Store](https://chromewebstore.google.com/detail/aa-plus/fhbfiaogiefochmlpcchdepheecbanip).

Unofficial. Not made by or affiliated with Artificial Analysis; their name, look and logo belong to them.

## What it does

- **A control row where AA's "Effort: Max | API Default" switch was**, and again beside the main charts, in the empty space under AA's section list on the left (it scrolls with that list; on a window too narrow or short for the column, it is a sticky row above the charts instead): Pricing (Subscription | API), Effort (Highest, API default, or any set of None to Max), and one Settings panel with Priors' tabs: Plans, Models, Data, Display. The row above the cards is one line beside AA's tabs when it fits (the word Settings goes first, then its labels); on a narrower window it takes a row of its own above the cards. It never wraps upward, where AA's sticky tab row would cover it.
- **Subscription pricing on AA's own cost charts.** Each model a first-party plan sells is priced at that plan's share of API price, the figures Priors uses. Models with no plan stay at API price. Every cost chart that really follows the setting gets an API | Subscription switch beside its title.
- **Effort selection.** Highest is each model's top effort (AA's "Max"). API default is the effort AA marks, where it marks one. Picking efforts shows the charted models at those efforts; the headline cards keep one bar per model (its best at the picked efforts), AA's interactive charts show every picked configuration.
- **Every model on a Pareto line has its name.** AA leaves the ones outside your selection faded and unnamed until you hover them. AA Plus names them in AA's style and draws them in full color; on the by-release charts, where AA already names the model, it adds just the effort.
- **Isolate Pareto Line** beside each Pareto legend shows only that chart’s frontier points and labels, including points outside the selection. Each chart starts off, keeps its own setting while mounted, and follows chart updates without changing model selection. If AA’s chart geometry cannot be identified reliably, the chart remains unfiltered.
- **Nothing reloads.** AA's own charts redraw with AA's animation; the three headline cards are redrawn by AA Plus and tween between states.
- **An added chart**, "Plan Price vs. API Price", under the headline cards.
- **A strengths radar**, "Strengths by Evaluation", in AA's Benchmarks section: the models selected on the page, across the evaluations inside the Intelligence Index. As on Priors, it draws the top 4 until you pick models under **Models** (search, Top 4, None); picks stick. It follows AA's own selection: a model you select on the page joins the radar, one you deselect leaves it. Hovering an evaluation says what it measures and gives each model's score. It follows the effort pick too.
- **Plans, as on Priors.** Settings opens on Plans. A plan budget per lab (Default, $20, $100, $200) puts every lab on its highest regular first-party plan within the budget, as Priors picks it. Below it, one row per lab: its logo, the plan it is on and that plan's API value per dollar, as a line on one log scale and a multiple ("45x"). Opening a row lists every plan that sells the lab's models, biggest value first, with its fee and the lab's default plans marked; click one to pick it, click it again (or Back to the default) to undo. A plan whose allowance is spent in one coding tool says so (Google AI plans: Antigravity) and what it gives elsewhere, from Priors. A plan rate with two readings (Fable: Shared limit or Fable only) is switched at the end of that lab's list. Labs on the page come first. Under API pricing the rows stay, dimmed, with a button back to subscription pricing. After a pick, the panel names the models that plan does not reach, and it lists the charted models with no plan data, which stay at API price. Free tiers can count as $0 here.
- **Models, Data and Display tabs.** Models filters by release date, open or closed weights, models with plan prices, and lab, with each lab as a logo chip. Data picks where cost and time come from (Artificial Analysis or Priors' other sources: T3 Code real use, Terminal-Bench, DeepSWE, FrontierSWE). Display turns the added chart and the radar on or off and sets the theme. The Settings button's badge counts the filters and data choices that differ from the defaults; Reset filters clears them.
- **Report a bug or request a feature** from the flag button, the Settings panel or the popup. Reports go to the Priors inbox, and the form shows the technical details before they are sent.
- **Dark mode**, which AA does not have: the moon button in the control row, or Auto / Light / Dark under Display and in the popup (Auto follows the system). The page is inverted with its hues turned back, so chart colours stay recognisable; photos and videos are turned back to normal.
- **Select all follows the search** in AA's model picker: with something typed ("openai"), Select all adds just the models the search lists, so Clear then Select all gives one lab's models. With the search empty it selects everything, as AA's does.
- **One GitHub star ask**, shown once ever: on a second visit to AA (after half an hour or more away) by someone who has clicked an AA Plus control.
- **Toolbar popup** with the same settings, plan budgets and lab rows included. The page and the popup stay in step.

## Install

In Chrome, add it from the [Chrome Web Store](https://chromewebstore.google.com/detail/aa-plus/fhbfiaogiefochmlpcchdepheecbanip); it updates itself.

To run the newest build before the store has it:

1. Download [aa-plus.zip](https://github.com/adamholter/aa-plus/releases/latest/download/aa-plus.zip) from the [latest release](https://github.com/adamholter/aa-plus/releases/latest) and unzip it, or clone this repo. Every push to main updates the release.
2. Open `chrome://extensions`, turn on Developer mode.
3. "Load unpacked", pick the unzipped folder (or this repo's folder). After updating, press the reload arrow on the extension card.
4. Open https://artificialanalysis.ai.

Firefox (140 or later) runs the same files: open `about:debugging#/runtime/this-firefox`, "Load Temporary Add-on…", and pick the downloaded zip or this repo's `manifest.json`. Firefox removes a temporary add-on when it closes. In the manifest, `background.scripts` and `browser_specific_settings` are for Firefox; Chrome ignores them, and Firefox ignores `background.service_worker`.

## How it works

| File | Job |
| --- | --- |
| `page.js` | Runs in the page's own JavaScript world. Nothing is rewritten while the page loads. It finds the React context AA's charts read from (selected rows, full list, setter; named differently on evaluation pages, same shape) and hands it new rows: repriced copies for Subscription pricing, other configurations of the same models for an effort choice. The "by release" chart has its own store with no setter for rows, so those rows are repriced in place and the store is nudged. The scatter's Pareto line and off-selection points come from AA's full model list, which is repriced the same way (in place, then the store's filters are handed back to it) so the line passes through the repriced points. It reports rows and state to `content.js`. |
| `pareto.js` | Names the unnamed points on each chart's Pareto line and adds chart-local Pareto isolation, both from AA’s rendered line and points; it leaves the model selection untouched. |
| `content.js` | The inline UI: control rows, switches on cost charts, the headline cards (redrawn from `page.js`'s rows so they follow the controls), the added chart. Settings live in `chrome.storage.local`. |
| `chart.js` | Animated SVG bar charts in AA's look. Bars keep their identity, so a change slides, resizes and counts instead of redrawing. |
| `shared.js` | Effort parsing and choice, plan share lookup, settings. `shared.page.js` is a byte-for-byte copy for the page world (the browser injects one file into one world only): run `cp shared.js shared.page.js` after editing; the test fails if they differ. |
| `popup.html`, `popup.js` | The toolbar popup. |
| `background.js` | Fetches `https://mypriors.com/api/plan-prices` and `/api/aa-strengths` (cached 30 minutes). |
| `icons/logo.svg` | AA's mark with a plus. `node test/icons.mjs` renders the PNGs. |

## Where the data comes from

Nothing about models, plans or benchmarks is written into the extension (the test greps the source for names).

- **Plan prices**: `GET https://mypriors.com/api/plan-prices`, answered from Priors' live snapshot (its scrape job rebuilds it every 15 minutes; the answer carries `generatedAt`). Each lab's plan at the $20, $100 and $200 budgets comes with it (`labs[].tiers`), so the budgets match Priors' own.
- **The index's evaluations, their descriptions and every model's score on them**: `GET https://mypriors.com/api/aa-strengths`, same snapshot. The evaluation list follows AA's index version.
- **Other sources' cost and time** (Settings, Data): `GET https://mypriors.com/api/aa-task-metrics`.
- **Everything else** (which models are charted, their costs, times, efforts, colours, logos) is read from the AA page being viewed.

## Test

```bash
npm install                       # Playwright, for the test and the demo scripts only; the extension itself has no dependencies
npx playwright install chromium
node test/run.mjs                 # against the live AA site and mypriors.com
node test/run.mjs --shots /tmp/aaplus-shots
```

Loads the extension in a headless Chromium with a throwaway profile. It checks that the controls replace AA's switch, that a pricing change updates the cards in place (a frame in between shows a value in between, and the page never reloads), that an effort pick changes configurations, that every control in the row above the cards can be clicked at either pricing and at 1440, 1280 and 1024 px wide, that every chart carrying the switch really shows different figures at API and plan prices (home, `/models` and an evaluation's page), that the Pareto line passes through the repriced points, that a plan pick and each plan budget reprice the cards and Reset undoes them, that the lab chips filter, that the radar, dark mode and the popup work, and that both Priors endpoints were fetched from a snapshot under six hours old. No window opens.

The demo film is made the same way, in three steps (`demo/CREDITS.md` has the music and its licence):

```bash
node demo/shots.mjs <work>                      # the footage: one shot per subject, with the time of every click (the browser really at 3x pixel density, the page filmed in 4x slow motion so there are about 60 lossless pictures per film second)
# the music cut: cinetic's track.py analyze + edit, written to <work>/audio/music/<track>.edit.json
node demo/film.mjs <work> <work>/film.mp4       # cuts on the track's beats, logo open and close; writes film.silent.mp4 (2560x1440) and cues.json
<python> demo/sound.py <work> <track> <work>/soundtrack.wav   # the track as edited, clicks on the cues, master
```

`node demo/record.mjs <work dir> [out.mp4]` records the older single-take walkthrough.

## Known limits

- It depends on AA's internals (the names in its React context, the shape of its rows). The code never throws into the page; when a shape changes, AA's own cards and switch come back untouched and the test fails.
- Only charts are covered. A sentence, table or model detail page on AA that quotes a cost still shows the API price.
- "API default" is known only for the models AA marks (the headline set); others stay at their highest effort.
- By default a free tier is not treated as a price: a model free today uses its paid plan, or stays at API price. The Plans tab can count free tiers as $0.
- With another cost source, a bar keeps AA's split between token kinds, scaled to that source's total. Those sources measure a turn, trial or task run, not an Intelligence Index task; the chart title says which.
- Dark mode is an inversion, not a redesign: AA's dark promo cards turn light, and colours shift a little.
- Under AA's fixed header nothing is clickable, the control row included, until you scroll it clear.

## Privacy

AA Plus has no analytics and collects nothing by itself. Its settings stay in your browser (`chrome.storage.local`). It fetches public data from `https://mypriors.com/api/plan-prices`, `/api/aa-strengths` and `/api/aa-task-metrics`.

If you send a bug report or feature request, what you write goes to Priors, with any contact and screenshots you add. Unless you untick it, the report also includes the technical details the form shows you: the extension version, browser, the Artificial Analysis page path, your AA Plus settings and how many charted models have plan prices.

## Chrome Web Store

`node store/package.mjs` builds the upload zip; `node store/assets.mjs` makes the listing images; `store/listing.md` holds the listing text and privacy answers.

## Licence

MIT, see [LICENSE](LICENSE). The licence covers this code only, not Artificial Analysis's name, look or logo.
