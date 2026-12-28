"""Pull players and box scores from CollegeBasketballData.com into Supabase.

Env: CBBD_API_KEY, SUPABASE_URL, SUPABASE_SECRET_KEY
  python sync_stats.py players          # load / refresh the player pool (~35 API calls)
  python sync_stats.py games [DAYS]     # box scores for the last DAYS days (default 3)
  python sync_stats.py rosters          # jersey numbers, heights, hometowns, team colors (2 calls)
  python sync_stats.py bots             # robot add/drops
  python sync_stats.py tournament       # flag teams listed in tournament_teams.txt
"""
import json, os, sys, urllib.parse, urllib.request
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
    day = datetime.fromisoformat(game["startDate"].replace("Z", "+00:00")).astimezone(ET).date()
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


def players():
    rows = {}
    for conf in cbbd("/conferences"):
        for p in cbbd("/stats/player/season", season=SEASON, conference=conf["abbreviation"]):
            rows[p["athleteId"]] = player_row(p)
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


def bots():
    db("rpc/bot_moves", {})
    print("robot moves done")


def tournament():
    path = Path(__file__).with_name("tournament_teams.txt")
    teams = [t.strip() for t in path.read_text().splitlines() if t.strip() and not t.startswith("#")]
    db("players?in_tournament=is.true", {"in_tournament": False}, method="PATCH")
    for t in teams:
        db("players?team=eq." + urllib.parse.quote(t), {"in_tournament": True}, method="PATCH")
    print(f"flagged {len(teams)} teams")


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else "games"
    if cmd == "games":
        games(int(sys.argv[2]) if len(sys.argv) > 2 else 3)
    else:
        {"players": players, "rosters": rosters, "bots": bots, "tournament": tournament}[cmd]()
