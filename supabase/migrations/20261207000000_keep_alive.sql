-- Keep the free Supabase project from pausing.
-- Supabase's Free plan pauses a project after about 7 days without database activity, and the
-- app stops syncing until someone restores it from the dashboard. A scheduled GitHub Action
-- (.github/workflows/keep-database-awake.yml) calls public.keep_alive() a few times a day with
-- the app's public key. Each call writes the time into a one-row table, a real database write,
-- so the project never looks idle. No personal data is involved.
--
-- Safe to run more than once.

create table if not exists public.keep_alive (
  id smallint primary key default 1 check (id = 1),
  pinged_at timestamptz not null default now(),
  pings bigint not null default 0
);

comment on table public.keep_alive is 'One row. public.keep_alive() updates it so the free Supabase project never looks idle.';

insert into public.keep_alive (id) values (1) on conflict (id) do nothing;

-- Nobody reads or writes the table directly; only the function below touches it.
alter table public.keep_alive enable row level security;
revoke all on public.keep_alive from anon, authenticated;

-- Records the time (at most once a minute, so repeated calls can't churn the row) and returns
-- the last recorded time.
create or replace function public.keep_alive()
returns timestamptz
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  update public.keep_alive
     set pinged_at = now(), pings = pings + 1
   where id = 1 and pinged_at < now() - interval '1 minute';
  return (select pinged_at from public.keep_alive where id = 1);
end;
$$;

revoke all on function public.keep_alive() from public, anon, authenticated;
grant execute on function public.keep_alive() to anon, authenticated;
