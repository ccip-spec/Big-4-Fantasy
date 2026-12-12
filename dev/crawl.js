// Audit crawl: every tab and sub-view in each league state, desktop and phone. Reports page errors, console errors,
// failed requests (other than ESPN images / fonts, which the sandbox blocks), sideways overflow and empty tabs.
process.env.SUPABASE_URL = "http://localhost:8790"; process.env.SUPABASE_SERVICE_KEY = "service";
const { chromium, devices } = require("playwright"), { execSync } = require("child_process");
const { E, rpc } = require("../scripts/lib.js");
const BASE = "http://localhost:8790/index.html", issues = [];
const sql = q => execSync(`psql -h /tmp -p 5433 -U postgres -qAt -c "set search_path = quad; ${q.replace(/"/g, '\\"')}"`).toString().trim();
const anon = async (fn, args) => { const r = await fetch(`http://localhost:8790/rest/v1/rpc/${fn}`, { method: "POST", headers: { "content-type": "application/json", apikey: "anon" }, body: JSON.stringify(args) }); const j = await r.json(); if (!r.ok) throw new Error(j.message); return j; };
(async () => {
  const b = await chromium.launch();
  const mk = async (name, startMs, extra = {}) => { const st = Object.assign({ seed: 7, teams: 4, bench: 16, benchCap: 5, calendar: "A", fmt: Object.assign({}, E.FMT_DEFAULT), coaches: true, coachMode: "earned", startWeek: 1, tx: { mode: "both", waivers: true, trades: true, waiver: "faab", faab: 100 } }, extra);
    const r = await anon("create_league", { p_name: name, p_settings: st, p_plan: E.draftPlan(st, st.seed).map(x => x.t), p_clock: 4, p_pause: false, p_start: new Date(startMs).toISOString() }); return Object.assign(r, { st }); };
  const pre = await mk("Crawl pre", Date.now() + 864e5), mid = await mk("Crawl mid", Date.now() - 6e4), done = await mk("Crawl done", Date.now() - 6e4, { calendar: "C", ltype: "keepers", keepers: 3, pickTrades: true, nextSeason: "2027", nextOrder: "inverse" });
  const { run } = require("../scripts/autopick.js");
  for (const c of mid.teams.map(t => t.code)) await anon("set_team", { p_code: c, p_name: null, p_auto: "full", p_queue: null, p_watch: null });
  await run((await rpc("job_leagues")).filter(l => l.id === mid.league_id));          // a few picks in
  for (const c of mid.teams.map(t => t.code)) await anon("set_team", { p_code: c, p_name: null, p_auto: "off", p_queue: null, p_watch: null });
  for (const c of done.teams.map(t => t.code)) await anon("set_team", { p_code: c, p_name: null, p_auto: "full", p_queue: null, p_watch: null });
  const total = E.draftPlan(done.st, 7).length; for (let i = 0; i < 40 && +sql(`select count(*) from picks where league_id='${done.league_id}'`) < total + 4; i++) await run((await rpc("job_leagues")).filter(l => l.id === done.league_id));
  const visits = [];
  for (const [L, who] of [[pre, "team"], [pre, "commish"], [mid, "team"], [mid, "commish"], [done, "team"], [done, "commish"]]) visits.push({ L, code: who === "team" ? L.teams[0].code : L.commish_code, who });
  for (const dev of [{ name: "desktop", opts: { viewport: { width: 1280, height: 900 } } }, { name: "phone", opts: devices["iPhone 13"] }]){
    for (const v of visits){
      const ctx = await b.newContext(dev.opts), p = await ctx.newPage(), tag = `${dev.name} ${v.L.st ? "" : ""}${v.L.league_id.slice(0, 4)}/${v.who}`;
      p.on("pageerror", e => issues.push(`${tag} PAGEERROR ${e.message}`));
      p.on("console", m => { if (m.type() === "error" && !/espncdn|fonts|ERR_TUNNEL|403|Failed to load resource/.test(m.text())) issues.push(`${tag} CONSOLE ${m.text().slice(0, 160)}`); });
      p.on("requestfailed", r => { if (!/espncdn|fonts\.g|espn\.com/.test(r.url())) issues.push(`${tag} REQFAIL ${r.url().slice(0, 120)}`); });
      p.on("dialog", d => d.dismiss());
      await p.goto(BASE + "#/join/" + v.code); await p.waitForSelector("nav.tabs, #bottomnav", { state: "attached" });
      await p.waitForTimeout(800);
      const tabs = await p.$$eval("nav.tabs [data-tab]", bs => bs.map(x => x.dataset.tab));
      for (const t of tabs.concat(["account"])){
        await p.goto(BASE + `#/league/${v.L.league_id}/${t}`); await p.waitForTimeout(700);
        const txt = (await p.textContent("#tab").catch(() => "")) || ""; if (txt.trim().length < 10) issues.push(`${tag} EMPTY tab ${t}`);
        const w = await p.evaluate(() => [document.documentElement.scrollWidth, innerWidth]); if (w[0] > w[1] + 1) issues.push(`${tag} OVERFLOW tab ${t} ${w}`);
        for (const sel of ["[data-lv]", "[data-dv]", "[data-ts]"]){ const n = (await p.$$(sel)).length;
          for (let i = 0; i < n; i++){ const el = (await p.$$(sel))[i]; if (!el || !(await el.isVisible())) continue; await el.click().catch(() => {}); await p.waitForTimeout(300);
            const w2 = await p.evaluate(() => [document.documentElement.scrollWidth, innerWidth]); if (w2[0] > w2[1] + 1) issues.push(`${tag} OVERFLOW ${t} ${sel}#${i} ${w2}`); } }
        const card = await p.$("#tab [data-card]"); if (card && await card.isVisible()){ await card.click().catch(() => {}); await p.waitForTimeout(500);
          for (const ct of ["weeks", "log", "news", "overview"]){ const b2 = await p.$(`[data-ctab="${ct}"]`); if (b2){ await b2.click().catch(() => {}); await p.waitForTimeout(600); } }
          await p.keyboard.press("Escape"); }
      }
      await ctx.close();
    }
  }
  // outside a league
  const ctx = await b.newContext({ viewport: { width: 1280, height: 900 } }), p = await ctx.newPage(); p.on("pageerror", e => issues.push(`site PAGEERROR ${e.message}`));
  for (const h of ["#/", "#/players", "#/create", "#/mock/new", "#/admin"]){ await p.goto(BASE + h); await p.waitForTimeout(900); }
  await p.goto(BASE + "#/mock/new"); await p.waitForSelector("#c-go"); await p.click("#c-go"); await p.waitForSelector("nav.tabs"); await p.waitForTimeout(1500);
  for (const t of await p.$$eval("nav.tabs [data-tab]", bs => bs.map(x => x.dataset.tab))){ await p.click(`nav.tabs [data-tab="${t}"]`); await p.waitForTimeout(600); }
  console.log([...new Set(issues)].join("\n") || "NO ISSUES"); await b.close();
})().catch(e => { console.error(e); process.exit(1); });
