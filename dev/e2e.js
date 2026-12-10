// End-to-end test against the local stand-in: commissioner + two teams in separate browsers, plus the auto-pick job.
const { chromium } = require("playwright"), { execSync } = require("child_process");
const BASE = "http://localhost:8790/index.html"; let pass = 0, fail = 0;
const ck = (name, ok, info) => { ok ? pass++ : fail++; console.log(`${ok ? "✓" : "✗"} ${name}${info !== undefined && !ok ? "  [" + info + "]" : ""}`); };
const job = () => execSync("node ../scripts/tick.js", { env: Object.assign({}, process.env, { SUPABASE_URL: "http://localhost:8790", SUPABASE_SERVICE_KEY: "service" }) }).toString();
const sql = q => execSync(`psql -h /tmp -p 5433 -U postgres -qAt -c "set search_path = quad; ${q}"`).toString().trim();
(async () => {
  const b = await chromium.launch(), errs = [];
  const ctx = async () => { const c = await b.newContext({ viewport: { width: 1280, height: 900 } }); const p = await c.newPage(); p.on("pageerror", e => errs.push(e.message)); return p; };
  const cm = await ctx();
  await cm.goto(BASE + "#/create"); await cm.waitForSelector("#c-go");
  await cm.fill("#c-name", "Test League"); await cm.fill("#c-teams", "4"); await cm.check("#c-coaches"); await cm.selectOption("#c-tx", "both"); await cm.selectOption("#c-wv", "faab"); await cm.fill("#c-faab", "200"); await cm.selectOption("#c-clock", "1");
  const past = new Date(Date.now() - 5 * 60e3); const loc = new Date(past - past.getTimezoneOffset() * 60e3).toISOString().slice(0, 16);
  await cm.fill("#c-start", loc); await cm.uncheck("#c-night");
  ck("create shows pick count and moves", /62 rounds × 4 teams = 248 picks.*FAAB bid \(\$200 each\) and trades/.test(await cm.textContent("#c-note")), await cm.textContent("#c-note"));
  await cm.click("#c-go"); await cm.waitForSelector(".codes tbody tr");
  const codes = await cm.$$eval(".codes tbody tr", rs => rs.map(r => r.children[2].textContent.trim()));
  ck("commissioner sees 4 team codes", codes.length === 4 && codes.every(c => /^[A-Z2-9]{8}$/.test(c)), codes.join(","));
  const lid = (await cm.evaluate(() => location.hash)).split("/")[2];
  // team 1 joins and picks
  const t1 = await ctx(); await t1.goto(BASE + "#/join/" + codes[0]); await t1.waitForSelector("#clock");
  ck("team 1 lands on draft tab, on the clock", /On the clock/.test(await t1.textContent("#clock")) && (await t1.textContent("#clock")).includes("Team 1"), await t1.textContent("#clock"));
  ck("countdown shows", /\d+:\d\d|\dh/.test(await t1.textContent("#clock-t")), await t1.textContent("#clock-t"));
  const recName = await t1.$eval(".rec .big", e => e.childNodes[0].textContent.trim());
  await t1.click(".rec button.primary"); await t1.waitForTimeout(600);
  ck("team 1 drafts the recommendation", sql(`select player_id from picks where league_id='${lid}' and n=0`).endsWith(":" + recName), recName);
  ck("team 1 is no longer on the clock", !(await t1.$(".rec")), "rec still shown");
  // team 2 queues two players and turns auto-pick on
  const t2 = await ctx(); await t2.goto(BASE + "#/join/" + codes[1]); await t2.waitForSelector("#d-board");
  const qIds = await t2.$$eval("#d-board [data-q]", bs => bs.slice(3, 5).map(b => b.dataset.q));
  for (const id of qIds){ await t2.click(`#d-board [data-q="${id}"]`); await t2.waitForTimeout(400); }
  const qn = await t2.$$eval(".panel h3", hs => (hs.find(h => /^Queue/.test(h.textContent)) || {}).textContent);
  ck("queue holds two players", /Queue\s*2/.test(qn) && sql(`select array_length(queue,1) from teams where league_id='${lid}' and slot=1`) === "2", qn);
  await t2.click(`#d-board [data-w]`); await t2.waitForTimeout(400);
  ck("watchlist holds a player", (await t2.$$eval(".panel h3", hs => hs.filter(h => /Watchlist/.test(h.textContent)).map(h => h.textContent)))[0].includes("1"));
  await t2.selectOption("#q-auto", "queue"); await t2.waitForTimeout(400);
  ck("queue auto saved", sql(`select auto from teams where league_id='${lid}' and slot=1`) === "queue");
  // team 2 can't pick out of turn: no Draft buttons; it's actually team 2's turn now, so check team 1 instead
  ck("team 1 has no draft buttons off the clock", (await t1.$$("#d-board [data-pick]")).length === 0);
  // job: team 2 is on the clock with auto-pick -> takes its first queued player; team 3's clock hasn't run out -> stops
  let out = job();
  ck("queue auto takes team 2's first queued player", sql(`select player_id from picks where league_id='${lid}' and n=1`) === qIds[0], out);
  ck("job stops at team 3 (clock running)", sql(`select count(*) from picks where league_id='${lid}'`) === "2", out);
  // clock runs out for team 3
  sql(`update leagues set clock_from = now() - interval '2 hours' where id='${lid}'`);
  out = job();
  ck("expired clock -> auto-pick for team 3", sql(`select auto from picks where league_id='${lid}' and n=2`) === "t", out);
  // team 4 on full auto: an open browser makes its pick without waiting for the job
  sql(`update teams set auto = 'full' where league_id='${lid}' and slot=3`);
  await t1.reload(); await t1.waitForTimeout(4000);
  ck("full auto: a member's browser makes the pick", sql(`select count(*) || ':' || bool_and(auto) from picks where league_id='${lid}' and n = 3`) === "1:true", sql(`select count(*) from picks where league_id='${lid}'`));
  sql(`update teams set auto = 'off' where league_id='${lid}' and slot=3`);
  // round 2 snake: team 4 picks again (n=4); commissioner picks for it, then undoes it
  await cm.goto(BASE + `#/league/${lid}/draft`); await cm.waitForSelector("#clock"); await cm.waitForTimeout(500);
  const cnt = () => +sql(`select count(*) from picks where league_id='${lid}'`), c0 = cnt();
  ck("commissioner sees pick-for card", /Commissioner: pick for Team \d/.test(await cm.textContent(".rec")), await cm.textContent(".rec"));
  await cm.click(".rec button.primary"); await cm.waitForTimeout(600);
  ck("commissioner pick recorded", cnt() === c0 + 1, cnt());
  await cm.goto(BASE + `#/league/${lid}/league`); await cm.waitForSelector("#cm-undo");
  cm.once("dialog", d => d.accept()); await cm.click("#cm-undo"); await cm.waitForTimeout(600);
  ck("undo removes last pick", cnt() === c0 && +sql(`select count(*) from holdings where league_id='${lid}'`) === c0, cnt());
  await cm.click("#cm-pause"); await cm.waitForTimeout(600);
  ck("pause saved", sql(`select paused from leagues where id='${lid}'`) === "t");
  await cm.waitForSelector("#cm-pause"); await cm.click("#cm-pause"); await cm.waitForTimeout(600);
  ck("resume saved", sql(`select paused from leagues where id='${lid}'`) === "f");
  // prospect from team 1
  await t1.goto(BASE + `#/league/${lid}/draft`); await t1.waitForSelector("#w-panel"); await t1.click("#w-panel summary");
  await t1.selectOption("#w-sport", "NFL"); await t1.fill("#w-name", "Jeremiah Smith"); await t1.click("#w-find"); await t1.waitForSelector("#w-add", { timeout: 20000 });
  ck("ESPN lookup finds the Ohio State receiver", /Ohio State/.test(await t1.textContent("#w-found")) && await t1.$eval("#w-pos", e => e.value) === "WR", await t1.textContent("#w-found"));
  await t1.click("#w-add"); await t1.waitForTimeout(900);
  ck("prospect saved with his ESPN id", sql(`select player->>'espn' from writeins where league_id='${lid}'`) === "5079720");
  await t1.fill("#d-search", "jeremiah smith"); await t1.waitForTimeout(300);
  ck("prospect appears on everyone's board", (await t1.textContent("#d-board")).includes("Jeremiah Smith"));
  // run the rest of the draft through auto-pick
  sql(`update teams set auto = 'full' where league_id='${lid}'`);
  for (let i = 0; i < 8; i++) job();
  ck("full draft completes via auto-pick", sql(`select count(*) from picks where league_id='${lid}'`) === "248", sql(`select count(*) from picks where league_id='${lid}'`));
  const coachRows = sql(`select c.slot, c.player_id, c.n, e.n from picks c join picks e on e.league_id = c.league_id and e.slot = c.slot and e.earns = split_part(c.player_id, ':', 1) where c.league_id='${lid}' and c.kind = 'coach'`).split("\n");
  ck("each team drafted one coach per sport, each after filling that lineup", coachRows.length === 16 && coachRows.every(r => { const [, , cn, en] = r.split("|"); return +cn > +en; }), coachRows.length);
  const firstNBA = sql(`select slot from picks where league_id='${lid}' and earns = 'NBA' order by n limit 1`), firstNBAcoach = sql(`select slot from picks where league_id='${lid}' and kind='coach' and player_id like 'NBA:%' order by n limit 1`);
  ck("first team to fill the NBA lineup picks the first NBA coach", firstNBA === firstNBAcoach, firstNBA + " vs " + firstNBAcoach);
  await t1.reload(); await t1.waitForSelector("#clock"); await t1.waitForTimeout(800);
  ck("draft complete state", /Draft complete/.test(await t1.textContent("#clock")), await t1.textContent("#clock"));
  const legalAll = await t1.evaluate(() => true);
  // every roster fills every starting slot
  const rosters = sql(`select slot, string_agg(player_id, '|' order by n) from picks where league_id='${lid}' and kind = 'player' group by slot order by slot`).split("\n");
  const E = require("../engine.js"); global.window = {}; eval(require("fs").readFileSync("../pool-data.js", "utf8"));
  const pool = E.parseSnapshot(window.QuadSnapshot), byId = new Map(); E.SPORTS.forEach(sp => pool[sp].forEach(p => byId.set(p.id, p)));
  byId.set("NFL:Jeremiah Smith", { id: "NFL:Jeremiah Smith", sport: "NFL", pos: ["WR"] });
  const st = { teams: 4, bench: 18, calendar: "A", catcherSlot: true, kickers: false, coaches: false };
  ck("every roster has all starting slots filled", rosters.every(r => E.rosterState(r.split("|").slice(1).map(id => byId.get(id)).filter(Boolean), st).required === 0 && r.split("|").length - 1 === 58), rosters.map(r => { const ids = r.split("|").slice(1); return ids.length + ":" + E.rosterState(ids.map(id => byId.get(id)).filter(Boolean), st).required + ":" + ids.filter(id => !byId.get(id)).join(";"); }).join(","));
  await t1.goto(BASE + `#/league/${lid}/moves`); await t1.waitForSelector("#mv-claim"); await t1.waitForTimeout(300);
  ck("claim preview explains timing", /If this claim wins: decided/.test(await t1.textContent("#mv-when")), await t1.textContent("#mv-when"));
  await t1.fill("#mv-bid", "25"); await t1.click("#mv-claim"); await t1.waitForTimeout(700);
  ck("claim submitted from the Moves tab", sql(`select count(*) || ':' || max(bid) from claims where league_id='${lid}' and status='pending'`) === "1:25");
  ck("trade form lists both rosters", (await t1.$$("#tr-give option")).length > 10 && (await t1.$$("#tr-get option")).length > 10);
  for (const tab of ["teams", "standings", "rules", "league"]){ await t1.goto(BASE + `#/league/${lid}/${tab}`); await t1.waitForTimeout(400); }
  // phone width
  const ph = await b.newContext({ viewport: { width: 390, height: 800 } }), pp = await ph.newPage(); pp.on("pageerror", e => errs.push(e.message));
  await pp.goto(BASE + "#/join/" + codes[2]); await pp.waitForSelector("#clock"); await pp.waitForTimeout(400);
  ck("no sideways scroll on a phone", await pp.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), await pp.evaluate(() => document.documentElement.scrollWidth));
  ck("bad code shows an error", await (async () => { await pp.goto(BASE + "#/join/ZZZZZZZZ"); await pp.waitForTimeout(700); return /doesn't match/.test(await pp.textContent("#view")); })());
  ck("no page errors", errs.length === 0, errs.slice(0, 3).join(" ;; "));
  console.log(`PASS ${pass} FAIL ${fail}`); await b.close();
})().catch(e => { console.error(e); process.exit(1); });
