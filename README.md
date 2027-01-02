# Heave

A public college basketball fantasy site with two separate games: a season draft league and Takeover, a March knockout game. Free to play.

## Setup (about 30 minutes)

1. **Database.** Create a free project at supabase.com. Open SQL Editor, paste all of `supabase/schema.sql`, run it.
2. **Sign-ups.** In Authentication settings for the Email provider, turn **Confirm email** off. The built-in mailer only allows 2 emails an hour.
3. **Website keys.** Copy the Project URL and the **publishable (anon)** key into `docs/config.js`.
4. **GitHub.** Create a repository and upload everything here, including the hidden `.github` folder (`git push` is the reliable way).
5. **Stats key.** Get a free key at collegebasketballdata.com/key.
6. **Secrets.** In the repo: Settings > Secrets and variables > Actions. Add `CBBD_API_KEY`, `SUPABASE_URL` and `SUPABASE_SECRET_KEY` (the secret / service_role key). The secret key goes here only, never in a file.
7. **Load data.** Actions tab > Sync stats > Run workflow > `players`. Then run `games` with days = 7.
8. **Publish.** Settings > Pages > Deploy from a branch > `main`, folder `/docs`. GitHub shows your public address.

Test with two accounts in two browsers before sharing the link.

## Scoring
Points 1, rebounds 1.2, assists 1.5, steals 3, blocks 3, turnovers -1.

## In March
The morning sync loads the bracket after it comes out on March 14, then tracks who's been knocked out. To load it the same night, run the `march` job. If the stats feed is late, list the teams in `scripts/tournament_teams.txt` first. Takeover drafts have to start by March 17, and any still going on the morning of March 18 finish themselves.

## How the site is laid out
`docs/shell.js` draws the league switcher and menus. Inside a league there are four main tabs: My team (`#squad/ID`, the list is in `docs/roster.js`), Matchup (`#league-ID`), Players (`#players/ID`) and League (`#table/ID`). Phones get bottom tabs and can swipe between them (`docs/swipe.js`), computers get a side menu. The menu lists your leagues with scores, from the same `myLeagues()` answer Home uses. An orange dot means something needs you. Practice games are together at `#practice-games`.

## Limits to know
- Supabase pauses free projects that sit unused for a week; restore it from the dashboard.
- Keep it free. Entry fees or prizes bring in contest and gambling laws.

## Player profiles
New installs: run `supabase/profiles.sql` after `supabase/schema.sql`. Then run the Sync stats workflow with job `rosters`, and once with job `games` and days `60` to fill in the season.

## Robot opponents
Run `supabase/bots.sql` after `supabase/profiles.sql`.

## Draft room
Run `supabase/draft.sql` after `supabase/bots.sql`.

## Pick clock
Run `supabase/timer.sql` after `supabase/draft.sql`.

## Add/drop
Run `supabase/moves.sql` after `supabase/timer.sql`. The daily sync then makes the robots' moves.

## Password reset emails
Supabase only emails project members until you add custom SMTP (Authentication > Emails). Also set the site URL under Authentication > URL Configuration.

## Team customization
Run `supabase/custom.sql` after `supabase/moves.sql`.

## Trades
Run `supabase/trades.sql` after `supabase/custom.sql`.

## Sign in with Google
Turn on Google under Authentication > Providers in Supabase, with a client ID and secret from the Google Auth Platform. The site shows the button once it is on.

## Sign in with Apple
Needs a paid Apple Developer account. In Apple's console, make an App ID with Sign in with Apple, a Services ID that returns to `https://<project>.supabase.co/auth/v1/callback`, and a signing key. Turn on Apple under Authentication > Providers in Supabase, with the Services ID first in the Client IDs list. The site shows the button once it is on. **The secret made from the key expires every 6 months**, and Apple sign in stops working until you make a new one.

## Account page
Run `supabase/account.sql` after `supabase/trades.sql`.

## Draft list
Run `supabase/queue.sql` after `supabase/account.sql`. It saves the players each team wants next. Autopick and the clock use that list first.

## Lineups
Run `supabase/lineups.sql` after `supabase/queue.sql`, then the **schedule** and **positions** jobs in the Sync stats action. Takeover teams draft 10 players and set a five with a captain each weekend. The morning sync loads the next three weeks of games. Missing positions come from ESPN's team rosters; a player with none fits any spot. The weekly **players** job keeps the positions already found.

## Takeover
Run `supabase/takeover.sql` after `supabase/lineups.sql`. The daily sync's `march` step moves players the morning after each weekend: March 18 to 21, March 25 to 28 and April 3 to 5. It waits if a loser or a box score is still missing.

## Practice Takeover
`#practice-takeover` plays a sped-up Takeover with last year's tournament, all in the browser (`docs/practice-march.js`). Its data is `docs/last-march.json`. To refresh it for a new season, run the **practice** job in the Sync stats action and save the line it prints.

## Scores after each game
Run `supabase/live.sql` after `supabase/takeover.sql`. The **Scores** action runs every half hour in the afternoon and evening, and loads box scores for finished games that have a player someone owns. The morning sync checks them again. The free stats feed has no stats while a game is being played.

## Live scores
Scores during games come from [Highlightly](https://highlightly.net/nba-api/).
1. Save the API key as `HIGHLIGHTLY_KEY` in Supabase under Edge Functions, Secrets.
2. Run `supabase/live-feed.sql` after `supabase/live.sql`.
3. Deploy `supabase/functions/live-scores` with JWT checking off. It checks its own password, which is in the `live_runs` table.
4. Call it once with `{"teams":true}` to match our teams to theirs.
5. Run `supabase/live-timer.sql`. It checks every minute whether a game with an owned player is on.

Run `supabase/live-pace.sql` after `supabase/lock-in.sql`. It spreads the plan's daily calls over the games until the count starts over at midnight UTC, skips leagues that haven't started, and tells the site when scores are running behind. On a plan of 100 calls a day or fewer it only follows the starters in matchups with a real person. A bigger plan turns that off by itself.

Updates come once a minute if the plan allows it, and further apart when calls are running low. If the live feed stops, the Scores action still loads each game after it ends.

## Game night
Run `supabase/moments.sql` after `supabase/live-timer.sql`. Each live update saves a moment when a player gains 4 or more fantasy points. `docs/gamenight.js` draws the chance to win, the projected finish, big moments, reactions and the row of games. The chance to win comes from playing out the rest of the week 3,000 times with each player's average and usual ups and downs.

## Tip-off locks and captains
Run `supabase/daily.sql` after `supabase/moments.sql`. It locks players at tip-off (`tipped`) and keeps the weekly captain in `captains`. It also held an older set of season rules, which `supabase/retire-old.sql` takes out at the end.

## Lock-In leagues
Run `supabase/lock-in.sql` after `supabase/job-timer.sql`. Every season league uses it (`leagues.lock_in`). Teams draft 11 players, start 7 (3 guards, 3 forwards or centers, 1 of any position) and have one extra IR spot. One game from each starter counts a week: the one the manager locks in, or the last one they played. `stints` holds when each player was a starter, `locks` the locked games, and `spots_now` where every spot stands. Teams get 4 adds a week, and a dropped player waits a day for claims, which go to the team that has waited longest since its last one. Robots lock their scores each morning, and reminders go out before a good score runs out. The screens are in `docs/lockin.js`, and `rideValue` there must match `ride_value` in the database.

Then run `supabase/lock-odds.sql`, which tunes `ride_value` to this season's games. The lock or wait odds are worked out on the page (`beatChance` in `docs/lockin.js`) and shown in tenths, because that's how exact they are.

## Trading cards
`docs/card.js` draws each player's card on a canvas, so the player page and the shared picture are the same. It uses the jersey from `kit` in `docs/app.js`, the style and form from `player_looks`, and the best game from the game log. No database changes.

## The look

The page glows in team colors. `docs/lights.js` picks them: a matchup gets two spotlights, one per team, and every other page gets your team's one color. Signed out, it uses Heave's red and blue. Colors are darkened until white text is easy to read on them, and paler versions are used for scores. If two teams have nearly the same color, the second one uses its trim color. The rest of the styling is in `docs/styles.css`.

## A first visit

`docs/practice.js` has the one minute practice round (`#practice`) and the short way into a first league (`#start`). Practice needs no account and saves nothing to the database. It offers players from the top projections and replays their last two real games as a week. Notes like "finished practice" and "seen this tip" are kept on the device. `#start` uses the same database functions as the league pages: create a league, add robots, start the draft and make picks.

## Public leagues

Run `supabase/public.sql` after `supabase/daily.sql` and `supabase/live-timer.sql`. A public league has no commissioner (`owner` is null) and `is_public` is true. `join_public` puts people in tonight's league, 8 to a league. Two timers run it: `public-leagues` starts the 9 PM Eastern drafts every minute they're due and picks for anyone whose clock ran out, and `quiet-teams` hands a team to a robot after two weeks away. Other leagues only show up in lists when their commissioner turns that on (`listed`). The pages are in `docs/public.js`.

## Reminders

`supabase/reminders.sql` (run after `safety.sql`) decides who to remind each minute, and `supabase/functions/remind` sends it. Deploy the function with JWT checks off; it only answers the database's own password. It makes its signing keys the first time it runs, and they stay in the database. Browsers show reminders through `docs/sw.js`. iPhones need Heave on the Home Screen first.

## Player alerts
Run `supabase/alerts.sql` after `supabase/injuries.sql`, then deploy `functions/remind` again. It adds two reminders with their own switches: a starter reaching 40 fantasy points (once per game, three a day at most, none after 11 PM Eastern) and a 9 AM Eastern update. Season leagues only. It also puts an emoji in front of every reminder (`reminder_emoji`, by the first word of its `ref`). Big games can only be as quick as the live scores, which slow down to save calls on a busy night.

## Weekly game plan
`docs/plan.js` is the page behind `#plan/<league>`, for Lock-In leagues. `planMoves` picks the moves from the same numbers My team uses: `est` from `spots_now` and `rideValue`. A pickup only shows if they'd start and add at least a point. A lock-in number is the score where the odds screen turns to "We'd lock it in" (`lockAt`). A league's own starters, adds, scoring and last day come from `docs/rules.js`. Run `supabase/game-plan.sql` after `supabase/commissioner.sql`, so Monday's 9 AM update opens the plan.

## One set of season rules
On a new install, run `supabase/retire-old.sql` last. The earlier files build on two older ways to play a season, and this takes them out, so season leagues are Lock-In and March leagues are Takeover. It stops if a league on the older rules still exists.

Then run `supabase/robot-pickups.sql`. It makes the robots' daily pickups quicker, with the same choices, so they finish inside the database's 8 second limit.

## Chat and recap

`supabase/chat.sql` (run after `reminders.sql`) holds league chat. Only people in a league can read it, and nothing reads the table directly. Leagues that strangers can join only get ready-made lines. Reported messages show up at `#reports`. A recap link is posted each Monday at 10 AM Eastern; the recap page (`docs/chat.js`) works itself out from the scores.

## Safety

`supabase/safety.sql` (run after `public.sql`) refuses rude names, takes reports and lets admins settle them. The words themselves live only in the database table `blocked_words`, because this repository is public. Without them, only links and names like "Heave Support" are refused.

- Reports: people tap Report next to a team or league. Admins see them at `#reports`. To make someone an admin, add their user id to the `admins` table.
- A name reported by three people is swapped for a plain one until an admin looks.
- `contact` in `docs/config.js` is the email address shown on the Privacy and Fair play pages. Leave it out to show none.

## Before publishing

Run `python scripts/stamp.py`. It adds a fingerprint to each file's address in `docs/index.html`, so nobody is left looking at an old copy. Browsers keep files from heavehoops.app for 4 hours.

## Scouting
Run `supabase/scout.sql` after `supabase/chat.sql`. Once an hour it works out each player's form, minutes, schedule and matchups for the Players tab (`docs/scout.js`). To update it right away, run `select public.refresh_scouting();`.

## Player cards

Run `supabase/cards.sql` after `supabase/lock-in.sql`, then `supabase/faces.sql`. The first works out what each player does best (`signatures`, once an hour) and the cards each team has earned (`earned_cards`). The second says how the block characters look. The levels and their points are at the top of `docs/levels.js`; the lowest one is in `cards.sql` too. To turn one player's character back into the plain gray one, run `update faces set hidden = true where player_id = 123;`.

Run `supabase/collection.sql` after `supabase/faces.sql`. Twice an hour it saves the cards people earn to their accounts (`collected`), so they last after the league ends. `docs/collection.js` shows them at `#collection`, and `#collection/<code>` is the link someone chose to share.

## Injury tags
Run `supabase/injuries.sql` after `supabase/collection.sql`. Admins mark players Out or Questionable by hand in the Injuries box on the manager's Players page, and everyone sees the tag beside the player's name. A tag comes off once the player gets into a game that started after it was set. ESPN's college feed lists no injuries (checked December 30, 2026: all 365 teams), so nothing is loaded from there. Players who missed their team's last two games are tagged Inactive on their own, by the same rule that lets them go on IR (`missed_games`); the list is worked out every 10 minutes. The tags don't change scores, projections or robots. The code is in `docs/injuries.js`.

Then run `supabase/lock-in-fixes.sql`, which corrects several functions from `lock-in.sql` and repairs any starting seven that breaks the position rules.

Then run `supabase/skip-hurt.sql`, after `supabase/injuries.sql`. It makes the advice, Fill my starters and robots in Lock-In leagues pass over anyone marked Out or Inactive.

## Owner page
Run `supabase/owner.sql` after `supabase/scout.sql`. Admins (the `admins` table) see sign ups, visits and leagues at `#owner`. Visits are kept only as daily totals in `site_counts`, and an admin's own visits aren't counted.

Run `supabase/speed.sql` after `supabase/owner.sql`. It makes projections quicker to look up, with the same answers.

`docs/quick.js` keeps the last answers from the database, so pages open right away and then update if something changed. Every read goes through `q` in `docs/app.js`. A new database function that only reads should be added to `QUICK_RPCS`; any other call makes the next page wait for fresh answers. `docs/nav.js` slides pages in and remembers how far down each one was.

## Manager view
Run `supabase/manager.sql` after `supabase/owner.sql`, `supabase/job-timer.sql` and `supabase/live-pace.sql`. Anyone in the `admins` table gets different screens instead of the game (`docs/manager.js`): what needs a look, every league, players and people, how scores are coming in, reports, and the owner page as Numbers. Admins can't join or start a league, and the database refuses it too. A team an admin already has isn't touched, so move or remove those by hand.

## Feedback
Run `supabase/feedback.sql` after `supabase/manager.sql`, and before putting the site's side live. People send a private note from the You page (`docs/feedback.js`), and season players are asked once, after their first week, if they'd play again. Managers read both at `#feedback`, next to Reports. A note carries the last four pages the person opened. Deleting an account deletes its feedback.

## Commissioner tools
Run `supabase/commissioner.sql` once, after `skip-hurt.sql`, `lock-odds.sql`, `live-pace.sql`, `speed.sql` and `alerts.sql`, and before putting the site's side live. It lets whoever made a Lock-In league change its rules at `#rules/<league>`. `set_rules` is the only way in, and it decides what can still change: scoring and roster spots until the draft starts, the draft time and playoffs until Week 1, and adds, the trade deadline and the name any time. Every change is posted in the league's chat. Public leagues and older leagues keep fixed rules.

A league with its own scoring has seven numbers in `leagues.scoring`, and `league_fp` works out its points from the box scores. Leagues on Heave scoring leave it empty and use the stored `fp`, so they're as quick as before. `league_pool` and `league_scouting` are `draft_pool` and `scouting` in one league's points. On the site, `docs/rules.js` has the same helpers (`pointsIn`, `poolOf`, `spotsOf`). Card levels and big-game alerts use Heave scoring everywhere. A league with a draft time (`drafts_at`) starts by itself, through `public_tick`.

## Mock draft
`#mock` (`docs/mock.js`) runs the real draft room against robots. Everything happens in the browser, so it needs no account and saves nothing to the database.

## Loading the schedule
Run `supabase/schedule.sql` after `supabase/injuries.sql`. The daily sync's `schedule` step uses it to swap in the next three weeks of games in one step, so a failed load leaves the old schedule in place.

## Invite links
`functions/join/[id].js` answers `/join/<league id>` on Cloudflare. It gives texts and social apps the league's name and a picture (`docs/invite.jpg`, or `invite-march.jpg` for Takeover), then sends people to the league. `/instagram` and `/tiktok` (`docs/_redirects`) are the links for Heave's own pages there, so the owner page can count them.

## Starting jobs on time
GitHub can start scheduled jobs hours late, so the database starts them. Deploy `supabase/functions/start-job` with JWT checks off, save a GitHub key as the function secret `GITHUB_KEY` (fine-grained, only this repository and the backups one, Actions read and write), then run `supabase/job-timer.sql`. GitHub's own schedule stays on as a spare. **The key expires**, and GitHub emails you before it does: make a new one and save it over the old one.

A friend's invite page is in `docs/join.js`. Someone new names their team first, and the name waits on their device (`heave-joining`, for a day) while they sign up, then `finishJoin` puts them in the league. The one-choice try-out on the front page is `tryOne` in `docs/home.js`, and the steps Today shows before Week 1 are `firstSteps` in `docs/tiles.js`.
