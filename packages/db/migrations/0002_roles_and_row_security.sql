-- Least privilege: the app reads and writes rows, never the schema. Evaluation tooling reads traces only.
-- Row-level security: every user-owned row is visible only when app.user_id matches, set per transaction.

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'app_rw') then
    create role app_rw nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'eval_reader') then
    create role eval_reader nologin;
  end if;
end
$$;

revoke all on schema public from public;
grant usage on schema public to app_rw, eval_reader;

grant select, insert, update, delete on
  app_user, user_session, trip, trip_stop, plan_proposal, preference, idempotency_key
  to app_rw;
grant select, insert, delete on agent_trace to app_rw;
grant insert on eval_event to app_rw;
grant usage on all sequences in schema public to app_rw;

grant select on agent_trace, eval_event to eval_reader;

create function app_current_user_id() returns uuid
  language sql stable
  as $$ select nullif(current_setting('app.user_id', true), '')::uuid $$;

alter table app_user enable row level security;
create policy app_user_self on app_user
  using (id = app_current_user_id())
  with check (id = app_current_user_id());

do $$
declare
  owned_table text;
begin
  foreach owned_table in array array['user_session', 'trip', 'trip_stop', 'plan_proposal', 'preference', 'idempotency_key', 'agent_trace']
  loop
    execute format('alter table %I enable row level security', owned_table);
    execute format(
      'create policy %I on %I using (user_id = app_current_user_id()) with check (user_id = app_current_user_id())',
      owned_table || '_owner', owned_table);
  end loop;
end
$$;

create policy agent_trace_eval_read on agent_trace for select to eval_reader using (true);
