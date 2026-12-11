-- Settings for the Kindle pages function (supabase/functions/kindle). Only the function
-- (service role) reads this: RLS is on with no policies, and nothing is granted to the app.
create table if not exists public.kindle_config (
  id int primary key default 1 check (id = 1),
  token text not null,          -- the password in the Kindle page address
  owner uuid not null           -- whose tasks and habits to show
);
alter table public.kindle_config enable row level security;
revoke all on public.kindle_config from anon, authenticated;
-- The row itself was inserted from chat (token not stored in the repo).
