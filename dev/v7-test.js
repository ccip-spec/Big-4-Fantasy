// v7: tabs by phase (Draft board/Queue/Activity while drafting; Settings only for the commissioner), account page,
// commissioner picks his own team, queue drag + auto-draft, test-year replay (standings, this week, sport sections,
// points by week on cards), league points scale, phone layout without sideways scroll.
process.env.SUPABASE_URL = "http://localhost:8790"; process.env.SUPABASE_SERVICE_KEY = "service";
const { chromium, devices } = require("playwright"), { execSync } = require("child_process");
const { E, rpc } = require("../scripts/lib.js");
const BASE = "http://localhost:8790/index.html"; let pass = 0, fail = 0;
const ck = (n, ok, info) => { ok ? pass++ : fail++; console.log(`${ok ? "✓" : "✗"} ${n}${!ok && info !== undefined ? "  [" + String(info).slice(0, 300) + "]" : ""}`); };
const sql = q => execSync(`psql -h /tmp -p 5433 -U postgres -qAt -c "set search_path = quad; ${q.replace(/"/g, '\\"')}"`).toString().trim();
const anon = async (fn, args) => { const r = await fetch(`http://localhost:8790/rest/v1/rpc/${fn}`, { method: "POST", headers: { "content-type": "application/json", apikey: "anon" }, body: JSON.stringify(args) }); const j = await r.json(); if (!r.ok) throw new Error(j.message); return j; };
const SHOTS = process.env.SHOTS || "";
(async () => {
  const b = await chromium.launch(), errs = [];
  const page = async (opts = { viewport: { width: 1280, height: 900 } }) => { const c = await b.newContext(opts); const p = await c.newPage(); p.on("pageerror", e => errs.push(e.message)); p.on("dialog", d => d.accept()); return p; };
  // league points: hockey keeps its values, football scaled up
  const fmtSt = { calendar: "A", fmt: Object.assign({}, E.FMT_DEFAULT) };
  ck("NHL multiplier is 1, NFL > 2, NBA < 1", Math.abs(E.multFor("NHL", fmtSt) - 1) < 1e-9 && E.multFor("NFL", fmtSt) > 2 && E.multFor("NBA", fmtSt) < 1, ["NFL", "NBA", "MLB"].map(s => E.multFor(s, fmtSt).toFixed(3)));
  // ---- create as commissioner who also plays team 2 ----
  const p = await page();
  await p.goto(BASE + "#/create"); await p.waitForSelector("#c-go");
  await p.fill("#c-name", "V7 League"); await p.fill("#c-teams", "3"); await p.check("#c-waivers"); await p.check("#c-trades"); await p.waitForTimeout(150);
  await p.selectOption("#c-mine", "1");
  const start = new Date(Date.now() - 60e3), loc = new Date(start - start.getTimezoneOffset() * 60e3).toISOString().slice(0, 16);
  await p.fill("#c-start", loc); await p.click("#c-go"); await p.waitForSelector("nav.tabs");
  const lid = sql(`select id from leagues where name='V7 League' order by draft_start desc limit 1`);
  await p.goto(BASE + `#/league/${lid}/draft`); await p.reload(); await p.waitForSelector("nav.tabs");
  const tabs = await p.$$eval("nav.tabs [data-tab]", bs => bs.map(b => b.dataset.tab));
  ck("commissioner + team 2: Draft board, Queue, Activity, Settings", ["draft", "queue", "activity", "league", "team", "players", "settings"].every(t => tabs.includes(t)), tabs);
  ck("header chip shows his team", /Team 2/.test(await p.textContent(".mechip")));
  // ---- queue: add from a card, reorder by dragging, auto-draft ----
  const ids = await p.$$eval("#tab [data-card]", es => [...new Set(es.map(e => e.dataset.card))].slice(5, 8));
  for (const id of ids){ await p.click(`[data-card="${id}"]`); await p.waitForSelector("#modal [data-q]"); await p.click("#modal [data-q]"); await p.waitForTimeout(500); await p.keyboard.press("Escape"); }
  await p.click(`[data-card="${ids[0]}"]`); await p.waitForSelector("#modal [data-w]"); await p.click("#modal [data-w]"); await p.waitForTimeout(500); await p.keyboard.press("Escape");
  await p.goto(BASE + `#/league/${lid}/queue`); await p.waitForSelector("#qlist .qrow");
  ck("queue tab: queue + watchlist boxes", (await p.$$("#qlist .qrow")).length === 3 && /Watchlist · 1/.test(await p.textContent(".qgrid")));
  const g = await p.$('[data-grip="2"]'), first = await p.$('#qlist .qrow[data-qi="0"]'), gb = await g.boundingBox(), fb = await first.boundingBox();
  await p.mouse.move(gb.x + gb.width / 2, gb.y + gb.height / 2); await p.mouse.down(); await p.mouse.move(gb.x + 5, fb.y + 4, { steps: 6 }); await p.mouse.up(); await p.waitForTimeout(900);
  const q = JSON.parse(sql(`select to_json(queue) from teams where league_id='${lid}' and slot=1`));
  ck("drag the 3rd queued player to the top", q[0] === ids[2] && q.length === 3, JSON.stringify(q));
  await p.check('input[name="q-auto"][value="queue"]'); await p.waitForTimeout(700);
  ck("auto-draft from queue saved", sql(`select auto from teams where league_id='${lid}' and slot=1`) === "queue");
  if (SHOTS) await p.screenshot({ path: SHOTS + "/queue.png" });
  // ---- a plain team member: no Settings tab, account via the header picture ----
  const codes = JSON.parse(sql(`select json_agg(code order by slot) from team_secrets where league_id='${lid}'`));
  const m = await page(); await m.goto(BASE + "#/join/" + codes[0]); await m.waitForSelector("nav.tabs");
  ck("team member: no Settings tab", !(await m.$('nav.tabs [data-tab="settings"]')));
  await m.click(".mechip a[title='Your account']"); await m.waitForSelector("#me-owner");
  ck("header picture opens the account page", /account$/.test(m.url()));
  // ---- finish the draft, then the test-year replay ----
  for (const c of codes) await anon("set_team", { p_code: c, p_name: null, p_auto: "full", p_queue: null, p_watch: null });
  const { run } = require("../scripts/autopick.js"), total = JSON.parse(sql(`select array_length(plan,1) from leagues where id='${lid}'`));
  for (let i = 0; i < 40 && +sql(`select count(*) from picks where league_id='${lid}'`) < total; i++) await run((await rpc("job_leagues")).filter(l => l.id === lid));
  await m.goto(BASE + `#/league/${lid}/league`); await m.reload(); await m.waitForSelector(".lgseg");
  const mt = await m.$$eval("nav.tabs [data-tab]", bs => bs.map(b => b.dataset.tab));
  ck("after the draft: Draft tab (board + picks), no Queue tab", mt.includes("draft") && !mt.includes("queue") && mt.includes("activity"), mt);
  await m.waitForSelector(".testtag", { timeout: 10000 }).catch(() => {});
  const wk = await m.textContent("#tab");
  ck("League opens on This week of the test year", /Week \d+/.test(wk) && /Test year/.test(wk) && (await m.$$("#tab tbody tr")).length === 3, wk.slice(0, 200));
  await m.click('[data-lv="overall"]'); await m.waitForTimeout(200);
  ck("overall standings have totals", /Standings/.test(await m.textContent("#tab")) && (await m.$$("#tab tbody tr")).length === 3);
  await m.click('[data-lv="sport"]'); await m.waitForTimeout(200);
  ck("by sport: four tables", (await m.$$(".sportst .panel")).length === 4);
  await m.click('[data-lv="rules"]'); await m.waitForTimeout(200);
  ck("rules show league-point values (goal 8.5)", /Goal\+8\.5/.test((await m.textContent(".scoregrid")).replace(/\s/g, "")), (await m.textContent(".scoregrid")).slice(0, 200));
  if (SHOTS) await m.screenshot({ path: SHOTS + "/league-week.png" });
  await m.goto(BASE + `#/league/${lid}/team`); await m.waitForSelector(".tchips");
  ck("My Team: small chips, This week, no projected total", !!(await m.$(".twk")) && !/Projected/.test(await m.textContent("#tab")));
  await m.click('.tchips [data-ts="NBA"]'); await m.waitForSelector("#tab thead");
  const sec = await m.textContent("#tab");
  ck("sport section: lineup pts, weeks, % of team, rank", /Lineup pts/.test(sec) && /Weeks in lineup/.test(sec) && /% of team/.test(sec) && /%/.test(await m.textContent("#tab tbody")), sec.slice(0, 200));
  if (SHOTS) await m.screenshot({ path: SHOTS + "/team-nba.png", fullPage: true });
  const pid = await m.$eval("#tab tbody [data-card]", e => e.dataset.card);
  await m.click(`#tab tbody [data-card="${pid}"]`); await m.waitForSelector('[data-ctab="weeks"]'); await m.click('[data-ctab="weeks"]'); await m.waitForSelector(".wkbars");
  ck("player card: points by week, lineup weeks marked", (await m.$$(".wkb")).length > 10 && (await m.$$(".wkb.hit")).length > 0);
  await m.keyboard.press("Escape");
  // ---- phone: no sideways scroll ----
  const ph = await page(devices["iPhone 13"]); await ph.goto(BASE + "#/join/" + codes[1]); await ph.waitForSelector("#tab", { state: "attached" });
  for (const t of ["league", "team", "activity", "players"]){ await ph.goto(BASE + `#/league/${lid}/${t}`); await ph.waitForTimeout(900);
    const w = await ph.evaluate(() => [document.documentElement.scrollWidth, innerWidth]); ck(`phone ${t}: fits the screen`, w[0] <= w[1] + 1, w); }
  if (SHOTS) await ph.screenshot({ path: SHOTS + "/phone-team.png", fullPage: false });
  ck("no page errors", errs.length === 0, errs.join(" | "));
  console.log(`\nPASS ${pass}  FAIL ${fail}`); await b.close(); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
