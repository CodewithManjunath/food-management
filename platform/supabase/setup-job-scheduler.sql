create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.unschedule(jobid)
from cron.job
where jobname = 'goodfood-job-runner';

select cron.schedule(
  'goodfood-job-runner',
  '* * * * *',
  $job$
    select net.http_post(
      url := (
        select decrypted_secret
        from vault.decrypted_secrets
        where name = 'goodfood_api_url'
      ),
      headers := jsonb_build_object(
        'Authorization',
        'Bearer ' || (
          select decrypted_secret
          from vault.decrypted_secrets
          where name = 'goodfood_cron_secret'
        ),
        'Content-Type',
        'application/json'
      ),
      body := '{}'::jsonb
    );
  $job$
);
