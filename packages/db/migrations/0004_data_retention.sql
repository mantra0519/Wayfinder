-- Keep less. Proposals used to hold the exact start position; planning no longer needs it once the
-- plan is made, so the app now stores it rounded (about 100 m), and rows already here are rounded too.

update plan_proposal
set plan = jsonb_set(plan, '{origin}', jsonb_build_object(
  'lat', round((plan #>> '{origin,lat}')::numeric, 3),
  'lng', round((plan #>> '{origin,lng}')::numeric, 3)))
where plan #> '{origin,lat}' is not null and plan #> '{origin,lng}' is not null;

-- Removing expired rows covers every user, which row security rightly stops the app role from doing.
-- As with app_session_user, one narrow function does exactly this and nothing else. It takes no
-- arguments, so a caller cannot widen what it deletes, and it returns only counts.
-- Proposals and keys stay one extra day, so a late confirm still gets a clear answer.

create function app_delete_expired() returns table (proposals bigint, sessions bigint, keys bigint)
  language sql
  volatile
  security definer
  set search_path = public, pg_temp
  as $$
    with
      p as (delete from plan_proposal where status = 'pending' and expires_at < now() - interval '1 day' returning 1),
      s as (delete from user_session where expires_at < now() or revoked_at is not null returning 1),
      k as (delete from idempotency_key where created_at < now() - interval '1 day' returning 1)
    select (select count(*) from p), (select count(*) from s), (select count(*) from k)
  $$;

revoke all on function app_delete_expired() from public;
grant execute on function app_delete_expired() to app_rw;
