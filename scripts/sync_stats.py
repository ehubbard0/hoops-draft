"""Pull players and box scores from CollegeBasketballData.com into Supabase.

Env: CBBD_API_KEY, SUPABASE_URL, SUPABASE_SECRET_KEY
  python sync_stats.py players          # load / refresh the player pool (~35 API calls)
  python sync_stats.py games [DAYS]     # box scores for the last DAYS days (default 3)
  python sync_stats.py finals           # box scores for games that just ended (0 or 1 calls)
  python sync_stats.py rosters          # jersey numbers, heights, hometowns, team colors (2 calls)
  python sync_stats.py schedule         # games in the next three weeks (1 call)
  python sync_stats.py positions        # fill in positions the stats feed leaves blank
  python sync_stats.py check            # print what schedule and positions find, without saving
  python sync_stats.py lineups          # the robots lock scores and set their starters
  python sync_stats.py bots             # robot add/drops
  python sync_stats.py practice         # print last year's tournament for docs/last-march.json, without saving
  python sync_stats.py march            # the bracket, knockouts and Takeover (March 14 to April 12)
"""
import json, os, sys, unicodedata, urllib.parse, urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

SEASON = int(os.environ.get("SEASON", "2027"))  # 2027 = the 2026-27 season
ET = ZoneInfo("America/New_York")


def http(url, headers, body=None, method="GET"):
    data = None if body is None else json.dumps(body).encode()
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    with urllib.request.urlopen(req, timeout=120) as r:
        raw = r.read()
    return json.loads(raw) if raw else None


def cbbd(path, **params):
    url = "https://api.collegebasketballdata.com" + path + "?" + urllib.parse.urlencode(params)
    return http(url, {"Authorization": "Bearer " + os.environ["CBBD_API_KEY"], "User-Agent": "hoops-draft"})


def db(path, body, method="POST", prefer="resolution=merge-duplicates"):
    key = os.environ["SUPABASE_SECRET_KEY"]
    headers = {"apikey": key, "Authorization": "Bearer " + key,
               "Content-Type": "application/json", "Prefer": prefer}
    http(os.environ["SUPABASE_URL"].rstrip("/") + "/rest/v1/" + path, headers, body, method)


def upsert(table, rows, **kw):
    for i in range(0, len(rows), 500):
        db(table, rows[i:i + 500], **kw)


def num(x):
    return x or 0


def player_row(p):
    g = p["games"] or 1
    pts, reb, ast = num(p["points"]), num(p["rebounds"]["total"]), num(p["assists"])
    fp = pts + 1.2 * reb + 1.5 * ast + 3 * num(p["steals"]) + 3 * num(p["blocks"]) - num(p["turnovers"])
    return {"id": p["athleteId"], "name": p["name"], "team": p["team"], "position": p["position"],
            "ppg": round(pts / g, 1), "rpg": round(reb / g, 1), "apg": round(ast / g, 1),
            "fp_avg": round(fp / g, 2)}


def stat_row(game, p):
    day = game_day(game["startDate"])
    def shot(key):
        s = p.get(key) or {}
        return int(num(s.get("made"))), int(num(s.get("attempted")))

    (fgm, fga), (tpm, tpa), (ftm, fta) = map(shot, ("fieldGoals", "threePointFieldGoals", "freeThrows"))
    return {"opponent": game.get("opponent"),
            "site": "neutral" if game.get("neutralSite") else "home" if game.get("isHome") else "away",
            "minutes": int(num(p.get("minutes"))), "fgm": fgm, "fga": fga,
            "tpm": tpm, "tpa": tpa, "ftm": ftm, "fta": fta,
            "game_id": game["gameId"], "player_id": p["athleteId"], "game_date": day.isoformat(),
            "ncaa": (game.get("tournament") or "").upper() == "NCAA",
            "pts": int(num(p["points"])), "reb": int(num(p["rebounds"]["total"])),
            "ast": int(num(p["assists"])), "stl": int(num(p["steals"])),
            "blk": int(num(p["blocks"])), "tov": int(num(p["turnovers"]))}


BLANK = (None, "", "NA", "ATH")  # what the stats feed says when it doesn't know a position


def known_positions():
    key = os.environ["SUPABASE_SECRET_KEY"]
    base = os.environ["SUPABASE_URL"].rstrip("/") + "/rest/v1/players?select=id,position&position=not.in.(%22%22,NA,ATH)&order=id&limit=1000&offset="
    found = []
    while page := http(base + str(len(found)), {"apikey": key, "Authorization": "Bearer " + key}):
        found += page
    return {p["id"]: p["position"] for p in found}


def players():
    rows = {}
    for conf in cbbd("/conferences"):
        for p in cbbd("/stats/player/season", season=SEASON, conference=conf["abbreviation"]):
            rows[p["athleteId"]] = player_row(p)
    # The feed leaves many positions blank, so keep the ones we already found.
    known = known_positions()
    for r in rows.values():
        if r["position"] in BLANK:
            r["position"] = known.get(r["id"], r["position"])
    upsert("players", list(rows.values()))
    print(f"{len(rows)} players")


def games(days):
    now = datetime.now(timezone.utc)
    stats, seen = {}, {}
    for i in range(days):
        end = now - timedelta(days=i)
        for game in cbbd("/games/players", season=SEASON,
                         startDateRange=(end - timedelta(days=1)).isoformat(), endDateRange=end.isoformat()):
            for p in game["players"]:
                if not p.get("minutes"):
                    continue
                seen[p["athleteId"]] = {"id": p["athleteId"], "name": p["name"],
                                        "team": game["team"], "position": p["position"]}
                stats[game["gameId"], p["athleteId"]] = stat_row(game, p)
    # Add anyone missing from the pool without overwriting existing averages.
    upsert("players", list(seen.values()), prefer="resolution=ignore-duplicates")
    upsert("game_stats", list(stats.values()))
    print(f"{len(stats)} stat lines")


def finals():
    """Post scores soon after games end. The morning sync checks them again."""
    key = os.environ["SUPABASE_SECRET_KEY"]
    waiting = http(os.environ["SUPABASE_URL"].rstrip("/") + "/rest/v1/rpc/finals_due", {"apikey": key, "Authorization": "Bearer " + key})
    if not waiting:
        return print("no finished games to load")  # saves a call to the stats feed
    now, stats, done = datetime.now(timezone.utc), {}, set()
    for game in cbbd("/games/players", season=SEASON, startDateRange=(now - timedelta(hours=7)).isoformat(), endDateRange=now.isoformat()):
        rows = [stat_row(game, p) for p in game["players"] if p.get("minutes")]
        if rows and game["gameId"] in waiting:
            done.add(game["gameId"])
            stats.update({(r["game_id"], r["player_id"]): r for r in rows})
    known = known_ids() if stats else set()
    upsert("game_stats", [r for (_, player), r in stats.items() if player in known])
    upsert("final_games", [{"game_id": g} for g in done])
    print(f"{len(done)} of {len(waiting)} games finished, {len(stats)} stat lines")


def known_ids():
    key = os.environ["SUPABASE_SECRET_KEY"]
    base = os.environ["SUPABASE_URL"].rstrip("/") + "/rest/v1/players?select=id&order=id&limit=1000&offset="
    ids = set()
    while True:
        page = http(base + str(len(ids)), {"apikey": key, "Authorization": "Bearer " + key})
        if not page:
            return ids
        ids.update(r["id"] for r in page)


def rosters():
    colors = [{"team": t["school"], "color": t.get("primaryColor"), "secondary": t.get("secondaryColor")}
              for t in cbbd("/teams", season=SEASON)]
    upsert("team_colors", list({c["team"]: c for c in colors}.values()))
    known, rows = known_ids(), {}
    for team in cbbd("/teams/roster", season=SEASON):
        for p in team["players"]:
            if p["id"] not in known:
                continue
            home = p.get("hometown") or {}
            place = ", ".join(x for x in (home.get("city"), home.get("state") or home.get("country")) if x)
            rows[p["id"]] = {"id": p["id"], "name": p["name"], "team": team["team"], "jersey": p.get("jersey"),
                             "height": int(p["height"]) if p.get("height") else None, "hometown": place or None}
    upsert("players", list(rows.values()))
    print(f"{len(colors)} teams, {len(rows)} roster entries")


def game_day(start):
    return datetime.fromisoformat(start.replace("Z", "+00:00")).astimezone(ET).date()


def schedule(check=False):
    """Who plays when, so people can see it before they set a lineup."""
    today = datetime.now(ET).date()
    monday = today - timedelta(days=today.weekday())
    last = monday + timedelta(days=20)
    rows = {}
    for g in cbbd("/games", season=SEASON, startDateRange=monday.isoformat() + "T05:00:00Z",
                  endDateRange=(last + timedelta(days=1)).isoformat() + "T05:00:00Z"):
        if g.get("status") in ("cancelled", "postponed"):
            continue
        day = game_day(g["startDate"])
        for team, opponent, site in ((g["homeTeam"], g["awayTeam"], "home"), (g["awayTeam"], g["homeTeam"], "away")):
            if team:
                rows[g["id"], team] = {"game_id": g["id"], "team": team, "opponent": opponent, "game_date": day.isoformat(),
                                       "site": "neutral" if g.get("neutralSite") else site,
                                       "starts_at": None if g.get("startTimeTbd") else g["startDate"]}
    print(f"{len(rows)} team games from {monday} to {last}")
    if check:
        print(list(rows.values())[:4])
    elif rows:
        # Games move and get called off, so replace the whole window. It happens in one step, so a failed load leaves the old schedule in place.
        db("rpc/replace_schedule", {"p_from": monday.isoformat(), "p_games": list(rows.values())})


def lineups():
    db("rpc/lock_robots", {})
    print("robots set")


def bots():
    db("rpc/bot_moves", {})
    print("robot moves done")


def plain(name):
    text = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode().lower()
    return "".join(c for c in text if c.isalnum())


# Teams ESPN calls something else, ours second.
ESPN_NAMES = {"lsuneworleans": "neworleans", "stthomas": "stthomasminnesota"}


def espn_match(p, roster):
    """The same player on ESPN: the same name, or the same number and height with part of the name in common."""
    same = [a for a in roster if plain(a["displayName"]) == plain(p["name"])]
    if not same and p["jersey"] and p["height"]:
        words = {plain(w) for w in p["name"].split()} - {"jr", "sr", "ii", "iii", "iv", ""}
        same = [a for a in roster if a.get("jersey") == p["jersey"] and a.get("height") == p["height"]
                and words & {plain(w) for w in a["displayName"].split()}]
    return same[0] if len(same) == 1 else None


def positions(check=False):
    """Fill in positions our stats feed leaves blank, from ESPN's team rosters."""
    key = os.environ["SUPABASE_SECRET_KEY"]
    base = os.environ["SUPABASE_URL"].rstrip("/") + "/rest/v1/players?select=id,name,team,jersey,height&or=(position.is.null,position.in.(%22%22,NA,ATH))&order=id&limit=1000&offset="
    blank = []
    while page := http(base + str(len(blank)), {"apikey": key, "Authorization": "Bearer " + key}):
        blank += page
    teams = {}
    for p in blank:
        teams.setdefault(plain(p["team"]), []).append(p)
    espn = "https://site.api.espn.com/apis/site/v2/sports/basketball/mens-college-basketball/teams"
    rows = []
    for t in http(espn + "?limit=500", {})["sports"][0]["leagues"][0]["teams"]:
        name = plain(t["team"]["location"])
        missing = teams.get(ESPN_NAMES.get(name, name))
        if not missing:
            continue
        try:
            roster = http(f"{espn}/{t['team']['id']}/roster", {}).get("athletes", [])
        except OSError:
            continue  # try this team again next week
        roster = [{**a, "spot": (a.get("position") or {}).get("abbreviation")} for a in roster]
        if len({a["spot"] for a in roster}) < 2:
            continue  # Siena lists everyone as a guard, even a 7-footer, so theirs still fit any spot
        for p in missing:
            a = espn_match(p, roster)
            if a and a["spot"] in ("G", "PG", "SG", "F", "SF", "PF", "C"):
                rows.append({"id": p["id"], "name": p["name"], "team": p["team"], "position": a["spot"]})
    print(f"{len(rows)} of {len(blank)} missing positions found")
    if not check:
        upsert("players", rows)


def check():
    """Look at the schedule, missing positions and last year's tournament without saving anything."""
    schedule(check=True)
    positions(check=True)
    check_march()


def bracket_teams(games):
    """Every team in the NCAA tournament so far, its seed, and the day it lost."""
    teams = {}
    for g in games:
        if (g.get("tournament") or "").upper() != "NCAA":
            continue
        home, away = num(g.get("homePoints")), num(g.get("awayPoints"))
        over = g.get("status") == "final" and home != away
        for side, lost in (("home", home < away), ("away", away < home)):
            if not g.get(side + "Team"):
                continue
            t = teams.setdefault(g[side + "Team"], {"team": g[side + "Team"], "seed": None, "out_on": None})
            t["seed"] = t["seed"] or g.get(side + "Seed")
            if over and lost:
                t["out_on"] = game_day(g["startDate"]).isoformat()
    return teams


def march():
    """Load the bracket and who's been knocked out, then run Takeover."""
    today = datetime.now(ET).date()
    if not datetime(SEASON, 3, 14).date() <= today <= datetime(SEASON, 4, 12).date():
        return print("no tournament today")
    teams = bracket_teams(cbbd("/games", season=SEASON, startDateRange=f"{SEASON}-03-14T05:00:00Z",
                               endDateRange=f"{SEASON}-04-12T05:00:00Z"))
    # Optional: teams typed in by hand, in case the feed is late with the bracket.
    for line in Path(__file__).with_name("tournament_teams.txt").read_text().splitlines():
        name, _, seed = line.partition(",")
        if name.strip() and not name.startswith("#"):
            t = teams.setdefault(name.strip(), {"team": name.strip(), "seed": None, "out_on": None})
            t["seed"] = t["seed"] or (int(seed) if seed.strip().isdigit() else None)
    if teams:
        db("rpc/load_bracket", {"p_teams": list(teams.values())})
    print(f"{len(teams)} tournament teams, {sum(t['out_on'] is not None for t in teams.values())} knocked out")
    db("rpc/finish_drafts", {})
    db("rpc/run_takeovers", {})


def check_march():
    """Read a finished tournament without saving anything, to prove the feed has what Takeover needs."""
    year = SEASON - 1
    games = cbbd("/games", season=year, startDateRange=f"{year}-03-14T05:00:00Z", endDateRange=f"{year}-04-12T05:00:00Z")
    ncaa = [g for g in games if (g.get("tournament") or "").upper() == "NCAA"]
    teams = bracket_teams(games)
    days = {}
    for g in ncaa:
        days[game_day(g["startDate"]).isoformat()] = days.get(game_day(g["startDate"]).isoformat(), 0) + 1
    print(f"{len(ncaa)} NCAA games, {len(teams)} teams, {sum(bool(t['seed']) for t in teams.values())} with seeds, still in:",
          [t["team"] for t in teams.values() if not t["out_on"]], days)
    print("fields:", {k: ncaa[0].get(k) for k in ("status", "tournament", "homeTeam", "homeSeed", "homePoints")} if ncaa else None)
    lines = cbbd("/games/players", season=year, startDateRange=f"{year}-03-19T12:00:00Z", endDateRange=f"{year}-03-20T11:00:00Z")
    print("box scores by tournament:", {k: sum(g.get("tournament") == k for g in lines) for k in {g.get("tournament") for g in lines}})


def practice():
    """Last year's finished tournament, for the practice Takeover: four players a team, their averages going in, and what they did."""
    year = SEASON - 1
    span = {"season": year, "startDateRange": f"{year}-03-14T05:00:00Z", "endDateRange": f"{year}-04-12T05:00:00Z"}
    bracket = cbbd("/games", **span)
    teams = bracket_teams(bracket)
    first = min(d for d in (game_day(g["startDate"]) for g in bracket if (g.get("tournament") or "").upper() == "NCAA") if d.weekday() == 3)
    # Teams that lost in the First Four never reach the first weekend.
    teams = {k: t for k, t in teams.items() if not t["out_on"] or t["out_on"] >= first.isoformat()}
    played = {}
    start = datetime.combine(first, datetime.min.time(), timezone.utc) - timedelta(days=3)
    for i in range(0, 24, 2):  # the feed limits how many box scores it returns at once
        for g in cbbd("/games/players", season=year, startDateRange=(start + timedelta(days=i, hours=8)).isoformat(),
                      endDateRange=(start + timedelta(days=i + 2, hours=8)).isoformat()):
            for p in g["players"] if (g.get("tournament") or "").upper() == "NCAA" and g["team"] in teams else []:
                if p.get("minutes"):
                    played.setdefault(p["athleteId"], {})[g["gameId"]] = stat_row(g, p)
    numbers = {p["id"]: p.get("jersey") for t in cbbd("/teams/roster", season=year) if t["team"] in teams for p in t["players"]}
    points = lambda s: s["pts"] + 1.2 * s["reb"] + 1.5 * s["ast"] + 3 * s["stl"] + 3 * s["blk"] - s["tov"]
    out = []
    for conf in cbbd("/conferences"):
        for p in cbbd("/stats/player/season", season=year, conference=conf["abbreviation"]):
            if p["team"] not in teams:
                continue
            row, march = player_row(p), list(played.get(p["athleteId"], {}).values())
            before = (p["games"] or 0) - len(march)
            if before < 10:
                continue
            less = lambda total, key: round((num(total) - sum(key(s) for s in march)) / before, 1)
            out.append({"id": row["id"], "name": row["name"], "team": row["team"], "position": row["position"], "jersey": numbers.get(row["id"]),
                        "avg": less(row["fp_avg"] * p["games"], points), "ppg": less(p["points"], lambda s: s["pts"]),
                        "rpg": less(p["rebounds"]["total"], lambda s: s["reb"]), "apg": less(p["assists"], lambda s: s["ast"]),
                        "games": [[s["game_date"], s["opponent"], round(points(s), 1)] for s in sorted(march, key=lambda s: s["game_date"]) if s["game_date"] >= first.isoformat()]})
    best = []
    for team in teams:
        best += sorted((p for p in {p["id"]: p for p in out}.values() if p["team"] == team), key=lambda p: -p["avg"])[:4]
    for t in cbbd("/teams", season=year):
        if t["school"] in teams:
            teams[t["school"]].update(color=t.get("primaryColor"), secondary=t.get("secondaryColor"))
    best = [p for p in best if p["games"]]  # hurt or away for the whole tournament
    print(json.dumps({"year": year, "teams": list(teams.values()), "players": best}, separators=(",", ":"), ensure_ascii=False))


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else "games"
    if cmd == "games":
        games(int(sys.argv[2]) if len(sys.argv) > 2 else 3)
    else:
        {"players": players, "finals": finals, "rosters": rosters, "positions": positions, "bots": bots, "schedule": schedule, "lineups": lineups, "march": march, "practice": practice, "check": check}[cmd]()
