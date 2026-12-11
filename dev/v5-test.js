// v5: profiles (team name, owner, picture), chat pictures / GIF links / likes, draft-room catch-up row,
// post-draft roster counts, season progress bars (season leagues only).
process.env.SUPABASE_URL = "http://localhost:8790"; process.env.SUPABASE_SERVICE_KEY = "service";
const { chromium } = require("playwright"), { execSync } = require("child_process");
const { E, rpc } = require("../scripts/lib.js");
const BASE = "http://localhost:8790/index.html", IMG = process.env.IMG || "/tmp/claude-0/s/354946012341/scratchpad/img"; let pass = 0, fail = 0;
const ck = (n, ok, info) => { ok ? pass++ : fail++; console.log(`${ok ? "✓" : "✗"} ${n}${!ok && info !== undefined ? "  [" + String(info).slice(0, 300) + "]" : ""}`); };
const sql = q => execSync(`psql -h /tmp -p 5433 -U postgres -qAt -c "set search_path = quad; ${q}"`).toString().trim();
const anon = async (fn, args) => { const r = await fetch(`http://localhost:8790/rest/v1/rpc/${fn}`, { method: "POST", headers: { "content-type": "application/json", apikey: "anon" }, body: JSON.stringify(args) }); const j = await r.json(); if (!r.ok) throw new Error(j.message); return j; };
const SHOTS = process.env.SHOTS || "";
(async () => {
  const b = await chromium.launch(), errs = [];
  const page = async (w = 1280, h = 900, dark) => { const c = await b.newContext({ viewport: { width: w, height: h }, colorScheme: dark ? "dark" : "light" }); const p = await c.newPage(); p.on("pageerror", e => errs.push(e.message)); return p; };
  const mk = async (cal, start) => { const st = { seed: 5, teams: 3, bench: 16, calendar: cal, fmt: Object.assign({}, E.FMT_DEFAULT), coaches: false, startWeek: 1, tx: { mode: "waivers", waivers: true, waiver: "faab", faab: 100 } };
    return Object.assign(await anon("create_league", { p_name: "V5 " + cal, p_settings: st, p_plan: E.draftPlan(st, st.seed).map(x => x.t), p_clock: 1, p_pause: false, p_start: new Date(start).toISOString() }), { st }); };
  const S = await mk("C", Date.now() - 60e3), codes = S.teams.map(t => t.code), lid = S.league_id;
  // ---- profile ----
  const p = await page();
  await p.goto(BASE + "#/join/" + codes[0]); await p.waitForSelector(".clockbar");
  await p.goto(BASE + `#/league/${lid}/account`); await p.waitForSelector("#me-owner");
  await p.fill("#me-name", "Philly Fanatics"); await p.fill("#me-owner", "Chris Cipo"); await p.click("#me-save"); await p.waitForTimeout(900);
  ck("profile saves team + owner name", sql(`select name || '|' || owner from teams where league_id='${lid}' and slot=0`) === "Philly Fanatics|Chris Cipo");
  await p.setInputFiles("#me-pic", IMG + "/face.png"); await p.waitForTimeout(1500);
  const av = sql(`select length(img) || '|' || left(img, 23) from avatars where league_id='${lid}' and slot=0`);
  ck("picture uploaded, squared and shrunk", /^\d+\|data:image\/jpeg;base64,$/.test(av) && +av.split("|")[0] < 60000, av);
  await p.waitForSelector(".profpic .tav img");
  ck("picture shows in settings + header", !!(await p.$(".profpic .tav img")) && !!(await p.$(".lghead .tav img")));
  if (SHOTS) await p.screenshot({ path: SHOTS + "/profile.png" });
  // ---- draft room: chat + latest picks side by side ----
  await p.goto(BASE + `#/league/${lid}/activity`); await p.waitForSelector(".catchup .cu-picks");
  ck("catch-up row: chat and latest picks", !!(await p.$(".catchup .cu-chat #chat-in")) && /No picks yet/.test(await p.textContent(".cu-picks")));
  ck("Draft board, Queue and Activity tabs while drafting; no Settings for a team", !!(await p.$('nav.tabs [data-tab="draft"]')) && !!(await p.$('nav.tabs [data-tab="queue"]')) && !(await p.$('nav.tabs [data-tab="settings"]')));
  await p.fill("#chat-in", "First message https://giphy.com/gifs/sports-nfl-abc123XYZ"); await p.click("#chat-send"); await p.waitForTimeout(900);
  ck("giphy page link renders as the GIF", (await p.$eval("#chat-list .mm img", i => i.getAttribute("src")).catch(() => "")) === "https://media.giphy.com/media/abc123XYZ/giphy.gif");
  await p.setInputFiles("#chat-file", IMG + "/a.gif"); await p.waitForSelector("#chat-file-on img");
  await p.click("#chat-send"); await p.waitForTimeout(1200);
  ck("GIF upload stored as-is", sql(`select mime from chat_media where league_id='${lid}'`) === "image/gif");
  await p.waitForSelector('#chat-list [data-media] img', { timeout: 10000 }).catch(() => {});
  ck("posted GIF shows in chat", !!(await p.$('#chat-list [data-media] img')));
  await p.setInputFiles("#chat-file", IMG + "/face.png"); await p.waitForSelector("#chat-file-on img"); await p.fill("#chat-in", "with caption"); await p.click("#chat-send"); await p.waitForTimeout(1200);
  ck("photo shrunk to JPEG", sql(`select string_agg(mime, ',' order by id) from chat_media where league_id='${lid}'`) === "image/gif,image/jpeg");
  // a pick shows in the latest-picks box
  const { run } = require("../scripts/autopick.js");
  await anon("set_team", { p_code: codes[0], p_name: null, p_auto: "full", p_queue: null, p_watch: null });
  await run((await rpc("job_leagues")).filter(l => l.id === lid));
  await p.reload(); await p.waitForSelector(".cu-row");
  ck("latest picks list the auto pick", (await p.$$(".cu-row")).length >= 1 && /1\.01/.test(await p.textContent(".cu-row")), await p.textContent(".cu-picks"));
  // ---- likes, seen from another team ----
  const q = await page(); await q.goto(BASE + "#/join/" + codes[1]); await q.waitForSelector("#tab"); await q.goto(BASE + `#/league/${lid}/activity`); await q.waitForSelector(".catchup #chat-list .msg");
  ck("other team sees avatar + owner name in chat", !!(await q.$("#chat-list .msg .tav img")) && /Chris Cipo/.test(await q.textContent("#chat-list")));
  await q.click('#chat-list .msg [data-v="1"]'); await q.waitForTimeout(900);
  ck("like stored", sql(`select count(*) from chat_likes where league_id='${lid}'`) === "1");
  await p.waitForTimeout(9000);
  ck("like count reaches the poster", /1/.test(await p.textContent("#chat-list .msg .react")) , await p.textContent("#chat-list .msg .react"));
  await q.click('#chat-list .msg [data-v="1"]'); await q.waitForTimeout(900);
  ck("unlike", sql(`select count(*) from chat_likes where league_id='${lid}'`) === "0");
  await q.goto(BASE + `#/league/${lid}/draft`);
  ck("season league: progress bars on the draft board", await q.waitForSelector("#sprog-d .sprog", { timeout: 8000 }).then(() => true).catch(() => false));
  if (SHOTS){ const d = await page(1280, 900, true); await d.goto(BASE + "#/join/" + codes[0]); await d.waitForSelector("#tab"); await d.goto(BASE + `#/league/${lid}/activity`); await d.waitForSelector(".catchup .msg"); await d.waitForTimeout(1500); await d.screenshot({ path: SHOTS + "/draft-dark.png" }); }
  // finish the draft: roster header shows a count, no x/y starters
  for (const c of codes) await anon("set_team", { p_code: c, p_name: null, p_auto: "full", p_queue: null, p_watch: null });
  const total = E.draftPlan(S.st, S.st.seed).length; for (let i = 0; i < 30 && +sql(`select count(*) from picks where league_id='${lid}'`) < total; i++) await run((await rpc("job_leagues")).filter(l => l.id === lid));
  await p.goto(BASE + `#/league/${lid}/team`); await p.reload(); await p.waitForSelector(".teamgrid .rsport .hd");
  const hd = await p.textContent(".teamgrid .rsport .hd");
  ck("after the draft: sport header shows (n), no starters count", /\(\d+\)/.test(hd) && !/starters/.test(hd), hd);
  ck("after the draft: no Draft board tab", !(await p.$('nav.tabs [data-tab="draft"]')));
  if (SHOTS){ const d = await page(1280, 1000, true); await d.goto(BASE + "#/join/" + codes[0]); await d.goto(BASE + `#/league/${lid}/team`); await d.reload(); await d.waitForSelector(".teamgrid .rsport"); await d.waitForTimeout(1200); await d.screenshot({ path: SHOTS + "/done-dark.png" });
    await d.goto(BASE + `#/league/${lid}/activity`); await d.reload(); await d.waitForSelector("#chat-list .msg"); await d.waitForTimeout(1500); await d.screenshot({ path: SHOTS + "/chat-dark.png" }); }
  await p.goto(BASE + `#/league/${lid}/players`); await p.waitForSelector("#rs-t tbody tr");
  ck("season league: progress on Players tab", !!(await p.$(".sprog")) || /2026 season|2025 season/.test(await p.textContent(".seg")), await p.textContent("#tab").then(t => t.slice(0, 200)));
  // calendar league: no progress bars
  const A = await mk("A", Date.now() + 864e5);
  const r = await page(); await r.goto(BASE + "#/join/" + A.teams[0].code); await r.waitForSelector("#tab");
  await r.goto(BASE + `#/league/${A.league_id}/players`); await r.waitForSelector("#rs-t tbody tr");
  ck("calendar league: no progress bars", !(await r.$(".sprog")));
  ck("no page errors", errs.length === 0, errs.join(" | "));
  console.log(`\nPASS ${pass}  FAIL ${fail}`); await b.close(); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
