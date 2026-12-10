// Free coach picks: filling a lineup earns a coach pick that doesn't stop the snake; first to fill picks first.
process.env.SUPABASE_URL = "http://localhost:8790"; process.env.SUPABASE_SERVICE_KEY = "service";
const { E, rpc, leagueModel, choosePick, clockOf } = require("../scripts/lib.js");
const anon = async (fn, a) => { const r = await fetch(`http://localhost:8790/rest/v1/rpc/${fn}`, { method: "POST", headers: { "content-type": "application/json", apikey: "dev" }, body: JSON.stringify(a) }); const j = await r.json(); if (!r.ok) throw new Error(j.message); return j; };
let pass = 0, fail = 0; const ck = (n, ok, info) => { ok ? pass++ : fail++; console.log(`${ok ? "✓" : "✗"} ${n}${ok ? "" : "  [" + info + "]"}`); };
(async () => {
  const st = { seed: 99, teams: 2, bench: 16, calendar: "A", catcherSlot: true, kickers: false, coaches: true, coachEarned: true, startWeek: 1, transactions: false, tx: { mode: "none" } };
  const L = await anon("create_league", { p_name: "Coach test", p_settings: st, p_plan: E.draftPlan(st, st.seed).map(x => x.t), p_clock: 12, p_pause: false, p_start: new Date(Date.now() - 60e3).toISOString() });
  const cc = L.commish_code, code = s => L.teams[s].code;
  const lg = async () => (await rpc("job_leagues")).find(l => l.id === L.league_id);
  // commissioner drafts best-available for whoever is up until someone completes a lineup
  let g, earned = null;
  for (let i = 0; i < 200 && !earned; i++){
    g = await lg(); const M = leagueModel(g), sl = clockOf(g, M);
    const p = choosePick(M, g.picks, [], true, sl), mine = g.picks.filter(x => x.slot === sl.t && x.kind === "player").map(x => M.byId.get(x.id));
    const c = E.completesLineup(mine, p, M.settings);
    await anon("commish_pick", { p_code: cc, p_player: p.id, p_n: g.picks.filter(x => x.kind === "player").length, p_completes: c });
    if (c) earned = { slot: sl.t, sport: c };
  }
  g = await lg();
  ck("filling a lineup puts a coach pick in line", g.owed.length === 1 && g.owed[0].slot === earned.slot && g.owed[0].sport === earned.sport, JSON.stringify(g.owed));
  const M = leagueModel(g), next = clockOf(g, M);
  const before = g.picks.length;
  const p = choosePick(M, g.picks, [], true, next);
  await anon("commish_pick", { p_code: cc, p_player: p.id, p_n: g.picks.filter(x => x.kind === "player").length, p_completes: null });
  ck("the snake keeps going while the coach pick is owed", (await lg()).picks.length === before + 1);
  const other = 1 - earned.slot, coach = M.coaches.find(c => c.sport === earned.sport);
  ck("a team with no coach pick owed can't take one", await anon("make_coach_pick", { p_code: code(other), p_coach: coach.id }).then(() => false, e => /No .* coach pick owed/.test(e.message)));
  await anon("make_coach_pick", { p_code: code(earned.slot), p_coach: coach.id });
  g = await lg();
  ck("the owed team takes its coach as a free pick", g.owed.length === 0 && g.picks.some(x => x.kind === "coach" && x.slot === earned.slot && x.id === coach.id));
  const st2 = await anon("league_state", { p_league: L.league_id });
  ck("taking the coach didn't restart the pick clock", +new Date(st2.league.clock_from) <= Date.now() && st2.picks.slice(-1)[0].kind === "coach");
  ck("league_rev changes when something happens", await (async () => { const a = await anon("league_rev", { p_league: L.league_id }); await anon("set_team", { p_code: code(0), p_name: "Renamed", p_auto: null, p_queue: null, p_watch: null }); return a !== await anon("league_rev", { p_league: L.league_id }); })());
  console.log(`PASS ${pass} FAIL ${fail}`);
})().catch(e => { console.error(e); process.exit(1); });
