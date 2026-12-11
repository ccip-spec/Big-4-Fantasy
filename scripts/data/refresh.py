#!/usr/bin/env python3
"""Rebuild pool-data.js from ESPN: player season stats (this season blended with last),
injuries, club records and coaches, and ESPN average draft position. Keeps the league
calendars and real club schedules already in pool-data.js (they don't change mid-year).

Run from the repo root:  python3 scripts/data/refresh.py
Standard library only, so the weekly GitHub Action needs no installs.
"""
import json, os, re, sys, time, statistics, datetime, urllib.request, urllib.error
from concurrent.futures import ThreadPoolExecutor

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..")
OUT = os.path.join(ROOT, "pool-data.js")
TODAY = datetime.date.today()
SPORTS = ["NFL", "NBA", "NHL", "MLB"]
CODE = {"NFL": "F", "NBA": "B", "NHL": "H", "MLB": "M"}
PATH = {"NFL": "football/nfl", "NBA": "basketball/nba", "NHL": "hockey/nhl", "MLB": "baseball/mlb"}
FULL = {"NFL": 17, "NBA": 82, "NHL": 82, "MLB": 162}               # club games in a full regular season
WEEKS = {"NFL": 18, "NBA": 25, "NHL": 27, "MLB": 26.5}              # regular-season weeks
LAST_W = 0.6                                                         # weight on last season's games
SAVE_PTS, HOLD_PTS = 5, 2

def get(url, tries=4):
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "quad-league-refresh"})
            with urllib.request.urlopen(req, timeout=60) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            if e.code == 404: return None
        except Exception:
            pass
        time.sleep(1.5 * (i + 1))
    return None

def seasons(sp, d=TODAY):
    y, m = d.year, d.month
    cur = (y if m >= 8 else y - 1) if sp == "NFL" else (y + 1 if m >= 9 else y) if sp in ("NBA", "NHL") else (y if m >= 3 else y - 1)
    return cur, cur - 1

# ---------- existing snapshot: calendars, schedules, club order ----------
src = open(OUT).read()
OLD = json.loads(src[src.index("{"):src.rstrip().rindex("}") + 1])
TEAMS = OLD["teams"]                                                 # club order the schedules use
OLDCLUBS = {sp: {c["abbr"]: c for c in OLD["clubs"][sp]} for sp in SPORTS}

# ---------- player season totals ----------
def byathlete(sp, season, cat=None):
    rows, page = [], 1
    while True:
        url = (f"https://site.web.api.espn.com/apis/common/v3/sports/{PATH[sp]}/statistics/byathlete?region=us&lang=en"
               f"&contentorigin=espn&isqualified=false&limit=500&page={page}&season={season}&seasontype=2" + (f"&category={cat}" if cat else ""))
        d = get(url)
        if not d or not d.get("athletes"): break
        names = {c["name"]: c["names"] for c in d.get("categories", [])}
        for a in d["athletes"]:
            ath = a["athlete"]; st = {}
            for c in a.get("categories", []):
                for k, v in zip(names.get(c["name"], []), c.get("totals", [])):
                    try: st[c["name"] + "." + k] = float(str(v).replace(",", ""))
                    except ValueError: pass
            rows.append({"id": str(ath["id"]), "name": ath.get("displayName", ""), "team": ath.get("teamShortName") or "",
                         "pos": (ath.get("position") or {}).get("abbreviation", ""), "age": ath.get("age"), "st": st})
        if page >= d.get("pagination", {}).get("pages", 1): break
        page += 1
    return rows

def s(st, k): return st.get(k, 0.0)
def points(sp, st, group):
    if sp == "NFL":
        if group == "K":
            short = s(st, "kicking.fieldGoalsMade1_19") + s(st, "kicking.fieldGoalsMade20_29") + s(st, "kicking.fieldGoalsMade30_39")
            miss = (s(st, "kicking.fieldGoalAttempts") - s(st, "kicking.fieldGoalsMade")) + (s(st, "kicking.extraPointAttempts") - s(st, "kicking.extraPointsMade"))
            return 3 * short + 4 * s(st, "kicking.fieldGoalsMade40_49") + 5 * s(st, "kicking.fieldGoalsMade50") + s(st, "kicking.extraPointsMade") - miss
        return (0.04 * s(st, "passing.passingYards") + 4 * s(st, "passing.passingTouchdowns") - s(st, "passing.interceptions")
                + 0.1 * (s(st, "rushing.rushingYards") + s(st, "receiving.receivingYards")) + 6 * (s(st, "rushing.rushingTouchdowns") + s(st, "receiving.receivingTouchdowns"))
                + 0.5 * s(st, "receiving.receptions") + 2 * s(st, "scoring.totalTwoPointConvs") - 2 * (s(st, "rushing.rushingFumblesLost") + s(st, "receiving.receivingFumblesLost")))
    if sp == "NBA":
        return (s(st, "offensive.points") + 0.5 * s(st, "offensive.threePointFieldGoalsMade") + 1.25 * s(st, "general.rebounds") + 1.5 * s(st, "offensive.assists")
                + 2 * s(st, "defensive.steals") + 2 * s(st, "defensive.blocks") - 0.5 * s(st, "offensive.turnovers") + 1.5 * s(st, "general.doubleDouble") + 3 * s(st, "general.tripleDouble"))
    if sp == "NHL":
        if group == "G":
            return 6 * s(st, "general.wins") + 0.7 * s(st, "defensive.saves") - 3.5 * s(st, "defensive.goalsAgainst") + 4 * s(st, "defensive.shutouts") + 2 * s(st, "defensive.overtimeLosses")
        return 8.5 * s(st, "offensive.goals") + 5 * s(st, "offensive.assists") + 1.5 * s(st, "offensive.shotsTotal")
    if group == "P":
        ip = s(st, "pitching.innings"); outs = int(ip) * 3 + round((ip - int(ip)) * 10)
        return (0.75 * outs + 2 * s(st, "pitching.strikeouts") + 4 * s(st, "pitching.wins") + SAVE_PTS * s(st, "pitching.saves") + HOLD_PTS * s(st, "pitching.holds")
                - 2 * s(st, "pitching.earnedRuns") - 0.6 * s(st, "pitching.hits") - 0.6 * s(st, "pitching.walks"))
    h, d2, d3, hr = s(st, "batting.hits"), s(st, "batting.doubles"), s(st, "batting.triples"), s(st, "batting.homeRuns")
    return 3 * (h - d2 - d3 - hr) + 5 * d2 + 8 * d3 + 10 * hr + 2 * s(st, "batting.runs") + 2 * s(st, "batting.RBIs") + 2 * s(st, "batting.walks") + 5 * s(st, "batting.stolenBases")

def games(sp, st, group):
    if sp == "NHL": return s(st, "general.games")
    if sp == "MLB": return s(st, "pitching.gamesPlayed") if group == "P" else s(st, "batting.gamesPlayed")
    return s(st, "general.gamesPlayed")

def position(sp, raw):
    raw = raw.upper()
    if sp == "NFL": return {"FB": "RB", "PK": "K"}.get(raw, raw) if raw in ("QB", "RB", "WR", "TE", "K", "FB", "PK") else None
    if sp == "NBA": return {"G": "PG/SG", "PG": "PG/SG", "SG": "PG/SG", "F": "SF/PF", "SF": "SF/PF", "PF": "SF/PF", "C": "C", "G-F": "SG/SF", "F-G": "SG/SF", "F-C": "PF/C", "C-F": "PF/C"}.get(raw)
    if sp == "NHL": return raw if raw in ("C", "LW", "RW", "D", "G") else ({"F": "C", "W": "LW"}.get(raw))
    if raw in ("SP", "RP", "P"): return "P"
    if raw in ("LF", "CF", "RF", "OF"): return "OF"
    if raw in ("C", "1B", "2B", "3B", "SS"): return raw
    if raw in ("DH", "TWP"): return "DH" if raw == "DH" else "P"
    return None

# ESPN sometimes renames a club's abbreviation (Utah: UTAH -> UTA). Map by club name onto the
# abbreviations the schedules use.
ALIAS = {sp: {} for sp in SPORTS}
def ours(sp, abbr, name=None):
    if abbr in TEAMS[sp]: return abbr
    if abbr in ALIAS[sp]: return ALIAS[sp][abbr]
    for a, c in OLDCLUBS[sp].items():
        if name and c.get("name") == name: ALIAS[sp][abbr] = a; return a
    return abbr
def club_games(sp):
    cur = {}
    for sp_ in [sp]:
        cs, _ = seasons(sp_)
        d = get(f"https://site.api.espn.com/apis/v2/sports/{PATH[sp_]}/standings?season={cs}")
        def walk(n):
            for c in n.get("children", []) or []: walk(c)
            for e in (n.get("standings") or {}).get("entries", []) or []:
                st = {x.get("name"): x.get("value") for x in e.get("stats", [])}
                gp = (st.get("wins") or 0) + (st.get("losses") or 0) + (st.get("otLosses") or st.get("overtimeLosses") or 0) + (st.get("ties") or 0)
                cur[ours(sp_, e["team"]["abbreviation"], e["team"].get("displayName"))] = {"w": st.get("wins") or 0, "l": st.get("losses") or 0, "otl": st.get("otLosses") or st.get("overtimeLosses") or 0,
                                                  "ties": st.get("ties") or 0, "gp": gp, "name": e["team"].get("displayName"), "id": e["team"].get("id")}
        if d: walk(d)
    return cur

def build_sport(sp):
    cur_s, last_s = seasons(sp)
    rec = club_games(sp)
    print(f"{sp}: seasons {cur_s} + {last_s}; {len(rec)} clubs in standings", flush=True)
    data = {}
    groups = [("X", None)] if sp != "MLB" else [("H", None), ("P", "pitching")]
    for season, w in ((cur_s, 1.0), (last_s, LAST_W)):
        for group, cat in groups:
            for r in byathlete(sp, season, cat):
                if sp == "MLB" and group == "P" and s(r["st"], "pitching.gamesPlayed") <= 0: continue
                if sp == "MLB" and group == "H" and s(r["st"], "batting.atBats") <= 0: continue
                pos = position(sp, r["pos"])
                if sp != "MLB" and not pos: continue
                g = "K" if pos == "K" else "G" if (sp == "NHL" and pos == "G") else group
                p = data.setdefault(r["id"], {"id": r["id"], "name": r["name"], "sport": sp, "pos": None, "posH": None, "team": "", "seasons": set(),
                                              "PH": 0.0, "GH": 0.0, "PP": 0.0, "GP": 0.0, "GS": 0.0})
                t = ours(sp, r["team"]) if r["team"] else ""
                if t and (season == cur_s or not p["team"]): p["team"] = t
                if r.get("age") and (season == cur_s or not p.get("age")): p["age"] = int(r["age"])      # dynasty / keeper values
                gp, pts = games(sp, r["st"], g), points(sp, r["st"], g)
                if group == "P":
                    p["PP"] += w * pts; p["GP"] += w * gp; p["GS"] += w * s(r["st"], "pitching.gamesStarted")
                else:
                    p["PH"] += w * pts; p["GH"] += w * gp
                    if pos and (season == cur_s or not p["posH"]): p["posH"] = pos
                p["seasons"].add(season)
    # club games in the seasons each player's numbers cover
    cur_tg = {a: v["gp"] for a, v in rec.items()}
    max_cur = max(cur_tg.values()) if cur_tg else 0
    out = []
    for p in data.values():
        if not p["team"] or p["team"] not in TEAMS[sp]: continue
        two = sp == "MLB" and p["GH"] >= 40 and p["GS"] >= 5          # a real two-way player starts games; position players mopping up don't count
        pitcher = sp == "MLB" and not two and p["GP"] >= 3 and p["GH"] < 20
        if two:      p.update(pos=("1B" if p["posH"] in (None, "DH", "P") else p["posH"]) + "/P", P=p["PH"] + p["PP"], Gw=p["GH"])   # Ohtani: 1B/P, both lines score; P-eligible only in weeks he pitches
        elif pitcher: p.update(pos="P", P=p["PP"], Gw=p["GP"])
        else:
            if not p["posH"] or p["GH"] <= 0: continue
            p.update(pos=p["posH"], P=p["PH"], Gw=p["GH"])
        tg = (cur_tg.get(p["team"], max_cur) if cur_s in p["seasons"] else 0) + (LAST_W * FULL[sp] if last_s in p["seasons"] else 0)
        if tg <= 0 or p["Gw"] <= 0: continue
        p.update(TGw=tg, two=two, role=("SP" if p["GS"] >= 0.5 * p["GP"] else "RP") if pitcher else "")
        out.append(p)
    # per-game rate, shrunk toward the position's typical rate on small samples
    K = {"NFL": 3, "NBA": 8, "NHL": 10, "MLB": 20, "MLB_P": 6}
    for pos in sorted({p["pos"] for p in out}):
        grp = [p for p in out if p["pos"] == pos]
        k = K["MLB_P" if (sp == "MLB" and pos == "P") else sp]
        solid = sorted((p["P"] / p["Gw"] for p in grp if p["Gw"] >= 2 * k), reverse=True)[:60]
        base = statistics.median(solid) if solid else statistics.median(p["P"] / p["Gw"] for p in grp)
        for p in grp: p["ppg"] = (p["P"] + k * base * 0.6) / (p["Gw"] + k)
    # availability: share of club games played, regressed toward a typical rate
    A0 = {"NFL": 0.85, "NBA": 0.78, "NHL": 0.85, "MLB": 0.80}
    for p in out:
        kk = {"NFL": 4, "NBA": 15, "NHL": 15, "MLB": 30}[sp]
        if p["role"]:
            full = 1 / 5.2 if p["role"] == "SP" else 0.40
            share = p["Gw"] / p["TGw"]
            h = min(1.0, (share / full * p["TGw"] + 20 * 0.9) / (p["TGw"] + 20))
            av = min(full, share) if share > 0 else full * 0.5
            av = (av * p["TGw"] + 20 * full * 0.9) / (p["TGw"] + 20)
            p["av"], p["h"] = min(av, full), max(0.05, h)
        else:
            av = min(1.0, (p["Gw"] + kk * A0[sp]) / (p["TGw"] + kk))
            p["av"] = p["h"] = av
        p["gpw"] = p["av"] * FULL[sp] / WEEKS[sp]
        p["wv"] = p["ppg"] * p["gpw"]
    print(f"{sp}: {len(out)} players with a club", flush=True)
    return out, rec

# ---------- injuries ----------
def injuries():
    out = {}
    for sp in SPORTS:
        d = get(f"https://site.api.espn.com/apis/site/v2/sports/{PATH[sp]}/injuries") or {}
        for t in d.get("injuries", []):
            for i in t.get("injuries", []):
                a = i.get("athlete", {}); m = None
                for l in a.get("links", []):
                    m = m or re.search(r"/id/(\d+)", l.get("href", ""))
                if not m: continue
                out[(sp, m.group(1))] = {"status": i.get("status", ""), "comment": (i.get("longComment") or i.get("shortComment") or ""), "date": (i.get("date") or "")[:10],
                                         "ret": ((i.get("details") or {}).get("returnDate") or "")[:10], "short": (i.get("shortComment") or "")[:220]}
    return out
def missed_share(sp, inj):
    """Share of the coming year a listed injury takes away. A known return date wins: days out / 365.
       Questionable / Day-To-Day / Probable never cut the projection."""
    st, c = inj["status"], inj["comment"].lower()
    if st in ("Questionable", "Day-To-Day", "Probable", "Doubtful"): return 0.0
    if inj.get("ret"):
        try: return round(min(0.9, max(0, (datetime.date.fromisoformat(inj["ret"]) - TODAY).days) / 365), 2)
        except ValueError: pass
    if re.search(r"season-ending|out for the (rest of the )?season|(rest|remainder) of the (\d{4} )?season", c): return 0.9
    if st in ("Injured Reserve", "60-Day-IL"): return {"NFL": 0.25, "NHL": 0.15, "NBA": 0.2, "MLB": 0.3}[sp]
    if st in ("Out", "Suspension", "15-Day-IL", "10-Day-IL", "7-Day-IL"): return 0.08
    return 0.0

# ---------- ESPN average draft position ----------
ADPGAME = {"NFL": "ffl", "NBA": "fba", "NHL": "fhl", "MLB": "flb"}
def adp(sp):
    cur, _ = seasons(sp)
    for season in ([cur + 1] if sp == "MLB" and TODAY.month >= 11 else []) + [cur]:
        filt = {"players": {"limit": 1500, "sortDraftRanks": {"sortPriority": 100, "sortAsc": True, "value": "PPR" if sp == "NFL" else "STANDARD"}}}
        try:
            req = urllib.request.Request(f"https://lm-api-reads.fantasy.espn.com/apis/v3/games/{ADPGAME[sp]}/seasons/{season}/segments/0/leaguedefaults/3?view=kona_player_info",
                                         headers={"X-Fantasy-Filter": json.dumps(filt), "User-Agent": "quad-league-refresh"})
            with urllib.request.urlopen(req, timeout=60) as r: d = json.load(r)
        except Exception: continue
        rows = {}
        for e in d.get("players", []):
            pl = e.get("player", {}); a = (pl.get("ownership") or {}).get("averageDraftPosition") or 0
            if 0 < a < 400: rows[str(pl["id"])] = round(a, 2)
        if len(rows) >= 50 and len(set(list(rows.values())[:200])) >= 50: return season, rows
    return None, {}
# share of the ADP season's regular season still to play (ADP counts half before it starts, fading to 0)
WINDOW = {"NFL": ("09-08", "01-06", 0), "NBA": ("10-20", "04-13", -1), "NHL": ("10-06", "04-17", -1), "MLB": ("03-25", "09-28", 0)}
def season_left(sp, season):
    a, b, off = WINDOW[sp]
    y0 = season + off if sp in ("NBA", "NHL") else season
    start = datetime.date.fromisoformat(f"{y0}-{a}"); end = datetime.date.fromisoformat(f"{y0 + (1 if sp in ('NFL', 'NBA', 'NHL') else 0)}-{b}")
    if TODAY <= start: return 1.0
    return max(0.0, min(1.0, (end - TODAY).days / (end - start).days))
def adp_group(p):
    if p["sport"] == "NHL": return "G" if p["pos"] == "G" else "D" if p["pos"] == "D" else "F"
    if p["sport"] == "MLB": return "P" if p["pos"] == "P" else "H"
    return "all" if p["sport"] == "NBA" else p["pos"]

# ---------- coaches ----------
def coach_name(sp, team_id, season):
    d = get(f"https://sports.core.api.espn.com/v2/sports/{PATH[sp].split('/')[0]}/leagues/{PATH[sp].split('/')[1]}/seasons/{season}/teams/{team_id}/coaches")
    for it in (d or {}).get("items", [])[:1]:
        c = get(it["$ref"].replace("http://", "https://"))
        if c: return f"{c.get('firstName', '')} {c.get('lastName', '')}".strip()
    return None

# ---------- build ----------
KEEP = {"NFL": {"QB": 40, "RB": 80, "WR": 105, "TE": 38, "K": 32},
        "NBA": {"PG/SG": 120, "SG/SF": 20, "SF/PF": 100, "PF/C": 20, "C": 50},
        "NHL": {"C": 90, "LW": 60, "RW": 60, "D": 85, "G": 50},
        "MLB": {"C": 26, "1B": 30, "2B": 24, "3B": 24, "SS": 26, "OF": 70, "DH": 10, "P": 130, "1B/P": 2, "OF/P": 2, "2B/P": 2, "3B/P": 2, "SS/P": 2, "C/P": 2}}
def main():
    with ThreadPoolExecutor(4) as ex: built = dict(zip(SPORTS, ex.map(build_sport, SPORTS)))
    INJ = injuries(); print("injury reports:", len(INJ), flush=True)
    adp_meta, final, clubs = {}, [], {}
    for sp in SPORTS:
        players, rec = built[sp]
        # injuries
        for p in players:
            i = INJ.get((sp, p["id"]))
            if not i or i["status"] in ("", "Active"): continue
            miss = missed_share(sp, i)
            # every listed injury shows on the site (status, expected return, note); only real absences change the projection
            note = i["short"].replace("|", "/").replace("~", "-").replace("\n", " ")
            p["inj"] = f'{i["status"]}~{i["ret"]}~{miss:.2f}~{note}'
            if miss <= 0: continue
            for k in ("gpw", "av", "h"): p[k] *= (1 - miss)
            p["wv"] = p["ppg"] * p["gpw"]
        # ADP: within a position group, the i-th player by ADP is pulled toward the i-th best model value
        season, rows = adp(sp)
        wgt = round(0.5 * season_left(sp, season), 3) if season else 0
        if season: adp_meta[sp] = {"season": season, "weight": wgt}
        groups = {}
        for p in players:
            if p["id"] in rows: p["adp"] = rows[p["id"]]; groups.setdefault(adp_group(p), []).append(p)
        for g in groups.values():
            vals = sorted((p["wv"] for p in g), reverse=True)
            for i, p in enumerate(sorted(g, key=lambda p: p["adp"])):
                if p["wv"] > 0 and wgt > 0:
                    f = ((1 - wgt) * p["wv"] + wgt * vals[i]) / p["wv"]; p["ppg"] *= f; p["wv"] = p["ppg"] * p["gpw"]
        print(f"{sp}: ADP season {season} weight {wgt}, matched {sum(len(g) for g in groups.values())}", flush=True)
        # keep the draftable pool
        for pos, n in KEEP[sp].items():
            final += sorted([p for p in players if p["pos"] == pos], key=lambda p: -p["wv"])[:n]
        # clubs, in the schedule's order
        cur_s, last_s = seasons(sp)
        prev = club_games_prev(sp, last_s)
        rows_c = []
        for abbr in TEAMS[sp]:
            r = rec.get(abbr) or {}; o = OLDCLUBS[sp].get(abbr, {}); pv = prev.get(abbr, {})
            coach = (coach_name(sp, r["id"], cur_s) if r.get("id") else None) or o.get("coach", "")
            rows_c.append({"abbr": abbr, "name": r.get("name") or o.get("name", abbr), "w": int(r.get("w", o.get("w", 0))), "l": int(r.get("l", o.get("l", 0))),
                           "otl": int(r.get("otl", 0)) if sp == "NHL" else 0, "ties": int(r.get("ties", 0)) if sp == "NFL" else 0, "gp": int(r.get("gp", 0)),
                           "pw": int(pv.get("w", o.get("pw", 0))), "pl": int(pv.get("l", o.get("pl", 0))), "potl": int(pv.get("otl", o.get("potl", 0))) if sp == "NHL" else 0,
                           "pties": int(pv.get("ties", o.get("pties", 0))) if sp == "NFL" else 0, "coach": " ".join((coach or "").split())})
        clubs[sp] = rows_c
        missing = [a for a in TEAMS[sp] if a not in rec]
        if missing: print(f"{sp}: clubs not in this season's standings (kept old record): {missing}")
    # Never drop a player who was already in the pool: league rosters refer to players by
    # sport:name, so a rostered player has to stay findable all season. Refresh him if ESPN
    # still lists him, else keep his old line.
    allp = {(p["sport"], p["id"]): p for sp in SPORTS for p in built[sp][0]}
    have = {(p["sport"], p["name"]) for p in final}
    kept_old = []
    for ln in OLD["raw"].split("\n"):
        f = ln.split("|")
        if len(f) < 8: continue
        sp = {v: k for k, v in CODE.items()}[f[0]]
        if (sp, f[5]) in have: continue
        p = allp.get((sp, f[7]))
        if p and p["name"] == f[5]: final.append(p); have.add((sp, f[5]))
        else: kept_old.append(ln); have.add((sp, f[5]))
    if kept_old: print(f"kept {len(kept_old)} players from the previous pool unchanged (no longer listed by ESPN)")
    # unique names per sport (ids in the site are sport:name)
    seen = {}
    for p in sorted(final, key=lambda p: -p["wv"]):
        k = (p["sport"], p["name"])
        if k in seen: p["name"] = f'{p["name"]} ({p["id"]})'          # stable: an ESPN id never changes
        seen[k] = 1
    final.sort(key=lambda p: ("FBHM".index(CODE[p["sport"]]), -p["wv"]))
    lines = kept_old + [f'{CODE[p["sport"]]}|{p["pos"]}|{p["ppg"]:.2f}|{p["gpw"]:.3f}|{1 if p.get("two") else 0}|{p["name"]}|{p["team"]}|{p["id"]}|{p.get("inj", "")}|{p["av"]:.3f}|{p["h"]:.3f}|{p.get("adp", "")}|{p.get("age") or ""}' for p in final]
    lab = {sp: "{} + {} so far".format(*[str(x) for x in reversed(seasons(sp))]) for sp in SPORTS}
    snap = dict(OLD); snap.update({"asOf": TODAY.isoformat(), "injuriesAsOf": TODAY.isoformat(), "adp": adp_meta, "adpAsOf": TODAY.isoformat(),
        "seasons": lab, "blend": "this season's games blended with last season's at 60% weight; availability regressed toward a typical rate",
        "clubs": clubs, "raw": "\n".join(lines)})
    open(OUT, "w").write("/* Real ESPN season totals -> per-game fantasy rates. Built by scripts/data/refresh.py. */\nwindow.QuadSnapshot = " + json.dumps(snap, ensure_ascii=False) + ";\n")
    from collections import Counter
    print("players", len(final), dict(Counter(p["sport"] for p in final)), "injured", sum(1 for p in final if p.get("inj")))
    for sp in SPORTS:
        top = [p for p in final if p["sport"] == sp][:6]
        print(sp, " | ".join(f'{p["name"]} {p["team"]} {p["pos"]} {p["wv"]:.1f}' for p in top))

def club_games_prev(sp, season):
    out = {}
    d = get(f"https://site.api.espn.com/apis/v2/sports/{PATH[sp]}/standings?season={season}")
    def walk(n):
        for c in n.get("children", []) or []: walk(c)
        for e in (n.get("standings") or {}).get("entries", []) or []:
            st = {x.get("name"): x.get("value") for x in e.get("stats", [])}
            out[ours(sp, e["team"]["abbreviation"], e["team"].get("displayName"))] = {"w": st.get("wins") or 0, "l": st.get("losses") or 0, "otl": st.get("otLosses") or st.get("overtimeLosses") or 0, "ties": st.get("ties") or 0}
    if d: walk(d)
    return out

if __name__ == "__main__":
    main()
