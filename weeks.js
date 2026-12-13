/* League weeks and transaction timing, shared by the site and the jobs.
   NBA, NHL and MLB weeks run Monday through Sunday; NFL weeks run Tuesday through Monday
   (Thursday night to Monday night). League week w is the Monday-Sunday week w plus the
   NFL week that starts the next day. Every date is a US Eastern calendar date.
   Roster moves happen exactly at a week boundary (00:00 Eastern on a Monday for NBA,
   NHL and MLB; on a Tuesday for NFL). A player counts for a team in a sport-week only
   if the team held him for the whole week. */
(function(root){
  const TZ = "America/New_York", DAY = 864e5;
  const dfmt = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" });
  const hfmt = new Intl.DateTimeFormat("en-US", { timeZone: TZ, hour: "numeric", hourCycle: "h23" });
  const etDate = t => dfmt.format(new Date(t));                       // "2027-01-04"
  const addDays = (ds, n) => new Date(Date.parse(ds + "T12:00:00Z") + n * DAY).toISOString().slice(0, 10);
  const dow = ds => new Date(ds + "T12:00:00Z").getUTCDay();          // 0 Sun .. 6 Sat
  // 00:00 Eastern at the start of a date, as epoch ms (handles EST/EDT)
  function etMidnight(ds){
    const [y, m, d] = ds.split("-").map(Number);
    for (const h of [5, 4, 6, 3]){ const t = Date.UTC(y, m - 1, d, h); if (etDate(t) === ds && +hfmt.format(new Date(t)) % 24 === 0) return t; }
    return Date.UTC(y, m - 1, d, 5);
  }
  const BOUNDARY_DOW = { NFL: 2, NBA: 1, NHL: 1, MLB: 1 };            // Tuesday / Monday
  // First week boundary for a sport strictly after time t.
  function nextBoundary(sport, t){
    let ds = addDays(etDate(t), 1);
    while (dow(ds) !== BOUNDARY_DOW[sport]) ds = addDays(ds, 1);
    return etMidnight(ds);
  }
  // A transaction that drops one player and adds another takes effect at the later of the
  // two sports' next boundaries.
  const execTime = (sports, t) => Math.max(...sports.map(sp => nextBoundary(sp, t)));
  // Monday that starts league week 1 (calendar start dates are Tuesdays).
  const monday1 = cal => addDays(cal.start, -1);
  function weekWindow(cal, sport, w){
    const mon = addDays(monday1(cal), 7 * (w - 1)), from = sport === "NFL" ? addDays(mon, 1) : mon;
    return { from, to: addDays(from, 6), start: etMidnight(from), end: etMidnight(addDays(from, 7)) };
  }
  function weekOf(cal, sport, ds){
    const off = sport === "NFL" ? 1 : 0, n = Math.round((Date.parse(ds + "T12:00:00Z") - Date.parse(monday1(cal) + "T12:00:00Z")) / DAY) - off;
    return Math.floor(n / 7) + 1;
  }
  // The dates a calendar counts. The calendar-year option counts exactly its year (the year it starts into).
  const bounds = (cal, calName) => { if (calName !== "A") return { from: monday1(cal), to: addDays(monday1(cal), 7 * cal.len) };
    const y = addDays(cal.start, 14).slice(0, 4); return { from: y + "-01-01", to: y + "-12-31" }; };
  // Did team `slot` hold player `id` for the whole window [start, end)?
  const heldAll = (holdings, slot, id, start, end) => holdings.some(h => h.slot === slot && h.id === id &&
    (h.since === null || +new Date(h.since) <= start) && (h.until === null || +new Date(h.until) >= end));
  const api = { etDate, addDays, etMidnight, nextBoundary, execTime, weekWindow, weekOf, bounds, heldAll };
  if (typeof module !== "undefined") module.exports = api; else root.QuadWeeks = api;
})(typeof window !== "undefined" ? window : globalThis);
