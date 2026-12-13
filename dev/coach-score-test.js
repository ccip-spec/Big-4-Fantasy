// Coach bonus from real results, with ESPN replaced by canned scoreboards and standings.
global.window = global; const E = require("../engine.js"); require("../pool-data.js");
const C = require("../scripts/coaches.js"), SNAP = window.QuadSnapshot; E.prepareLeague(E.parseSnapshot(SNAP), SNAP);
let fails = 0; const ok = (c, m) => { console.log((c ? "✓ " : "✗ ") + m); if (!c) fails++; };
const clubs = SNAP.clubs.NBA, ab = clubs.map(c => c.abbr);
const ev = (a, b, aWin, name, date) => ({ name, date, season: { type: 3 }, competitions: [{ status: { type: { completed: true } }, notes: [{ headline: name }],
  competitors: [{ team: { abbreviation: a }, winner: aWin }, { team: { abbreviation: b }, winner: !aWin }] }] });
const playoffs = ab.slice(0, 16), [A, Bb] = playoffs;
const events = playoffs.slice(2).map((k, i) => ev(k, playoffs[(i + 3) % 16], true, "East First Round - Game 1", "2027-04-20T00:00Z"));
for (let g = 0; g < 3; g++) events.push(ev(A, Bb, true, "NBA Finals - Game " + (g + 1), "2027-06-0" + (g + 3) + "T00:00Z"));
const standings = { children: [{ standings: { entries: ab.map((k, i) => ({ team: { abbreviation: k }, stats: [{ name: "wins", value: 70 - i * 2 }, { name: "losses", value: 12 + i * 2 }] })) } }] };
const get = url => Promise.resolve(url.includes("scoreboard") ? { events } : standings);
(async () => {
  ok(await C.coachResults("NBA", "A", "2027-06-08", clubs, get) === null, "no result while the Finals are 3-0");
  events.push(ev(A, Bb, true, "NBA Finals - Game 4", "2027-06-10T00:00Z"));
  const r = await C.coachResults("NBA", "A", "2027-06-12", clubs, get), B = E.BONUS.coach;
  ok(r && r.week === E.coachPayWeek("NBA", "A"), "paid in the Finals' last league week (" + (r && r.week) + ")");
  ok(r.clubs[A].pts === B.playoffs + B.final + B.title, "champion: playoffs + final + title");
  ok(r.clubs[Bb].pts === B.playoffs + B.final, "runner-up: playoffs + final");
  ok(r.clubs[ab[29]].pts === B.miss + B.bottom3 && r.clubs[ab[20]].pts === B.miss, "worst record: miss + bottom 3; others missing: miss");
  const lg = { holdings: [{ slot: 0, id: "NBA:coach:" + A, until: null }, { slot: 1, id: "NBA:coach:" + ab[29], until: null }] };
  const rows = await C.coachRows(lg, { settings: { coaches: true, calendar: "A", fmt: E.FMT_DEFAULT }, clubs: SNAP.clubs }, "2027-06-12", get);
  const k = E.bonusFor({ calendar: "A", fmt: E.FMT_DEFAULT }).coach;
  ok(rows.length === 2 && rows[0].sport === "HC-NBA" && rows[0].pts === k.playoffs + k.final + k.title && rows[1].pts === k.miss + k.bottom3, "league rows in league points: " + rows.map(x => x.pts).join(", "));
  // MLB in an NFL-to-NFL league: no postseason in the window, paid from standings at the window's end
  const m = await C.coachResults("MLB", "C", "2027-12-01", SNAP.clubs.MLB, () => Promise.resolve({ children: [{ standings: { entries: SNAP.clubs.MLB.map((c, i) => ({ team: { abbreviation: c.abbr }, stats: [{ name: "wins", value: 100 - i }, { name: "losses", value: 62 + i }] })) } }] }));
  ok(m && Object.values(m.clubs).filter(x => x.made).length === E.PLAYOFF_N.MLB && !Object.values(m.clubs).some(x => x.won), "no-playoff calendar: top 12 paid playoffs, no title");
  console.log(fails ? `${fails} FAILED` : "PASS"); process.exit(fails ? 1 : 0);
})();
