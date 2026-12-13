// v3 features: chat, draft order, delete, admin, claim from a player card, game log, phone layout.
process.env.SUPABASE_URL = "http://localhost:8790"; process.env.SUPABASE_SERVICE_KEY = "service";
const { chromium } = require("playwright"), { execSync } = require("child_process");
const { E, rpc } = require("../scripts/lib.js");
const BASE = "http://localhost:8790/index.html"; let pass = 0, fail = 0;
const ck = (n, ok, info) => { ok ? pass++ : fail++; console.log(`${ok ? "✓" : "✗"} ${n}${!ok && info !== undefined ? "  [" + String(info).slice(0, 300) + "]" : ""}`); };
const sql = q => execSync(`psql -h /tmp -p 5433 -U postgres -qAt -c "set search_path = quad; ${q}"`).toString().trim();
const anon = async (fn, args) => { const r = await fetch(`http://localhost:8790/rest/v1/rpc/${fn}`, { method: "POST", headers: { "content-type": "application/json", apikey: "anon" }, body: JSON.stringify(args) }); const j = await r.json(); if (!r.ok) throw new Error(j.message); return j; };
const SHOTS = process.env.SHOTS || "";
(async () => {
  const b = await chromium.launch(), errs = [];
  const page = async (w = 1280, h = 900) => { const c = await b.newContext({ viewport: { width: w, height: h } }); const p = await c.newPage(); p.on("pageerror", e => errs.push(e.message)); return p; };
  // a 3-team league, not started, with waivers
  const st = { seed: 9, teams: 3, bench: 16, calendar: "A", fmt: Object.assign({}, E.FMT_DEFAULT), coaches: false, startWeek: 1, tx: { mode: "waivers", waivers: true, trades: false, waiver: "faab", faab: 100 } };
  st.mainPicks = E.mainRounds(st) * 3;
  const r = await anon("create_league", { p_name: "V3 League", p_settings: st, p_plan: E.draftPlan(st, st.seed).map(x => x.t), p_clock: 1, p_pause: false, p_start: new Date(Date.now() + 864e5).toISOString() });
  const cc = r.commish_code, codes = r.teams.map(t => t.code), lid = r.league_id;
  // ---- commissioner: draft order ----
  const p = await page();
  await p.goto(BASE + "#/join/" + cc); await p.waitForSelector("#ord-list .qrow");
  await p.click('#ord-list [data-od="0"]'); await p.click("#ord-save"); await p.waitForTimeout(800);
  ck("draft order saved (team 2 picks first)", sql(`select settings->>'order' from leagues where id='${lid}'`) === "[1, 0, 2]" && sql(`select plan[1] from leagues where id='${lid}'`) === "1", sql(`select settings->>'order', plan[1:4] from leagues where id='${lid}'`));
  // ---- chat ----
  await p.goto(BASE + `#/league/${lid}/activity`); await p.waitForSelector("#chat-in");
  await p.fill("#chat-in", "Welcome to the league"); await p.click("#chat-send"); await p.waitForTimeout(700);
  const t2 = await page(); await t2.goto(BASE + "#/join/" + codes[1]); await t2.waitForSelector(".clockbar");
  await t2.waitForTimeout(1200);
  ck("activity badge for unread", /1/.test(await t2.textContent("nav.tabs")), await t2.textContent("nav.tabs"));
  await t2.click('nav.tabs [data-tab="activity"]'); await t2.waitForSelector(".msg");
  ck("other team sees the message", /Welcome to the league/.test(await t2.textContent("#chat-list")));
  await t2.fill("#chat-in", "Bring it"); await t2.click("#chat-send"); await t2.waitForTimeout(500);
  ck("own message on the right", (await t2.$$(".msg.mine")).length === 1);
  // ---- run the draft (everyone on full auto), then claim from a player card ----
  sql(`update leagues set draft_start = now() - interval '1 minute', clock_from = now() - interval '1 minute' where id='${lid}'`);
  for (const c of codes) await anon("set_team", { p_code: c, p_name: null, p_auto: "full", p_queue: null, p_watch: null });
  const { run } = require("../scripts/autopick.js"); for (let i = 0; i < 4; i++) await run(await rpc("job_leagues"));
  ck("draft finished", sql(`select count(*) from picks where league_id='${lid}'`) === String(st.mainPicks));
  const t1 = await page(); await t1.goto(BASE + "#/join/" + codes[0]); await t1.waitForSelector("#tab");
  await t1.waitForSelector("#celebrate.hidden", { state: "attached", timeout: 6000 }).catch(() => {});
  await t1.goto(BASE + `#/league/${lid}/draft`); await t1.waitForSelector('[data-ddv="grades"]'); await t1.click('[data-ddv="grades"]'); await t1.waitForSelector(".panel h2");
  ck("draft recap with grades", /Draft recap/.test(await t1.textContent("#tab")) && (await t1.$$(".grade")).length === 3);
  if (SHOTS) await t1.screenshot({ path: SHOTS + "/recap.png" });
  await t1.goto(BASE + `#/league/${lid}/players`); await t1.waitForSelector("[data-claim]");
  await t1.click("[data-claim]"); await t1.waitForSelector("#cl-go");
  if (SHOTS) await t1.screenshot({ path: SHOTS + "/claim.png" });
  const blocked = await t1.$eval("#cl-go", e => e.disabled), why = await t1.textContent("#cl-when");
  ck("claim form blocks a drop that would open a starting slot", !blocked || /open starting slot|bench/.test(why), why);
  for (const v of await t1.$$eval("#cl-drop option", os => os.map(o => o.value))){ if (!(await t1.$eval("#cl-go", e => e.disabled))) break; await t1.selectOption("#cl-drop", v); await t1.waitForTimeout(50); }
  await t1.fill("#cl-bid", "7"); await t1.click("#cl-go"); await t1.waitForTimeout(800);
  ck("claim submitted from player card", sql(`select bid from claims where league_id='${lid}' and slot=0 and status='pending'`) === "7");
  // drop a player from his card; the drop is pending until his week ends
  t1.on("dialog", d => d.accept());
  await t1.goto(BASE + `#/league/${lid}/team`); await t1.waitForSelector(".teamgrid .rsport");
  const dropId = await t1.$eval(".rsport.MLB .srow.bn [data-card]", e => e.dataset.card);
  await t1.click(`.rsport.MLB .srow.bn [data-card="${dropId}"]`); await t1.waitForSelector("[data-drop]"); await t1.click("[data-drop]"); await t1.waitForTimeout(900);
  ck("drop scheduled for the end of the week", /^20\d\d-/.test(sql(`select until from holdings where league_id='${lid}' and slot=0 and player_id='${dropId.replace(/'/g, "''")}'`)));
  await t1.goto(BASE + `#/league/${lid}/team`); await t1.waitForSelector("#notes .note-it");
  const nt = await t1.textContent("#notes");
  await t1.goto(BASE + `#/league/${lid}/activity`); await t1.waitForSelector(".txrow");
  const mv = await t1.textContent("#tab");
  ck("drop in My Team notifications + league transactions", /Notifications/.test(nt) && /leaves/.test(nt) && /League transactions/.test(mv) && /pending · takes effect/.test(mv) && !/Drop a player|Waiver claim/.test(mv), nt.slice(0, 200) + " || " + mv.slice(0, 200));
  if (SHOTS) await t1.screenshot({ path: SHOTS + "/moves.png", fullPage: true });
  // with a spot opening, a claim can go in without a drop
  await t1.goto(BASE + `#/league/${lid}/players`); await t1.waitForSelector("[data-claim]");
  await (await t1.$$("[data-claim]"))[3].click(); await t1.waitForSelector("#cl-go");   // a different player from the $7 claim
  ck("claim form offers 'Nobody (open roster spot)'", (await t1.$eval("#cl-drop", s => s.options[0].value)) === "");
  await t1.click("#cl-go"); await t1.waitForTimeout(800);
  ck("add-only claim stored", sql(`select count(*) from claims where league_id='${lid}' and slot=0 and status='pending' and drop_id=''`) === "1");
  // run waivers a couple of weeks from now: the add-only claim goes through into the opened spot
  await require("../scripts/transactions.js").run(await rpc("job_leagues"), Date.now() + 14 * 864e5);
  const _aoc = sql(`select status from claims where league_id='${lid}' and slot=0 and coalesce(drop_id, '') = ''`); 
  ck("waiver job processes the add-only claim", _aoc.split("\n").includes("won"), sql(`select status, note from claims where league_id='${lid}' and slot=0`));
  // game log tab (needs ESPN from this browser)
  await t1.goto(BASE + `#/league/${lid}/players`); await t1.waitForSelector("#rs-t tbody tr");
  await t1.click("#rs-t tbody tr:first-child .pl"); await t1.waitForSelector('[data-ctab="log"]'); await t1.click('[data-ctab="log"]');
  await t1.waitForFunction(() => !/Loading games/.test(document.querySelector("#pc-body").textContent), null, { timeout: 20000 }).catch(() => {});
  const gl = await t1.textContent("#pc-body");
  ck("game log lists games with points", /games ·/.test(gl) && (await t1.$$("#gl-t tbody tr")).length > 3, gl.slice(0, 200));
  if (SHOTS) await t1.screenshot({ path: SHOTS + "/gamelog.png" });
  await t1.click('[data-ctab="news"]'); await t1.waitForFunction(() => !/Loading news/.test(document.querySelector("#pc-body").textContent), null, { timeout: 20000 }).catch(() => {});
  ck("news tab loads", /Headlines|note|No recent/.test(await t1.textContent("#pc-body")), (await t1.textContent("#pc-body")).slice(0, 200));
  // ---- phone ----
  const m = await page(390, 844); await m.goto(BASE + "#/join/" + codes[2]); await m.waitForSelector("#bottomnav button");
  ck("phone: bottom nav", await m.isVisible("#bottomnav") && !(await m.isVisible("nav.tabs")));
  if (SHOTS){ await m.goto(BASE + `#/league/${lid}/team`); await m.waitForTimeout(800); await m.screenshot({ path: SHOTS + "/m-team.png" }); }
  // ---- admin + delete ----
  sql(`insert into admin_secrets values ('ADMINTST') on conflict do nothing`);
  const a = await page(); await a.goto(BASE + "#/admin"); await a.fill("#ad-code", "admintst"); await a.click("#ad-go"); await a.waitForSelector("[data-addel]");
  ck("admin sees every league", (await a.$$("[data-addel]")).length >= 2, (await a.$$("[data-addel]")).length);
  a.on("dialog", d => d.accept("DELETE"));
  await a.click(`[data-addel="${lid}"]`); await a.waitForTimeout(800);
  ck("admin deletes a league (cascade)", sql(`select count(*) from leagues where id='${lid}'`) === "0" && sql(`select count(*) from picks where league_id='${lid}'`) === "0" && sql(`select count(*) from chat where league_id='${lid}'`) === "0");
  ck("no page errors", !errs.length, errs.join(" | "));
  console.log(`\nPASS ${pass}  FAIL ${fail}`); await b.close(); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
