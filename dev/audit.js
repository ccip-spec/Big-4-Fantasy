// Balance audit: each sport's share of the spread between teams in simulated leagues. node dev/audit.js [N] [cal]
const fs = require("fs"), path = require("path"), E = require("../engine.js");
global.window = {}; eval(fs.readFileSync(path.join(__dirname, "../pool-data.js"), "utf8"));
const pool = E.parseSnapshot(window.QuadSnapshot); E.prepareLeague(pool, window.QuadSnapshot);
const N = +process.argv[2] || 40, cal = process.argv[3] || "A", avg = a => a.reduce((x, y) => x + y, 0) / a.length;
const st = { seed: 12345, teams: 12, calendar: cal, catcherSlot: true, kickers: false, coaches: false, bench: 18 };
const v = { NFL: 0, NBA: 0, NHL: 0, MLB: 0 };
for (let L = 0; L < N; L++){
  const teams = E.draftLeague(pool, st, E.hash3(st.seed, 900 + L, 77));
  for (const sp of E.SPORTS){ const tot = teams.map(tm => E.equalize(E.annualRaw(tm, sp, 11000 + L, st), sp, st)), m = avg(tot); v[sp] += avg(tot.map(x => (x - m) ** 2)) / N; }
}
const T = Object.values(v).reduce((a, b) => a + b, 0);
console.log(`cal ${cal} (${N} leagues): ` + E.SPORTS.map(sp => `${sp} ${(100 * v[sp] / T).toFixed(1)}%`).join("  "));
