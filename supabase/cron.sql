-- Reliable timers for the jobs. GitHub's own schedules run late or not at all, so Supabase starts
-- the three GitHub Actions jobs itself (pg_cron + pg_net): the draft clock and transactions every
-- 10 minutes, scoring every morning, player data on Mondays.
--
-- One-time setup (about 3 minutes):
--  1. Make a GitHub token: https://github.com/settings/personal-access-tokens/new
--     Token name: quad-league-timer. Expiration: 1 year (or no expiration).
--     Repository access: Only select repositories > big-4-fantasy.
--     Permissions > Repository permissions > Actions: Read and write. Generate token and copy it.
--  2. Supabase: SQL Editor > New query > paste all of this file, replace PASTE_TOKEN_HERE below
--     with the token (keep the quotes), Run. Expect "Success".
-- Run it again any time to replace the token. Check it works: Database > Cron Jobs (or
-- "select * from cron.job_run_details order by start_time desc limit 5;"), and the repo's Actions tab
-- shows runs started by "workflow_dispatch".

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- the token lives in Supabase Vault, not in this file or any table the site can read
select vault.create_secret('PASTE_TOKEN_HERE', 'quad_github_token')
  where not exists (select 1 from vault.secrets where name = 'quad_github_token');
select vault.update_secret((select id from vault.secrets where name = 'quad_github_token'), 'PASTE_TOKEN_HERE')
  where 'PASTE_TOKEN_HERE' <> 'PASTE_' || 'TOKEN_HERE';

create or replace function quad.start_job(p_workflow text) returns bigint language sql security definer set search_path = public as $$
  select net.http_post(
    url := 'https://api.github.com/repos/ccip-spec/big-4-fantasy/actions/workflows/' || p_workflow || '/dispatches',
    body := '{"ref": "main"}'::jsonb,
    headers := jsonb_build_object('Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'quad_github_token'),
                                  'Accept', 'application/vnd.github+json', 'User-Agent', 'quad-league-timer', 'Content-Type', 'application/json'))
$$;
revoke all on function quad.start_job(text) from public, anon, authenticated;

select cron.unschedule(jobname) from cron.job where jobname in ('quad-tick', 'quad-scoring', 'quad-refresh');
select cron.schedule('quad-tick', '*/10 * * * *', $$select quad.start_job('draft-clock.yml')$$);
select cron.schedule('quad-scoring', '17 11 * * *', $$select quad.start_job('scoring.yml')$$);       -- about 6am Eastern
select cron.schedule('quad-refresh', '43 10 * * 1', $$select quad.start_job('refresh-data.yml')$$);  -- Mondays
