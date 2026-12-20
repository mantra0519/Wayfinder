-- Core schema. Owned by the migrator role; the app connects as a role that cannot change it.
-- Precise location is stored only where the user asked for it (a saved stop); live GPS is never stored.

create extension if not exists pgcrypto;

create table app_user (
  id            uuid primary key default gen_random_uuid(),
  display_name  text not null check (length(display_name) between 1 and 80),
  created_at    timestamptz not null default now()
);

create table user_session (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references app_user(id) on delete cascade,
  token_hash  bytea not null unique,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null,
  revoked_at  timestamptz
);

create table trip (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references app_user(id) on delete cascade,
  status      text not null check (status in ('planned', 'active', 'completed', 'cancelled')),
  version     integer not null default 1 check (version > 0),
  title       text check (length(title) <= 120),
  arrive_by   timestamptz,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index trip_user_created on trip (user_id, created_at desc);

create table trip_stop (
  id                 uuid primary key default gen_random_uuid(),
  trip_id            uuid not null references trip(id) on delete cascade,
  user_id            uuid not null references app_user(id) on delete cascade,
  position           smallint not null check (position >= 0),
  role               text not null check (role in ('origin', 'waypoint', 'destination')),
  name               text not null check (length(name) between 1 and 200),
  provider_place_id  text,
  lat                double precision not null check (lat between -90 and 90),
  lng                double precision not null check (lng between -180 and 180),
  visit_minutes      smallint check (visit_minutes between 0 and 240),
  source             text not null check (source in ('provider', 'user', 'device', 'simulated')),
  unique (trip_id, position)
);

create table plan_proposal (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references app_user(id) on delete cascade,
  trip_id       uuid references trip(id) on delete cascade,
  base_version  integer,
  status        text not null check (status in ('pending', 'confirmed', 'rejected', 'expired')),
  plan          jsonb not null,
  explanation   jsonb not null default '{}'::jsonb,
  created_at    timestamptz not null default now(),
  expires_at    timestamptz not null,
  decided_at    timestamptz
);
create index plan_proposal_pending on plan_proposal (user_id) where status = 'pending';

create table preference (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references app_user(id) on delete cascade,
  key         text not null check (key in ('avoid_tolls', 'avoid_highways', 'fuel_type', 'accessibility', 'usual_destination', 'max_detour_minutes')),
  value       jsonb not null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (user_id, key)
);

create table idempotency_key (
  user_id          uuid not null references app_user(id) on delete cascade,
  key              text not null check (length(key) between 8 and 100),
  request_hash     text not null,
  response_status  smallint,
  response_body    jsonb,
  created_at       timestamptz not null default now(),
  primary key (user_id, key)
);

create table agent_trace (
  id             bigint generated always as identity primary key,
  user_id        uuid references app_user(id) on delete cascade,
  request_id     text not null,
  step           smallint not null,
  kind           text not null check (kind in ('model', 'tool', 'validation', 'fallback', 'guard')),
  name           text not null,
  status         text not null check (status in ('ok', 'error', 'timeout', 'rejected', 'retried')),
  latency_ms     integer not null check (latency_ms >= 0),
  input_tokens   integer,
  output_tokens  integer,
  cost_usd       numeric(10, 6),
  detail         jsonb not null default '{}'::jsonb,
  created_at     timestamptz not null default now()
);
create index agent_trace_request on agent_trace (request_id, step);
create index agent_trace_created on agent_trace (created_at);

create table eval_event (
  id          bigint generated always as identity primary key,
  run_id      text not null,
  case_id     text not null,
  passed      boolean not null,
  metrics     jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now()
);
create index eval_event_run on eval_event (run_id);
