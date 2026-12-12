// node scripts/calibrate.js > out.json   then paste the result into EQUAL in engine.js (rerun after a big data refresh).
// Equal-share calibration: average team's season lineup total per sport (native points), replaying last year's real weeks
// on simulated drafts, per calendar and lineup format. Output: P[cal][sport][formatKey].
global.window = global; const E = require("../engine.js"); require("../pool-data.js"); require("../weekly-data.js");
const SNAP = window.QuadSnapshot, WK = window.QuadWeekly.w;
const nat = (id, key) => { const a = WK[id]; if (!a) return 0; const i = key - a[0] + 1; return i >= 1 && i < a.length ? a[i] : 0; };
const CONFIGS = [{ fmt: { NFL: "k", NBA: "g3", NHL: "f6", MLB: "pos" } }, { fmt: { NFL: "flex", NBA: "g4", NHL: "f5", MLB: "inf" } }, { fmt: { NFL: "k", NBA: "g3", NHL: "flex", MLB: "pos" } },
  { kickers: false, catcherSlot: false, legacy: "_" }, { kickers: true, catcherSlot: true, legacy: "_kc" }];
const P = {}, n = {};
const cals = process.argv[2] ? process.argv[2].split(",") : ["A", "C", "B"];
for (const cal of cals){
  const pool = E.parseSnapshot(SNAP); E.prepareLeague(pool, SNAP);
  const C = E.CALENDARS[cal], start = Date.parse(C.start + "T12:00:00Z");
  const live = (sp, w) => C.weeks[sp].some(([a, b]) => w >= a && w <= b);
  for (const cfg of CONFIGS) for (const T of [4, 8, 12]) for (const seed of [11, 22]){
    const st = Object.assign({ seed, teams: T, bench: 18, calendar: cal, coaches: false, startWeek: 1 }, cfg); delete st.legacy;
    const teams = E.draftLeague(pool, st, seed);
    const tot = { NFL: 0, NBA: 0, NHL: 0, MLB: 0 };
    for (let w = 1; w <= C.len; w++){
      const key = Math.floor((Math.floor((start + 7 * (w - 1) * 864e5) / 864e5) - 364 - 5) / 7);
      for (const ros of teams) for (const sp of E.SPORTS){ if (!live(sp, w)) continue;
        const ps = ros.filter(p => p.sport === sp && !p.coach && (E.hasK(st) || !E.isK(p)));
        tot[sp] += E.lineupFrom(ps.map(p => ({ p, pts: nat(p.id, key) })), sp, st).fills.reduce((a, f) => a + (f.player ? f.pts : 0), 0); }
    }
    for (const sp of E.SPORTS){ const k = cfg.legacy || cfg.fmt[sp]; ((P[cal] ||= {})[sp] ||= {}); const id = cal + sp + k;
      P[cal][sp][k] = ((P[cal][sp][k] || 0) * (n[id] || 0) + tot[sp] / T) / ((n[id] || 0) + 1); n[id] = (n[id] || 0) + 1; }
    process.stderr.write(`${cal} ${cfg.legacy || JSON.stringify(cfg.fmt)} T${T} s${seed}: ${E.SPORTS.map(sp => sp + " " + Math.round(tot[sp] / T)).join(" ")}\n`);
  }
}
for (const cal in P) for (const sp in P[cal]) for (const k in P[cal][sp]) P[cal][sp][k] = Math.round(P[cal][sp][k]);
console.log(JSON.stringify(P));
