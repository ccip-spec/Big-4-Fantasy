# Quad League

Year-long best-ball fantasy league across NFL, NBA, NHL and MLB: one slow snake draft for all four sports with a pick clock, real weekly scores from ESPN box scores, and optional waivers and trades.

Site: https://ccip-spec.github.io/big-4-fantasy/ (install it to a phone home screen: iPhone Share > Add to Home Screen; Android menu > Install app).

## One-time setup

**1. Turn on the site.** In this repo: **Settings > Pages**, Source **Deploy from a branch**, Branch **main**, folder **/ (root)**, **Save**. Live in a few minutes.

**2. Pick the database.** Use a Supabase project you already have (the free plan allows two). Everything for this league goes into its own schema called `quad`, so it never touches that project's other tables.

**3. Load the tables.** In that project: **SQL Editor** > **New query**. Open `supabase/schema.sql` in this repo, click the copy icon above the file, paste into the query box, **Run**. Expect "Success. No rows returned". Then **Project Settings > Data API**, find **Exposed schemas**, add `quad` to the list and **Save**.

**4. Connect the site.** Supabase **Project Settings > API Keys**: copy the **Project URL** and the **anon public** key (newer projects call it **Publishable**). In this repo open `config.js`, click the pencil, paste them between the quotes on the `url:` and `anonKey:` lines, **Commit changes**.

**5. Turn on the jobs.** Same Supabase page: copy the **service_role** key (newer projects: **Secret** key). It is secret: never put it in `config.js` or send it to anyone. In this repo: **Settings > Secrets and variables > Actions > New repository secret**, twice:

| Name | Value |
|---|---|
| `SUPABASE_URL` | the Project URL |
| `SUPABASE_SERVICE_KEY` | the service_role / Secret key |

Then **Actions** tab: open **Draft clock and transactions**, **Scoring** and **Refresh player data** and click **Run workflow** on each. All three should finish green.

**5b. Reliable timers.** GitHub's own schedules run late or not at all, so Supabase starts the jobs: follow the steps at the top of `supabase/cron.sql` (make a GitHub token with Actions read/write on this repo, paste it into the file in the SQL Editor, Run). Then the clock and transactions run every 10 minutes, scoring every morning, player data every Monday.

**6. Start a league.** Open the site, **Create a league**, then send each person their link from the League tab. Anyone with a team's link acts for that team, so send links privately.

## How it works

- `index.html`, `league.js`, `style.css`: the site. It talks to the database only through the functions in `supabase/schema.sql`; with the public key, tables can't be read or written directly.
- `engine.js`: rules, roster slots, projections, the exact best-ball lineup solver, draft logic. `pool-data.js`: the player pool (ESPN stats, injuries, ADP, schedules).
- `clock.js`: pick deadlines (the clock stops midnight-8am Eastern when that option is on). `weeks.js`: league weeks and when roster moves take effect.
- `scripts/tick.js` (every 10 min): makes auto-draft picks and picks for expired clocks (`autopick.js`), then decides waiver claims and carries out accepted trades (`transactions.js`).
- `scripts/score.js` (daily): pulls each rostered player's ESPN game log, scores every game, buckets games into league weeks (NBA/NHL/MLB Monday-Sunday, NFL Tuesday-Monday), counts a player only for weeks his team held him the whole week, solves each best-ball lineup and writes the weekly scores. It also commits a weekly heartbeat so GitHub keeps the schedules running.
- `scripts/data/refresh.py` (Mondays): rebuilds `pool-data.js` from ESPN: season stats (this season blended with last at 60%), injuries, club records and coaches, ESPN ADP. Keeps the calendars and club schedules, and never drops a player who was already in the pool, so league rosters stay valid all season.
- Coaches package: when a team fills a sport's 10-man lineup it gets a free pick of that sport's coach (team) right away; it doesn't use a turn and the next drafter's clock starts as usual. In each sport, the team that filled its lineup first picks its coach first. An untaken coach pick is made automatically after one pick-clock length. Coaches are paid from real results (`scripts/coaches.js`, run by the scoring job) in the week that sport's title is decided: playoffs or miss, final, title, bottom 3.
- Prospects: type a name and sport, the site finds him on ESPN (college or pro) and stores his ESPN id; ESPN keeps that id when he turns pro, so his pro games score automatically.
- League points (engine.js EQUAL / IMPACT / multFor): EQUAL makes an average team's season total the same in all four sports (recalibrate with node scripts/calibrate.js after a big data change); IMPACT then tilts each sport so every sport decides about a quarter of the title and the top players line up across sports (baseball ends up with the most points). Football is full PPR.
- Next season: the commissioner starts it from Settings once the draft is done. Redraft runs it back with a full draft; keepers and dynasty carry each team's chosen keepers (picked on My team) as picks of kind `keeper`, and the new draft fills only the open spots. Team and commissioner codes move to the new season.
- weekly-data.js (built by scripts/research.js): every player's points per week for the last 70 weeks. It drives the By week tab on player cards and the test year: until a league's own year has scores, the site replays last year's real weeks on the current rosters (standings, This week, sport sections).
- Tabs: Draft board and Queue only while drafting; Activity is chat plus latest picks or transactions; Settings is the commissioner's only. Your picture in the header opens your account (name, photo, team name).
- The site polls a tiny fingerprint of the league every 15 seconds and only downloads the full league when it changes, so a draft uses little of the database's free bandwidth.
- `dev/`: local stand-in for Supabase plus tests (`dev/up.sh`, then `node dev/e2e.js`, `node dev/jobs-test.js`, `node dev/tx-test.js`, `node dev/coach-test.js`; needs Postgres on port 5433).
