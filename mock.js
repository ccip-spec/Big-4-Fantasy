/* Mock drafts: you against the computer, saved in this browser only. This is a small
   stand-in for the database that answers the same calls the site makes to a real league
   (league_state, make_pick, ...) with the same rules as supabase/schema.sql, so the draft
   room works the same way. Every other team is on full auto-draft. */
(function(root){
"use strict";
const KEY = "quadleague.mocks";
let mem = null;
const all = () => { if (!mem){ try { mem = JSON.parse(localStorage.getItem(KEY)) || []; } catch(e){ mem = []; } } return mem; };
function save(){ try { localStorage.setItem(KEY, JSON.stringify(all())); } catch(e){ /* storage full or blocked: the mock lives until the tab closes */ } }
function get(id){ const m = all().find(x => x.id === id); if (!m) throw new Error("That mock draft isn't saved in this browser."); return m; }
const E = () => root.QuadEngine;
const codeOf = m => `MOCK~${m.id}~${m.me}`;
function fromCode(code){ const [, id, slot] = String(code || "").split("~"); return { m: get(id), slot: +slot }; }
const isMock = x => /^mock-/.test(String(x || "")) || /^MOCK~/.test(String(x || ""));

function create({ name, settings, plan, me }){
  const id = "mock-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), now = new Date().toISOString();
  const m = { id, name, settings, plan, me, created: now, owed: [], picks: [], writeins: [], draft_start: now, clock_from: now,
    teams: Array.from({ length: settings.teams }, (_, t) => ({ slot: t, name: t === me ? "My Team" : `CPU ${t + 1}`, auto: t === me ? "off" : "full", queue: [], watch: [], faab: 0 })) };
  all().unshift(m); mem = all().slice(0, 30); save(); return m;
}
function remove(id){ mem = all().filter(x => x.id !== id); save(); }

const cm = m => E().coachMode(m.settings);
function clock(m){
  const np = m.picks.filter(p => p.kind === "player" || cm(m) === "after").length;
  return np >= m.plan.length ? { slot: null, np, done: true } : { slot: m.plan[np], np, done: false };
}
const done = m => clock(m).done && !m.owed.length;
function insertPick(m, slot, pid, auto, expect, completes){
  const ck = clock(m), sp = pid.split(":")[0];
  if (expect !== null && expect !== undefined && expect !== ck.np) throw new Error("The draft moved on; refresh.");
  if (ck.done) throw new Error("The draft is over.");
  if (ck.slot !== slot) throw new Error("It is not your pick.");
  if (m.picks.some(p => p.id === pid)) throw new Error("He was already taken.");
  const n = m.picks.length, at = new Date().toISOString();
  if (cm(m) === "after"){
    const nmain = m.settings.mainPicks;
    if (ck.np >= nmain){
      if (!/:coach:/.test(pid)) throw new Error("These are the coach rounds: pick a coach.");
      if (m.picks.some(p => p.slot === slot && p.kind === "coach" && p.id.startsWith(sp + ":"))) throw new Error(`You already have a ${sp} coach.`);
      m.picks.push({ n, slot, id: pid, at, auto, kind: "coach" }); save(); return { ok: true, n };
    }
  }
  if (/:coach:/.test(pid)) throw new Error("Coaches can't be drafted here.");
  m.picks.push({ n, slot, id: pid, at, auto, kind: "player", earns: completes === sp ? sp : null });
  if (cm(m) === "earned" && completes === sp && !m.picks.some(p => p.slot === slot && p.kind === "coach" && p.id.startsWith(sp + ":")) && !m.owed.some(o => o.slot === slot && o.sport === sp))
    m.owed.push({ slot, sport: sp, n, at });
  for (const t of m.teams){ t.queue = t.queue.filter(x => x !== pid); t.watch = t.watch.filter(x => x !== pid); }
  save(); return { ok: true, n };
}
function insertCoach(m, slot, cid, auto){
  const sp = cid.split(":")[0], line = m.owed.filter(o => o.sport === sp).sort((a, b) => a.n - b.n);
  if (!line.length || !line.some(o => o.slot === slot)) throw new Error(`No ${sp} coach pick owed to that team.`);
  if (line[0].slot !== slot) throw new Error(`Another team filled its ${sp} lineup first and picks its coach first.`);
  if (m.picks.some(p => p.id === cid)) throw new Error("That coach was already taken.");
  m.picks.push({ n: m.picks.length, slot, id: cid, at: new Date().toISOString(), auto, kind: "coach" });
  m.owed = m.owed.filter(o => !(o.slot === slot && o.sport === sp)); save(); return { ok: true };
}
function state(m){
  const fin = done(m);
  return { now: new Date().toISOString(),
    league: { id: m.id, name: m.name, settings: m.settings, plan: m.plan, clock_hours: 0, pause_overnight: false, draft_start: m.draft_start, clock_from: m.clock_from, paused: false, owed: m.owed.slice() },
    teams: m.teams.map(t => ({ slot: t.slot, name: t.name, auto: t.auto, faab: 0, aq: t.auto !== "off" ? t.queue.slice() : null })),
    picks: m.picks.map(p => ({ n: p.n, slot: p.slot, id: p.id, at: p.at, auto: p.auto, kind: p.kind })),
    holdings: fin ? m.picks.map(p => ({ slot: p.slot, id: p.id, since: null, until: null, how: "draft" })) : [],
    claims: [], trades: [], writeins: m.writeins.slice(), scores: [] };
}
function myTeam(m, slot){ const t = m.teams[slot]; return { league_id: m.id, slot, name: t.name, auto: t.auto, queue: t.queue.slice(), watch: t.watch.slice(), faab: 0, claims: [] }; }
// Undo: back to just before my last pick (everything after it goes too).
function undoMine(m){
  const last = m.picks.map(p => p.slot === m.me && p.kind === "player").lastIndexOf(true);
  if (last < 0) throw new Error("You haven't picked yet.");
  m.picks = m.picks.slice(0, last); m.owed = m.owed.filter(o => o.n < last);
  // earned coach picks whose earning pick is gone are owed no more; coach picks taken for them go too
  const keep = new Set(m.picks.filter(p => p.earns).map(p => p.slot + "|" + p.earns));
  m.picks = m.picks.filter(p => p.kind !== "coach" || cm(m) === "after" || keep.has(p.slot + "|" + p.id.split(":")[0]));
  m.picks.forEach((p, i) => p.n = i); save(); return { ok: true };
}
function rpc(fn, a){
  a = a || {};
  const byCode = () => fromCode(a.p_code), byLeague = () => get(a.p_league);
  switch (fn){
    case "whoami": { const { m, slot } = byCode(); return { league_id: m.id, slot, commish: false }; }
    case "league_state": return state(byLeague());
    case "league_rev": { const m = byLeague(); return [m.picks.length, m.owed.length, m.writeins.length, m.teams.map(t => t.name + t.auto + t.queue.length + t.watch.length).join()].join("|"); }
    case "week_detail": return [];
    case "my_team": { const { m, slot } = byCode(); return myTeam(m, slot); }
    case "make_pick": { const { m, slot } = byCode(); return insertPick(m, slot, a.p_player, false, a.p_n, a.p_completes); }
    case "auto_pick_for": { const { m } = byCode(), ck = clock(m), t = m.teams[ck.slot];
      if (!t || t.auto === "off") throw new Error("That team is not on auto-draft.");
      if (t.auto === "queue" && !t.queue.includes(a.p_player)) throw new Error("Queue auto-draft only takes queued players.");
      return insertPick(m, ck.slot, a.p_player, true, a.p_n, a.p_completes); }
    case "make_coach_pick": { const { m, slot } = byCode(); return insertCoach(m, slot, a.p_coach, false); }
    case "auto_coach_for": { const { m } = byCode(); if (m.teams[a.p_slot].auto !== "full") throw new Error("That team is not on full auto-draft."); return insertCoach(m, a.p_slot, a.p_coach, true); }
    case "set_team": { const { m, slot } = byCode(), t = m.teams[slot];
      if (a.p_name) t.name = String(a.p_name).trim().slice(0, 28) || t.name;
      if (a.p_auto) t.auto = a.p_auto; if (a.p_queue) t.queue = a.p_queue.slice(0, 300); if (a.p_watch) t.watch = a.p_watch.slice(0, 300);
      save(); return myTeam(m, slot); }
    case "add_writein": { const { m } = byCode(); if (!m.writeins.some(w => w.id === a.p_player.id)) m.writeins.push(a.p_player); save(); return { ok: true }; }
    case "remove_writein": { const { m } = byCode(); if (m.picks.some(p => p.id === a.p_id)) throw new Error("He is on a roster."); m.writeins = m.writeins.filter(w => w.id !== a.p_id); save(); return { ok: true }; }
    case "mock_undo": { const { m } = byCode(); return undoMine(m); }
    case "chat_list": return [];
    case "player_hits": return [];
    case "mock_restart": { const { m } = byCode(); m.picks = []; m.owed = []; m.adpSent = false; m.draft_start = m.clock_from = new Date().toISOString(); save(); return { ok: true }; }
    default: throw new Error("Not available in a mock draft.");
  }
}
const list = () => all().map(m => ({ id: m.id, name: m.name, created: m.created, teams: m.settings.teams, me: m.me, picks: m.picks.length, total: m.plan.length, done: done(m), code: codeOf(m), settings: m.settings, adpSent: !!m.adpSent }));
function setFlag(id, k){ const m = all().find(x => x.id === id); if (m){ m[k] = true; save(); } }
root.QuadMock = { create, remove, list, rpc, isMock, setFlag, codeOf: id => codeOf(get(id)) };
})(typeof window !== "undefined" ? window : globalThis);
