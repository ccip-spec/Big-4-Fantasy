/* Pick clock. A pick's clock starts when the previous pick is made (or the draft opens,
   or the commissioner un-pauses). With "pause overnight" on, the clock does not run
   from midnight to 8am Eastern, so nobody loses a pick while asleep. Shared by the site
   and the auto-pick job so both agree on the deadline to the minute. */
(function(root){
  const NIGHT_START = 0, NIGHT_END = 8, STEP = 60e3;            // hours ET; 1-minute steps
  const fmt = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", hourCycle: "h23" });
  const etHour = t => +fmt.format(new Date(t)) % 24;
  const asleep = t => { const h = etHour(t); return h >= NIGHT_START && h < NIGHT_END; };
  // Deadline for a clock that started at `from` and runs `hours` of awake time.
  function deadline(from, hours, pauseOvernight){
    let t = +new Date(from), left = hours * 3600e3;
    if (!pauseOvernight) return new Date(t + left);
    let guard = 0;
    while (left > 0 && guard++ < 60 * 24 * 14){
      if (asleep(t)){ t += STEP; continue; }
      const d = Math.min(STEP, left); t += d; left -= d;
    }
    return new Date(t);
  }
  const api = { deadline, asleep };
  if (typeof module !== "undefined") module.exports = api; else root.QuadClock = api;
})(typeof window !== "undefined" ? window : globalThis);
