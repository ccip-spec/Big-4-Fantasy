// Bench minimum per sport: simulated drafts leave every team with at least that many bench players in each sport.
global.window = global; const E = require("../engine.js"); require("../pool-data.js");
const SNAP = window.QuadSnapshot, pool = E.parseSnapshot(SNAP); E.prepareLeague(pool, SNAP);
let fails = 0; const ok = (c, m) => { console.log((c ? "✓ " : "✗ ") + m); if (!c) fails++; };
for (const [bench, bmin] of [[18, 3], [16, 4], [20, 2]]){
  const st = { seed: 7, teams: 10, bench, benchMin: bmin, calendar: "A", fmt: E.FMT_DEFAULT, coaches: false, startWeek: 1 };
  const teams = E.draftLeague(pool, st, 7);
  const worst = Math.min(...teams.map(r => { const s = E.rosterState(r, st); return Math.min(...E.SPORTS.map(sp => E.benchOf(sp, s))); }));
  const open = Math.max(...teams.map(r => E.rosterState(r, st).open));
  ok(worst >= bmin && open === 0, `bench ${bench}, min ${bmin}: fewest bench in a sport ${worst}, open starters ${open}`);
}
const st = { teams: 10, bench: 18, benchMin: 9 }; ok(E.benchMinOf(st) === 4, "minimum capped at a quarter of the bench");
console.log(fails ? `${fails} FAILED` : "PASS"); process.exit(fails ? 1 : 0);
