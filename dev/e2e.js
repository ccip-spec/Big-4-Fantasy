// UI smoke test for the v2 site against the local stand-in: mock draft, create form, real league draft room, players, player card.
const { chromium } = require("playwright"), { execSync } = require("child_process");
const BASE = "http://localhost:8790/index.html"; let pass = 0, fail = 0;
const ck = (name, ok, info) => { ok ? pass++ : fail++; console.log(`${ok ? "✓" : "✗"} ${name}${info !== undefined && !ok ? "  [" + String(info).slice(0, 300) + "]" : ""}`); };
const sql = q => execSync(`psql -h /tmp -p 5433 -U postgres -qAt -c "set search_path = quad; ${q}"`).toString().trim();
const SHOTS = process.env.SHOTS || "";
(async () => {
  const b = await chromium.launch(), errs = [];
  const ctx = async (w = 1280) => { const c = await b.newContext({ viewport: { width: w, height: 900 } }); const p = await c.newPage(); p.on("pageerror", e => errs.push(e.message)); return p; };
  const p = await ctx();
  // ---- mock draft, instant ----
  await p.goto(BASE + "#/mock/new"); await p.waitForSelector("#c-go");
  await p.fill("#c-teams", "6"); await p.selectOption("#c-slot", "2"); await p.selectOption("#c-speed", "0");
  await p.check('input[name="fmt-NFL"][value="flex"]'); await p.check('input[name="fmt-NHL"][value="flex"]'); await p.check('input[name="fmt-MLB"][value="inf"]'); await p.check('input[name="c-coach"][value="after"]');
  ck("mock note counts picks", /rounds × 6 teams/.test(await p.textContent("#c-note")), await p.textContent("#c-note"));
  await p.click("#c-go"); await p.waitForSelector(".clockbar");
  await p.waitForFunction(() => /YOU'RE UP/.test(document.querySelector(".clockbar").textContent), null, { timeout: 15000 });
  ck("mock: computer picks up to my 3rd slot", /pick 3 of/.test(await p.textContent(".clockbar")), await p.textContent(".clockbar"));
  if (SHOTS) await p.screenshot({ path: SHOTS + "/draft.png", fullPage: false });
  ck("headshot circles drawn", (await p.$$(".plist .hs")).length > 50);
  ck("needs tracker shows 4 sports + bench", (await p.$$(".needs .needc")).length === 5);
  // open a player card
  await p.click(".plist tbody tr:first-child .pl"); await p.waitForSelector(".pc-top");
  await p.waitForFunction(() => !/Loading stats/.test(document.querySelector("#modal-card").textContent), null, { timeout: 10000 });
  const card = await p.textContent("#modal-card");
  ck("card: ranks + stats table", /Rank/.test(card) && /so far/.test(card) && /FPTS/.test(card), card);
  if (SHOTS) await p.screenshot({ path: SHOTS + "/card.png" });
  await p.click("[data-close]");
  // draft the recommendation, then run to my next pick
  const before = await p.evaluate(() => JSON.parse(localStorage.getItem("quadleague.mocks"))[0].picks.length);
  await p.click(".rec2 button.primary"); await p.waitForTimeout(800);
  await p.waitForFunction(() => /YOU'RE UP/.test(document.querySelector(".clockbar").textContent), null, { timeout: 15000 });
  const after = await p.evaluate(() => JSON.parse(localStorage.getItem("quadleague.mocks"))[0].picks.length);
  ck("mock: my pick + computer picks to my next turn", after === before + 1 + 6, `${before} -> ${after}`);
  // auto-draft the rest and finish, with the coach rounds
  await p.click("#mk-auto"); await p.waitForSelector("#celebrate:not(.hidden)", { timeout: 60000 });
  ck("draft-complete celebration", /Draft complete|Your draft is complete/.test(await p.textContent("#cele-card")), await p.textContent("#cele-card"));
  if (SHOTS) await p.screenshot({ path: SHOTS + "/done.png" });
  await p.waitForSelector("#celebrate.hidden", { state: "attached", timeout: 6000 });
  ck("celebration closes itself", true);
  const m = await p.evaluate(() => JSON.parse(localStorage.getItem("quadleague.mocks"))[0]);
  const E = require("../engine.js"); global.window = global.window || {}; require("../pool-data.js");
  const pool = E.parseSnapshot(window.QuadSnapshot), byId = new Map(); E.SPORTS.forEach(sp => pool[sp].forEach(x => byId.set(x.id, x)));
  const okTeams = [...Array(6).keys()].every(t => { const mine = m.picks.filter(x => x.slot === t && x.kind === "player").map(x => byId.get(x.id)); return E.rosterState(mine, m.settings).open === 0 && m.picks.filter(x => x.slot === t && x.kind === "coach").length === 4; });
  ck("mock: all lineups full + 4 coaches each", m.picks.length === m.plan.length && okTeams, `${m.picks.length}/${m.plan.length}`);
  await p.goto(BASE + "#/league/" + m.id + "/team"); await p.waitForSelector(".teamgrid");
  ck("my team: 4 sport cards with bench", (await p.$$(".teamgrid .rsport")).length === 4 && (await p.$$(".teamgrid .srow.bn")).length > 5);
  if (SHOTS) await p.screenshot({ path: SHOTS + "/team.png", fullPage: true });
  // ---- home lists the mock; players page ----
  await p.goto(BASE + "#/"); await p.waitForSelector(".cards");
  ck("home lists mock draft", /Mock ·|mock/i.test(await p.textContent("#view")));
  await p.goto(BASE + "#/players"); await p.waitForSelector("#rs-t tbody tr");
  ck("players page ranks real stats", (await p.$$("#rs-t tbody tr")).length > 100);
  await p.click('[data-per="C2025"]'); await p.waitForTimeout(300); await p.click('[data-rsp="NBA"]'); await p.waitForSelector("#rs-pos");
  ck("players: NBA calendar 2025", /pts · .* reb/.test(await p.textContent("#rs-t tbody tr:first-child")), await p.textContent("#rs-t tbody tr:first-child"));
  if (SHOTS) await p.screenshot({ path: SHOTS + "/players.png" });
  // ---- real league ----
  await p.goto(BASE + "#/create"); await p.waitForSelector("#c-go");
  await p.fill("#c-name", "UI League"); await p.fill("#c-teams", "3"); await p.check("#c-waivers"); await p.check("#c-trades"); await p.check('input[name="c-coach"][value="earned"]');
  ck("create: waivers + trades as toggles", await p.isVisible("#c-wvset") && /rounds × 3 teams/.test(await p.textContent("#c-note")), await p.textContent("#c-note"));
  const past = new Date(Date.now() - 5 * 60e3); await p.fill("#c-start", new Date(past - past.getTimezoneOffset() * 60e3).toISOString().slice(0, 16)); await p.uncheck("#c-night");
  await p.click("#c-go"); await p.waitForSelector(".codes tbody tr");
  const codes = await p.$$eval(".codes tbody tr", rs => rs.map(r => r.children[2].textContent.trim()));
  const lid = (await p.evaluate(() => location.hash)).split("/")[2];
  ck("league saved with formats", /"fmt"/.test(sql(`select settings::text from leagues where id='${lid}'`)));
  const t1 = await ctx(390); await t1.goto(BASE + "#/join/" + codes[0]); await t1.waitForSelector(".clockbar");
  ck("phone: clock shows H:MM:SS", /\d+:\d\d:\d\d/.test(await t1.textContent("#clock-t")), await t1.textContent("#clock-t"));
  if (SHOTS) await t1.screenshot({ path: SHOTS + "/phone.png" });
  await t1.click(".rec2 button.primary"); await t1.waitForTimeout(700);
  ck("team 1 picked", sql(`select count(*) from picks where league_id='${lid}'`) === "1");
  // commissioner typing a team name isn't wiped by a background update
  await p.goto(BASE + `#/league/${lid}/settings`); await p.waitForSelector("[data-tn]");
  await p.fill('[data-tn="1"]', "Typing Here"); sql(`update teams set name='Bob' where league_id='${lid}' and slot=2`);
  await p.evaluate(() => window.dispatchEvent(new Event("focus"))); await p.waitForTimeout(16500);
  ck("settings form survives background poll", (await p.inputValue('[data-tn="1"]')) === "Typing Here");
  // leaving for the create page doesn't bounce back
  await p.goto(BASE + "#/create"); await p.waitForTimeout(2500);
  ck("create page stays put", !!(await p.$("#c-go")));
  ck("no page errors", !errs.length, errs.join(" | "));
  console.log(`\nPASS ${pass}  FAIL ${fail}`); await b.close(); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
