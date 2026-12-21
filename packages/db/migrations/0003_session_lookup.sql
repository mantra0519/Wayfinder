-- Finding which user a bearer token belongs to has to happen before the user is known, so row
-- security would hide every session. Instead of giving the app role a way around row security,
-- one narrow function answers exactly one question: which live session has this token hash.
-- It runs as the table owner, takes only a hash (never the token), and returns only a user id.

create function app_session_user(p_token_hash bytea) returns uuid
  language sql
  stable
  security definer
  set search_path = public, pg_temp
  as $$
    select user_id
    from user_session
    where token_hash = p_token_hash
      and revoked_at is null
      and expires_at > now()
  $$;

revoke all on function app_session_user(bytea) from public;
grant execute on function app_session_user(bytea) to app_rw;
