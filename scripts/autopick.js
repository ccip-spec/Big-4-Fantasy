/* Draft clock job (every 10 minutes). For each running draft, while the team on the clock
   should pick now, make its pick:
   - auto "full": right away, its queue first, then the board's best fit for its roster;
   - auto "queue": right away if a queued player is still there, else wait for the clock;
   - clock ran out (any team): its queue first, then the board's best fit. */
const { E, C, rpc, ready, leagueModel, choosePick, clockOf, coachLine, snakeCount } = require("./lib.js");
async function run(leagues){
  let made = 0;
  for (const lg of leagues){
    if (lg.paused || Date.now() < +new Date(lg.draft_start)) continue;
    if (lg.settings.seed === undefined) continue;
    lg.owed = lg.owed || [];
    let from = lg.picks.length ? +new Date(lg.clock_from) : Math.max(+new Date(lg.clock_from), +new Date(lg.draft_start));
    for (let guard = 0; guard < 160; guard++){
      const M = leagueModel(lg);
      // free coach picks first: the first team in each sport's line, if it's on full auto or its coach clock ran out
      let didCoach = false;
      for (const o of coachLine(lg)){
        const team = lg.teams[o.slot] || {}, due = +C.deadline(new Date(o.at), +lg.clock_hours, lg.pause_overnight);
        if (team.auto !== "full" && Date.now() < due) continue;
        const c = choosePick(M, lg.picks, [], true, { t: o.slot, phase: "C", sport: o.sport });
        if (!c) continue;
        try { await rpc("job_coach_pick", { p_league: lg.id, p_slot: o.slot, p_coach: c.id }); }
        catch(e){ console.log(lg.id, "coach pick failed:", e.message); continue; }
        console.log(`${lg.name}: team ${o.slot + 1} takes ${o.sport} coach ${c.name}`);
        lg.picks.push({ n: lg.picks.length, slot: o.slot, id: c.id, kind: "coach" });
        lg.owed = lg.owed.filter(x => !(x.slot === o.slot && x.sport === o.sport)); made++; didCoach = true;
      }
      const sl = clockOf(lg, M); if (!sl){ if (didCoach) continue; break; }
      const team = lg.teams[sl.t] || {};
      const expired = Date.now() >= +C.deadline(new Date(from), +lg.clock_hours, lg.pause_overnight);
      const p = expired || team.auto === "full" ? choosePick(M, lg.picks, team.queue, true, sl) : team.auto === "queue" ? choosePick(M, lg.picks, team.queue, false, sl) : null;
      if (!p){ if (didCoach) continue; break; }
      const mine = lg.picks.filter(x => x.slot === sl.t && ["player", "keeper"].includes(x.kind || "player")).map(x => M.byId.get(x.id)).filter(Boolean);
      const completes = p.coach ? null : E.completesLineup(mine, p, M.settings);
      try { await rpc("job_auto_pick", { p_league: lg.id, p_player: p.id, p_n: snakeCount(lg), p_completes: completes }); }
      catch(e){ console.log(lg.id, "pick failed:", e.message); break; }
      console.log(`${lg.name}: pick ${snakeCount(lg) + 1}, team ${sl.t + 1} ${expired ? "(clock ran out)" : "(auto " + team.auto + ")"}: ${p.name}`);
      lg.picks.push({ n: lg.picks.length, slot: sl.t, id: p.id, kind: p.coach ? "coach" : "player" });
      if (completes && E.coachMode(lg.settings) === "earned" && !lg.owed.some(x => x.slot === sl.t && x.sport === completes))
        lg.owed.push({ slot: sl.t, sport: completes, n: lg.picks.length - 1, at: new Date().toISOString() });
      for (const t of lg.teams) t.queue = (t.queue || []).filter(id => id !== p.id);
      from = Date.now(); made++;
    }
  }
  return made;
}
module.exports = { run };
if (require.main === module){
  if (!ready()){ console.log("SUPABASE_URL / SUPABASE_SERVICE_KEY not set; nothing to do."); process.exit(0); }
  rpc("job_leagues").then(run).then(n => console.log(`draft clock: ${n} pick${n === 1 ? "" : "s"} made`)).catch(e => { console.error(e); process.exit(1); });
}
