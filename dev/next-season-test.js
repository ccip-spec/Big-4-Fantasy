// Next season, end to end: a keepers league drafts, teams pick keepers, a next-year pick is traded,
// the commissioner starts the next season from the Settings tab, and the new draft runs to the end.
process.env.SUPABASE_URL = "http://localhost:8790"; process.env.SUPABASE_SERVICE_KEY = "service";
const { chromium } = require("playwright"), { execSync } = require("child_process");
const { E, rpc, leagueModel } = require("../scripts/lib.js");
let pass = 0, fail = 0; const ck = (n, ok, info) => { ok ? pass++ : fail++; console.log(`${ok ? "✓" : "✗"} ${n}${!ok && info !== undefined ? "  [" + info + "]" : ""}`); };
const anon = async (fn, args) => { const r = await fetch(`http://localhost:8790/rest/v1/rpc/${fn}`, { method: "POST", headers: { "content-type": "application/json", apikey: "anon" }, body: JSON.stringify(args) }); const j = await r.json(); if (!r.ok) throw new Error(j.message); return j; };
const sql = q => execSync(`psql -h /tmp -p 5433 -U postgres -qAt -c "set search_path = quad; ${q}"`).toString().trim();
const draftAll = async lid => { const { run } = require("../scripts/autopick.js"); for (let i = 0; i < 8; i++) await run((await rpc("job_leagues")).filter(l => l.id === lid)); return (await rpc("job_leagues")).find(l => l.id === lid); };
(async () => {
  const settings = { seed: 5, teams: 4, bench: 16, benchMin: 2, calendar: "A", fmt: E.FMT_DEFAULT, coaches: true, coachMode: "earned", startWeek: 1,
    tx: { mode: "trades", waivers: false, trades: true, waiver: "faab", faab: 0 }, ltype: "keepers", keepers: 3, nextSeason: "2028", nextOrder: "inverse", pickTrades: true };
  settings.mainPicks = E.mainRounds(settings) * settings.teams;
  const plan = E.draftPlan(settings, settings.seed).map(x => x.t);
  const r = await anon("create_league", { p_name: "Next test", p_settings: settings, p_plan: plan, p_clock: 1, p_pause: false, p_start: new Date(Date.now() - 6e4).toISOString() });
  const codes = r.teams.map(t => t.code), lid = r.league_id;
  for (const c of codes) await anon("set_team", { p_code: c, p_name: null, p_auto: "full", p_queue: null, p_watch: null });
  const lg = await draftAll(lid);
  ck("season 1 drafted", lg.picks.filter(p => p.kind === "player").length === plan.length && !lg.owed.length, lg.picks.length);
  const M = leagueModel(lg), held = t => lg.picks.filter(p => p.slot === t && p.kind === "player").map(p => p.id);
  ck("bench minimum held in a real draft", [0, 1, 2, 3].every(t => { const s = E.rosterState(held(t).map(id => M.byId.get(id)), settings); return E.SPORTS.every(sp => E.benchOf(sp, s) >= 2); }));
  // keepers: team 1 keeps 3, team 2 keeps 2; a coach can't be kept; 4 is too many at the start
  const k0 = held(0).slice(0, 3), k1 = held(1).slice(0, 2);
  await anon("set_keepers", { p_code: codes[0], p_ids: k0 }); await anon("set_keepers", { p_code: codes[1], p_ids: k1 });
  try { await anon("set_keepers", { p_code: codes[2], p_ids: [lg.picks.find(p => p.slot === 2 && p.kind === "coach").id] }); ck("coach can't be kept", false); } catch(e){ ck("coach can't be kept", /Coaches/.test(e.message), e.message); }
  // team 3 traded its 2028 1st-round pick to team 4
  sql(`insert into pick_owner values ('${lid}', 'PICK:2028:1:2', 3)`);
  // the commissioner starts the next season from the Settings tab
  const b = await chromium.launch(), errs = [], p = await (await b.newContext({ viewport: { width: 1280, height: 900 } })).newPage(); p.on("pageerror", e => errs.push(e.message));
  await p.goto("http://localhost:8790/index.html");
  await p.evaluate(([lid, cc, c0]) => localStorage.setItem("quadleague.codes", JSON.stringify([{ code: cc, league_id: lid, slot: null, commish: true, league: "Next test" }, { code: c0, league_id: lid, slot: 0, commish: false, league: "Next test" }])), [lid, r.commish_code, codes[0]]);
  await p.goto(`http://localhost:8790/index.html#/league/${lid}/team`); await p.waitForSelector("#keep");
  ck("My team shows the keepers panel with my 3", (await p.$$("[data-keep]:checked")).length === 3 && /3 of 3/.test(await p.textContent("#keep-n")));
  await p.goto(`http://localhost:8790/index.html#/league/${lid}/settings`); await p.waitForSelector("#nx-go");
  const nxt = await p.textContent("#cm-next");
  ck("commissioner sees each team's keepers", /3 \/ 3/.test(nxt) && /2 \/ 3/.test(nxt) && /keeps none/.test(nxt), nxt.slice(0, 300));
  await p.selectOption("#nx-ord", "same");
  await p.fill("#nx-start", await p.evaluate(() => { const d = new Date(Date.now() - 36e5); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 16); }));
  await p.click("#nx-go"); await p.click("#nx-go");
  await p.waitForFunction(old => !location.hash.includes(old), lid, { timeout: 15000 });
  const nid = decodeURIComponent(p.url().split("#/league/")[1].split("/")[0]);
  ck("new season created and opened", nid && nid !== lid, p.url());
  const ns = await anon("league_state", { p_league: nid }), old = await anon("league_state", { p_league: lid });
  const kept = ns.picks.filter(x => x.kind === "keeper");
  ck("keepers carried as picks", kept.length === 5 && kept.filter(x => x.slot === 0).length === 3 && kept.every(x => x.n < 0), JSON.stringify(kept.map(x => [x.slot, x.n])));
  const S = ns.league.settings, Mn = E.mainRounds(S);
  ck("plan: each team drafts only its open spots", ns.league.plan.filter(t => t === 0).length === Mn - 3 && ns.league.plan.filter(t => t === 1).length === Mn - 2 && ns.league.plan.filter(t => t === 2).length === Mn, [0, 1, 2, 3].map(t => ns.league.plan.filter(x => x === t).length).join(","));
  ck("traded 1st-round pick made by its new owner", ns.league.plan[2] === 3, ns.league.plan.slice(0, 8).join(","));
  ck("season labels roll forward", S.season === "2028" && S.nextSeason === "2029" && S.prev === lid, `${S.season} ${S.nextSeason}`);
  ck("old season points to the new one", old.league.settings.next === nid);
  ck("team and commissioner codes moved", (await anon("whoami", { p_code: codes[2] })).league_id === nid && (await anon("whoami", { p_code: r.commish_code })).league_id === nid);
  ck("saved codes on this device follow", await p.evaluate(nid => JSON.parse(localStorage.getItem("quadleague.codes")).every(c => c.league_id === nid), nid));
  try { await anon("commish_next_season", { p_code: r.commish_code, p_settings: S, p_plan: [0], p_start: new Date().toISOString(), p_keep: {}, p_owed: [] }); ck("new season can't be started twice from an unfinished draft", false); }
  catch(e){ ck("new season can't be started twice from an unfinished draft", /Finish this draft/.test(e.message), e.message); }
  for (const c of codes) await anon("set_team", { p_code: c, p_name: null, p_auto: "full", p_queue: null, p_watch: null });
  const lg2 = await draftAll(nid), M2 = leagueModel(lg2);
  ck("season 2 drafted to the end", lg2.picks.filter(x => x.kind === "player").length === ns.league.plan.length && !lg2.owed.length, `${lg2.picks.length} ${JSON.stringify(lg2.owed)}`);
  for (let t = 0; t < 4; t++){ const mine = lg2.picks.filter(x => x.slot === t && x.kind !== "coach").map(x => M2.byId.get(x.id)), st = E.rosterState(mine, S);
    ck(`season 2 team ${t + 1}: full roster with keepers, lineups full`, mine.length === Mn && st.open === 0 && lg2.picks.filter(x => x.slot === t && x.kind === "coach").length === 4, `${mine.length}/${Mn} open ${st.open}`); }
  await p.goto(`http://localhost:8790/index.html#/league/${nid}/draft`); await p.waitForSelector("#d-grid");
  ck("Draft tab after the draft: board with Kept rows", (await p.$$("#d-grid tr.special th.rd")).length >= 3 && /Kept/.test(await p.textContent("#d-grid")));
  await p.click('[data-ddv="picks"]'); await p.waitForSelector("#dv table");
  const rows = await p.$$eval("#dv tbody tr", trs => trs.map(t => t.textContent));
  ck("picks in order list: keepers then every pick", rows.length === lg2.picks.length && /Kept/.test(rows[0]), rows.length);
  await p.goto(`http://localhost:8790/index.html#/league/${lid}/league`); await p.waitForSelector(".bindbar");
  ck("old season shows a link to the new one", /This season is over/.test(await p.textContent(".bindbar")));
  ck("no page errors", !errs.length, errs.join(" | "));
  await b.close();
  console.log(`\nPASS ${pass}  FAIL ${fail}`); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
