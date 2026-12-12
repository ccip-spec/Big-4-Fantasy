// v8: an expired pick clock is picked by any open league member's browser (queue first), server checks the deadline;
// the tab title shows when it's your pick.
process.env.SUPABASE_URL = "http://localhost:8790"; process.env.SUPABASE_SERVICE_KEY = "service";
const { chromium } = require("playwright"), { execSync } = require("child_process");
const { E } = require("../scripts/lib.js");
const BASE = "http://localhost:8790/index.html"; let pass = 0, fail = 0;
const ck = (n, ok, info) => { ok ? pass++ : fail++; console.log(`${ok ? "✓" : "✗"} ${n}${!ok && info !== undefined ? "  [" + String(info).slice(0, 300) + "]" : ""}`); };
const sql = q => execSync(`psql -h /tmp -p 5433 -U postgres -qAt -c "set search_path = quad; ${q.replace(/"/g, '\\"')}"`).toString().trim();
const anon = async (fn, args) => { const r = await fetch(`http://localhost:8790/rest/v1/rpc/${fn}`, { method: "POST", headers: { "content-type": "application/json", apikey: "anon" }, body: JSON.stringify(args) }); const j = await r.json(); if (!r.ok) throw new Error(j.message); return j; };
(async () => {
  const st = { seed: 3, teams: 3, bench: 16, calendar: "A", fmt: Object.assign({}, E.FMT_DEFAULT), coaches: false, startWeek: 1, tx: { mode: "none" } };
  const plan = E.draftPlan(st, st.seed).map(x => x.t);
  const r = await anon("create_league", { p_name: "V8 Clock", p_settings: st, p_plan: plan, p_clock: 0.25, p_pause: false, p_start: new Date(Date.now() - 20 * 60e3).toISOString() });
  const lid = r.league_id, codes = r.teams.map(t => t.code), first = plan[0];
  sql(`update leagues set clock_from = now() - interval '20 minutes' where id='${lid}'`);
  // the team on the clock queued a mid-ranked player; it's off auto-draft
  const queued = "NHL:Cale Makar";
  await anon("set_team", { p_code: codes[first], p_name: null, p_auto: "off", p_queue: [queued], p_watch: null });
  let refused = false; try { await anon("auto_pick_for", { p_code: codes[(first + 1) % 3], p_player: queued, p_n: 0, p_completes: null }); } catch(e){ refused = true; }
  ck("server allows an expired pick (deadline passed)", !refused && sql(`select count(*) from picks where league_id='${lid}'`) === "1");
  sql(`delete from picks where league_id='${lid}'; update leagues set clock_from = now() where id='${lid}'`);
  let early = false; try { await anon("auto_pick_for", { p_code: codes[(first + 1) % 3], p_player: queued, p_n: 0, p_completes: null }); } catch(e){ early = /not on auto-draft/.test(e.message); }
  ck("server refuses before the deadline", early);
  sql(`update leagues set clock_from = now() - interval '20 minutes' where id='${lid}'`);
  await anon("set_team", { p_code: codes[first], p_name: null, p_auto: "off", p_queue: [queued], p_watch: null });   // a pick clears the player from queues
  const b = await chromium.launch(), p = await (await b.newContext()).newPage(), errs = []; p.on("pageerror", e => errs.push(e.message));
  await p.goto(BASE + "#/join/" + codes[(first + 1) % 3]); await p.waitForSelector("#tab");
  for (let i = 0; i < 20 && sql(`select count(*) from picks where league_id='${lid}'`) === "0"; i++) await p.waitForTimeout(1000);
  ck("another member's open browser makes the expired pick from the queue", sql(`select player_id from picks where league_id='${lid}' and n=0`) === queued, sql(`select player_id, auto from picks where league_id='${lid}'`));
  const q2 = await (await b.newContext()).newPage(); await q2.goto(BASE + "#/join/" + codes[plan[1]]); await q2.waitForSelector("#tab"); await q2.waitForTimeout(1500);
  ck("tab title shows your pick", /Your pick/.test(await q2.title()), await q2.title());
  ck("no page errors", errs.length === 0, errs.join(" | "));
  console.log(`\nPASS ${pass}  FAIL ${fail}`); await b.close(); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
