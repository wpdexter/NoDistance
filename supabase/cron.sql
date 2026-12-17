-- ============================================================
--  LockIt — the 5-minute heartbeat that sends the daily random LockIt.
--  1. Replace YOUR-PROJECT-REF and YOUR-CRON-SECRET below.
--  2. Paste into Supabase → SQL Editor → Run.
--  Don't save this edited copy to GitHub: it contains your cron secret.
-- ============================================================

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- Remove an older copy if you're re-running this.
select cron.unschedule(jobid) from cron.job where jobname = 'lockit-tick';

select cron.schedule(
  'lockit-tick',
  '*/5 * * * *',
  $$
  select net.http_post(
    url     := 'https://YOUR-PROJECT-REF.supabase.co/functions/v1/api/tick',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', 'YOUR-CRON-SECRET'),
    body    := '{}'::jsonb
  );
  $$
);

-- To check it's working (after 5+ minutes), run:
--   select status_code, content, created from net._http_response order by created desc limit 5;
-- You want status 200 and content like {"ok":true,"scheduled":0,"fired":0}.
