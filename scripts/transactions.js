/* Waivers and trades job (every 10 minutes, after the draft clock).
   Timing (see weeks.js): NBA, NHL and MLB weeks run Monday-Sunday; NFL weeks Tuesday-Monday.
   - A waiver claim is decided at the add player's next week boundary after it was made;
     every claim made before that boundary competes together. FAAB leagues: highest bid
     wins, ties to the team lower in the standings. Inverse-standings leagues: the team
     lower in the standings wins.
   - The swap itself happens at the later of the two players' next boundaries: the dropped
     player plays out his week, and the added player counts from his sport's next full week.
   - An accepted trade moves each player at his own sport's next boundary after acceptance.
   A move is refused if it would leave a team unable to fill a starting slot. */
const { E, W, rpc, ready, leagueModel, draftDone } = require("./lib.js");
const sportOf = id => id.split(":")[0];
function standingsWorstFirst(lg){
  const tot = new Map(lg.teams.map(t => [t.slot, 0]));
  for (const s of lg.scores) tot.set(s.slot, (tot.get(s.slot) || 0) + +s.pts);
  return [...tot.keys()].sort((a, b) => tot.get(a) - tot.get(b) || b - a);       // worst first; tie: later draft slot first
}
// every starting slot still fillable, and no sport over the league's bench limit
function rosterOk(M, ids){ const ps = ids.map(id => M.byId.get(id)).filter(Boolean), st = E.rosterState(ps, M.settings), cap = E.benchCapOf(M.settings);
  return st.required === 0 && (!cap || E.SPORTS.every(sp => E.benchOf(sp, st) <= cap)); }
async function run(leagues, now = Date.now()){
  let moves = 0;
  for (const lg of leagues){
    const tx = lg.settings.tx || { mode: "none" };
    if (tx.mode === "none") continue;
    const M = leagueModel(lg); if (!draftDone(lg, M)) continue;        // draft still running
    const ops = [], hold = lg.holdings.map(h => Object.assign({}, h));
    const pendingOut = new Set(hold.filter(h => h.until !== null).map(h => h.id));
    const owner = id => { const h = hold.find(x => x.id === id && x.until === null); return h ? h.slot : null; };
    const busy = id => hold.some(h => h.id === id && (h.until === null || +new Date(h.until) > now));
    // a team's roster once every decided move has happened (arrivals in, departures out)
    const rosterIds = slot => hold.filter(h => h.slot === slot && h.until === null).map(h => h.id);
    const order = standingsWorstFirst(lg), pri = slot => order.indexOf(slot);
    const maxRoster = slot => lg.picks.filter(p => p.slot === slot && ["player", "keeper"].includes(p.kind || "player")).length;   // roster size = what the team drafted
    // ---- waivers ----
    const due = lg.claims.filter(c => now >= W.nextBoundary(sportOf(c.add), +new Date(c.at)));
    if (due.length && (tx.mode === "waivers" || tx.mode === "both")){
      const faab = tx.waiver === "faab", budget = new Map(lg.teams.map(t => [t.slot, t.faab]));
      due.sort((a, b) => faab ? (b.bid - a.bid || pri(a.slot) - pri(b.slot) || a.id - b.id) : (pri(a.slot) - pri(b.slot) || a.id - b.id));
      const won = new Map();                 // add id -> winning claim
      for (const c of due){
        const add = M.byId.get(c.add), fail = note => ops.push({ op: "claim", cid: c.id, status: "failed", note });
        if (!add){ fail("player not in the pool"); continue; }
        if (won.has(c.add)){ const w = won.get(c.add); ops.push({ op: "claim", cid: c.id, status: "lost", note: faab ? `outbid ($${w.bid})` : "a team lower in the standings claimed him" }); continue; }
        if (busy(c.add)){ fail("he was no longer available"); continue; }
        const addOnly = !c.drop;            // add into an open roster spot, nobody dropped
        if (!addOnly && (owner(c.drop) !== c.slot || pendingOut.has(c.drop))){ fail("you no longer held the player you were dropping"); continue; }
        if (addOnly && rosterIds(c.slot).filter(id => !id.includes(":coach:")).length >= maxRoster(c.slot)){ fail("your roster was full"); continue; }
        if (faab && c.bid > budget.get(c.slot)){ fail("not enough FAAB left"); continue; }
        const at = W.execTime(addOnly ? [sportOf(c.add)] : [sportOf(c.add), sportOf(c.drop)], +new Date(c.at));
        if (!rosterOk(M, rosterIds(c.slot).filter(id => id !== c.drop).concat([c.add]))){ fail("that swap would leave an open starting slot or go over a bench limit"); continue; }
        won.set(c.add, c); if (!addOnly) pendingOut.add(c.drop);
        const iso = new Date(at).toISOString();
        if (!addOnly) ops.push({ op: "end", slot: c.slot, id: c.drop, at: iso });
        ops.push({ op: "start", slot: c.slot, id: c.add, at: iso, how: "waiver" });
        if (faab && c.bid > 0){ ops.push({ op: "faab", slot: c.slot, spend: c.bid }); budget.set(c.slot, budget.get(c.slot) - c.bid); }
        ops.push({ op: "claim", cid: c.id, status: "won", note: faab ? `$${c.bid}` : "", exec_at: iso });
        if (!addOnly) hold.find(h => h.id === c.drop && h.until === null).until = iso;
        hold.push({ slot: c.slot, id: c.add, since: iso, until: null });
        moves++;
      }
    }
    // ---- trades ----
    if (tx.mode === "trades" || tx.mode === "both") for (const t of lg.trades){
      const fail = note => ops.push({ op: "trade", tid: t.id, status: "failed", note });
      // draft picks changed hands when the trade was accepted; only players move here
      const give = t.give.filter(id => !id.startsWith("PICK:")), get = t.get.filter(id => !id.startsWith("PICK:"));
      if (!give.every(id => owner(id) === t.from && !pendingOut.has(id)) || !get.every(id => owner(id) === t.to && !pendingOut.has(id))){ fail("a player in it had already moved"); continue; }
      const a = rosterIds(t.from), b = rosterIds(t.to), na = a.filter(id => !give.includes(id)).concat(get), nb = b.filter(id => !get.includes(id)).concat(give);
      const size = ids => ids.filter(id => !id.includes(":coach:")).length;
      if ((get.length > give.length && size(na) > maxRoster(t.from)) || (give.length > get.length && size(nb) > maxRoster(t.to))){ fail("a team didn't have roster room"); continue; }
      if (!rosterOk(M, na) || !rosterOk(M, nb)){ fail("a team would have an open starting slot or go over a bench limit"); continue; }
      for (const [ids, from, to] of [[give, t.from, t.to], [get, t.to, t.from]]) for (const id of ids){
        const iso = new Date(W.nextBoundary(sportOf(id), +new Date(t.decided))).toISOString();
        ops.push({ op: "end", slot: from, id, at: iso }, { op: "start", slot: to, id, at: iso, how: "trade" });
        hold.find(h => h.id === id && h.until === null).until = iso; hold.push({ slot: to, id, since: iso, until: null }); pendingOut.add(id);
      }
      ops.push({ op: "trade", tid: t.id, status: "done", note: "" }); moves++;
    }
    if (ops.length){
      try { await rpc("job_apply", { p_league: lg.id, p_ops: ops }); console.log(`${lg.name}: ${ops.length} ops applied`); }
      catch(e){ console.log(`${lg.name}: transactions failed: ${e.message}`); }
    }
  }
  return moves;
}
module.exports = { run };
if (require.main === module){
  if (!ready()){ console.log("SUPABASE_URL / SUPABASE_SERVICE_KEY not set; nothing to do."); process.exit(0); }
  rpc("job_leagues").then(l => run(l)).then(n => console.log(`transactions: ${n} move${n === 1 ? "" : "s"}`)).catch(e => { console.error(e); process.exit(1); });
}
