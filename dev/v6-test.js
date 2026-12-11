// v6: trades from a player card (players + next year's picks), notifications on My Team, thumbs up/down,
// Moves = league transactions only, weekly scores views, bench limit per sport, keeper/dynasty age values.
process.env.SUPABASE_URL = "http://localhost:8790"; process.env.SUPABASE_SERVICE_KEY = "service";
const { chromium } = require("playwright"), { execSync } = require("child_process");
const { E, rpc } = require("../scripts/lib.js");
const BASE = "http://localhost:8790/index.html"; let pass = 0, fail = 0;
const ck = (n, ok, info) => { ok ? pass++ : fail++; console.log(`${ok ? "✓" : "✗"} ${n}${!ok && info !== undefined ? "  [" + String(info).slice(0, 300) + "]" : ""}`); };
const sql = q => execSync(`psql -h /tmp -p 5433 -U postgres -qAt -c "set search_path = quad; ${q.replace(/"/g, '\\"')}"`).toString().trim();
const anon = async (fn, args) => { const r = await fetch(`http://localhost:8790/rest/v1/rpc/${fn}`, { method: "POST", headers: { "content-type": "application/json", apikey: "anon" }, body: JSON.stringify(args) }); const j = await r.json(); if (!r.ok) throw new Error(j.message); return j; };
const SHOTS = process.env.SHOTS || "";
(async () => {
  const b = await chromium.launch(), errs = [];
  const page = async (w = 1280, h = 900) => { const c = await b.newContext({ viewport: { width: w, height: h } }); const p = await c.newPage(); p.on("pageerror", e => errs.push(e.message)); p.on("dialog", d => d.accept()); return p; };
  const st = { seed: 21, teams: 3, bench: 16, benchCap: 5, calendar: "A", fmt: Object.assign({}, E.FMT_DEFAULT), coaches: false, startWeek: 1,
    ltype: "keepers", keepers: 3, nextOrder: "inverse", pickTrades: true, nextSeason: "2028", tx: { mode: "both", waivers: true, trades: true, waiver: "faab", faab: 100 } };
  // bench limit: a full auto draft never puts more than 5 of one sport on a bench
  const plan = E.draftPlan(st, st.seed).map(x => x.t);
  const r = await anon("create_league", { p_name: "V6 Keepers", p_settings: st, p_plan: plan, p_clock: 1, p_pause: false, p_start: new Date(Date.now() - 60e3).toISOString() });
  const codes = r.teams.map(t => t.code), lid = r.league_id;
  for (const c of codes) await anon("set_team", { p_code: c, p_name: null, p_auto: "full", p_queue: null, p_watch: null });
  const { run } = require("../scripts/autopick.js");
  for (let i = 0; i < 30 && +sql(`select count(*) from picks where league_id='${lid}'`) < plan.length; i++) await run((await rpc("job_leagues")).filter(l => l.id === lid));
  ck("draft done", +sql(`select count(*) from picks where league_id='${lid}'`) === plan.length);
  const pool = E.parseSnapshot(global.window.QuadSnapshot), byId = new Map(E.SPORTS.flatMap(sp => pool[sp]).map(p => [p.id, p]));
  const benchMax = Math.max(...[0, 1, 2].map(t => { const ps = sql(`select player_id from picks where league_id='${lid}' and slot=${t}`).split("\n").map(id => byId.get(id)).filter(Boolean), s = E.rosterState(ps, st); return Math.max(...E.SPORTS.map(sp => E.benchOf(sp, s))); }));
  ck("bench limit per sport held in the draft (max 5)", benchMax <= 5, benchMax);
  // age: keepers/dynasty value young players up, old ones down
  const young = { sport: "NBA", pos: ["SF"], age: 21 }, old = { sport: "NBA", pos: ["SF"], age: 34 };
  ck("dynasty age blend: 21 > 1 > 34", E.ageMult(young, { ltype: "dynasty" }) > 1 && E.ageMult(old, { ltype: "dynasty" }) < 1 && E.ageMult(old, { ltype: "redraft" }) === 1, [E.ageMult(young, { ltype: "dynasty" }), E.ageMult(old, { ltype: "dynasty" })]);
  // ---- team 1 trades for a team 2 player from his card ----
  const t1 = await page(); await t1.goto(BASE + "#/join/" + codes[0]); await t1.waitForSelector("#tab");
  await t1.waitForSelector("#celebrate.hidden", { state: "attached", timeout: 6000 }).catch(() => {});
  await t1.goto(BASE + `#/league/${lid}/team`); await t1.reload(); await t1.waitForSelector("#tm");
  ck("My Team: no filler text, notifications box", !/Slots show who starts/.test(await t1.textContent("#tab")) && !!(await t1.$("#notes")));
  await t1.selectOption("#tm", "1"); await t1.waitForSelector(".teamgrid .rsport");
  ck("other team's page: no notifications box", !(await t1.$("#notes")));
  const target = await t1.$eval(".rsport.NBA .srow [data-card]", e => e.dataset.card);
  await t1.click(`.rsport.NBA .srow [data-card="${target}"]`); await t1.waitForSelector("[data-trade]");
  await t1.click("[data-trade]"); await t1.waitForSelector(".trade .tcols");
  ck("trade window: their player pre-checked", await t1.$eval(`[data-tr="${target}"]`, e => e.checked));
  const myNba = await t1.$eval('.tcol:first-child .tsp [data-tg^="NBA:"]', e => e.dataset.tg);
  await t1.check(`[data-tg="${myNba}"]`); await t1.waitForTimeout(200);
  await t1.check('[data-tr^="PICK:2028:2:1"]'); await t1.waitForTimeout(200);
  if (SHOTS) await t1.screenshot({ path: SHOTS + "/trade-pick.png" });
  await t1.click("#tr-review"); await t1.waitForSelector(".tsum");
  const rv = await t1.textContent(".tsum");
  ck("review card lists both sides + the pick", /2028 round 2 pick/.test(rv), rv);
  if (SHOTS) await t1.screenshot({ path: SHOTS + "/trade-review.png" });
  await t1.click("#tr-submit"); await t1.waitForTimeout(1200);
  ck("offer stored", sql(`select count(*) from trades where league_id='${lid}' and status='proposed' and from_slot=0 and to_slot=1`) === "1");
  await t1.waitForSelector("#notes .note-it");
  ck("sender sees 'Offered' with Cancel", /Offered/.test(await t1.textContent("#notes")) && !!(await t1.$("#notes [data-tc]")));
  // uneven offer with a full roster: blocked in review
  await t1.selectOption("#tm", "1"); await t1.waitForSelector(".teamgrid .rsport");
  const two = await t1.$$eval(".rsport.NHL .srow [data-card]", es => es.slice(0, 2).map(e => e.dataset.card));
  await t1.click(`[data-card="${two[0]}"]`); await t1.waitForSelector("[data-trade]"); await t1.click("[data-trade]"); await t1.waitForSelector(".trade .tcols");
  await t1.check(`[data-tr="${two[1]}"]`); await t1.waitForTimeout(150);
  await t1.check('.tcol:first-child [data-tg^="NHL:"]'); await t1.waitForTimeout(150); await t1.click("#tr-review"); await t1.waitForSelector(".tsum");
  ck("2-for-1 with a full roster is blocked", !!(await t1.$(".tprob")) && await t1.$eval("#tr-submit", e => e.disabled), await t1.textContent(".trade"));
  await t1.click(".tfoot [data-close]");
  // ---- team 2 accepts from notifications ----
  const t2 = await page(); await t2.goto(BASE + "#/join/" + codes[1]); await t2.waitForSelector("#tab");
  await t2.goto(BASE + `#/league/${lid}/team`); await t2.reload(); await t2.waitForSelector("#notes [data-tview]");
  await t2.click("#notes [data-tview]"); await t2.waitForSelector("#tv-yes");
  if (SHOTS) await t2.screenshot({ path: SHOTS + "/trade-offer.png" });
  await t2.click("#tv-yes"); await t2.waitForTimeout(1200);
  ck("accepted; pick changed hands now", sql(`select status from trades where league_id='${lid}'`) === "accepted" && sql(`select slot from pick_owner where league_id='${lid}' and pick='PICK:2028:2:1'`) === "0");
  await require("../scripts/transactions.js").run(await rpc("job_leagues"), Date.now() + 14 * 864e5);
  ck("players move at the week end", sql(`select status from trades where league_id='${lid}'`) === "done" && sql(`select count(*) from holdings where league_id='${lid}' and how='trade'`) === "2", sql(`select status, note from trades where league_id='${lid}'`));
  // ---- moves tab: league transactions only ----
  await t2.goto(BASE + `#/league/${lid}/activity`); await t2.reload(); await t2.waitForSelector("#tab .cu-list");
  const mv = await t2.textContent("#tab");
  ck("Moves: no drop/claim/trade panels", !/Drop a player|Waiver claim|Offer a trade/.test(mv) && /League transactions/.test(mv) && /2028 round 2 pick/.test(mv), mv.slice(0, 300));
  // ---- chat: thumbs up / down ----
  await anon("chat_post", { p_code: codes[0], p_msg: "nice trade" });
  await t2.goto(BASE + `#/league/${lid}/activity`); await t2.reload(); await t2.waitForSelector(".msg .react");
  await t2.click('.msg [data-v="1"]'); await t2.waitForTimeout(700);
  ck("thumbs up stored", sql(`select v from chat_likes where league_id='${lid}'`) === "1");
  await t2.click('.msg [data-v="-1"]'); await t2.waitForTimeout(700);
  ck("switch to thumbs down", sql(`select v from chat_likes where league_id='${lid}'`) === "-1");
  // ---- weekly scores ----
  const lu = sp => JSON.stringify([{ s: "G", id: sql(`select player_id from picks where league_id='${lid}' and slot=0 and player_id like '${sp}:%' limit 1`), pts: 41.5 }]);
  for (const w of [1, 2]) for (const t of [0, 1, 2]) for (const sp of ["NBA", "NHL"])
    sql(`insert into week_scores (league_id, week, slot, sport, pts, final, lineup) values ('${lid}', ${w}, ${t}, '${sp}', ${40 + 10 * t + w}, true, '${t === 0 ? lu(sp) : "[]"}'::jsonb)`);
  await t1.goto(BASE + `#/league/${lid}/league`); await t1.reload(); await t1.waitForSelector('[data-lv="weeks"]'); await t1.click('[data-lv="weeks"]'); await t1.waitForSelector("#wkstrip");
  ck("League: a button for every week", (await t1.$$("#wkstrip [data-wk]")).length === E.CALENDARS.A.len || (await t1.$$("#wkstrip [data-wk]")).length >= 52, (await t1.$$("#wkstrip [data-wk]")).length);
  await t1.click('[data-wk="1"]'); await t1.waitForSelector("#wk-body .lugrid");
  ck("week 1: scores by sport + lineups", /Week 1/.test(await t1.textContent("#wk-body")) && /41\.5/.test(await t1.textContent("#wk-body .lugrid")), await t1.textContent("#wk-body"));
  await t1.click('[data-wk="40"]'); await t1.waitForTimeout(300);
  ck("future week: not played yet", /Not played yet|No scores yet/.test(await t1.textContent("#wk-body")));
  if (SHOTS) await t1.screenshot({ path: SHOTS + "/weeks.png", fullPage: false });
  await t1.goto(BASE + `#/league/${lid}/team`); await t1.waitForSelector("[data-tw]");
  ck("My Team: weekly table, newest first", (await t1.$$("[data-tw]")).length === 2 && (await t1.$eval("[data-tw]", e => e.dataset.tw)) === "2");
  await t1.click('[data-tw="1"]'); await t1.waitForSelector("#tw-det .lugrid");
  ck("open a week: who hit the lineup", /41\.5/.test(await t1.textContent("#tw-det")));
  if (SHOTS) await t1.screenshot({ path: SHOTS + "/team-weeks.png", fullPage: true });
  ck("no page errors", errs.length === 0, errs.join(" | "));
  console.log(`\nPASS ${pass}  FAIL ${fail}`); await b.close(); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
