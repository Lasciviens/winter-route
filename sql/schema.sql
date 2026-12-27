-- Winter Route · private trip planner
-- Tables and access functions. Every object is prefixed temp_ and nothing else
-- in the project is read, changed or granted.
--
-- Access model
--   * The three tables have row level security ON, no policies and no grants
--     for the browser roles, so the Data API cannot read or write them.
--   * The only doors are temp_trip_pull() and temp_trip_push(). Both demand a
--     personal access code; only its SHA-256 hash is stored. Without a valid
--     code they return {"ok": false} and reveal nothing.
--   * No Supabase Auth account, auth setting or existing policy is involved.
--
-- Safe to run more than once. To remove everything later:
--   drop function if exists public.temp_trip_push(text, jsonb);
--   drop function if exists public.temp_trip_pull(text, bigint);
--   drop function if exists public.temp_trip_member(text);
--   drop table if exists public.temp_trip_docs, public.temp_trip_members, public.temp_trip;

create table if not exists public.temp_trip (
  id         uuid primary key default gen_random_uuid(),
  name       text not null check (char_length(name) between 1 and 120),
  rev        bigint not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists public.temp_trip_members (
  id         uuid primary key default gen_random_uuid(),
  trip_id    uuid not null references public.temp_trip (id) on delete cascade,
  slot       text not null check (slot in ('a', 'b')),
  name       text not null default '' check (char_length(name) <= 60),
  code_hash  text not null unique check (char_length(code_hash) = 64),
  created_at timestamptz not null default now(),
  unique (trip_id, slot)
);

create table if not exists public.temp_trip_docs (
  trip_id    uuid not null references public.temp_trip (id) on delete cascade,
  id         text not null check (char_length(id) between 1 and 80),
  kind       text not null check (char_length(kind) between 1 and 24),
  data       jsonb not null default '{}'::jsonb,
  deleted    boolean not null default false,
  rev        bigint not null,
  updated_at timestamptz not null default now(),
  updated_by uuid references public.temp_trip_members (id) on delete set null,
  primary key (trip_id, id)
);
create index if not exists temp_trip_docs_rev_idx on public.temp_trip_docs (trip_id, rev);

alter table public.temp_trip         enable row level security;
alter table public.temp_trip_members enable row level security;
alter table public.temp_trip_docs    enable row level security;

revoke all on table public.temp_trip         from public, anon, authenticated;
revoke all on table public.temp_trip_members from public, anon, authenticated;
revoke all on table public.temp_trip_docs    from public, anon, authenticated;

-- Internal: which member does this code belong to? Not callable from the API.
create or replace function public.temp_trip_member(p_code text)
returns public.temp_trip_members
language sql
stable
security definer
set search_path = ''
as $$
  select m
  from public.temp_trip_members m
  where char_length(coalesce(p_code, '')) between 16 and 80
    and m.code_hash = encode(
          sha256(convert_to(upper(regexp_replace(p_code, '[^A-Za-z0-9]', '', 'g')), 'UTF8')),
          'hex')
  limit 1
$$;

-- Read: everything in the trip that changed after p_since.
create or replace function public.temp_trip_pull(p_code text, p_since bigint default 0)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  m      public.temp_trip_members;
  v_rev  bigint;
  v_name text;
  v_docs jsonb;
  v_mem  jsonb;
begin
  m := public.temp_trip_member(p_code);
  if m.id is null then
    return jsonb_build_object('ok', false, 'error', 'no_access');
  end if;

  -- The revision is read BEFORE the documents: a push that lands in between is
  -- then simply fetched again next time, never skipped.
  select t.rev, t.name into v_rev, v_name from public.temp_trip t where t.id = m.trip_id;

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', d.id, 'kind', d.kind, 'data', d.data, 'deleted', d.deleted,
           'rev', d.rev, 'at', d.updated_at, 'by', d.updated_by) order by d.rev, d.id), '[]'::jsonb)
    into v_docs
    from public.temp_trip_docs d
   where d.trip_id = m.trip_id and d.rev > coalesce(p_since, 0);

  select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'slot', x.slot, 'name', x.name) order by x.slot), '[]'::jsonb)
    into v_mem
    from public.temp_trip_members x
   where x.trip_id = m.trip_id;

  return jsonb_build_object(
    'ok', true, 'rev', v_rev,
    'trip', jsonb_build_object('id', m.trip_id, 'name', v_name),
    'me', m.id, 'slot', m.slot, 'members', v_mem, 'docs', v_docs);
end;
$$;

-- Write: a list of changes {id, kind, data, deleted, base}. `base` is the
-- revision the phone last saw for that document. A change is applied when the
-- document is new, unchanged since `base`, or already identical (a repeat of a
-- save whose answer was lost). Otherwise nothing is overwritten: the current
-- server copy comes back as a conflict for the phone to merge.
create or replace function public.temp_trip_push(p_code text, p_changes jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  m       public.temp_trip_members;
  v_rev   bigint;
  c       jsonb;
  cur     public.temp_trip_docs;
  v_id    text;
  v_kind  text;
  v_data  jsonb;
  v_del   boolean;
  v_base  bigint;
  v_count integer;
  res     jsonb := '[]'::jsonb;
begin
  m := public.temp_trip_member(p_code);
  if m.id is null then
    return jsonb_build_object('ok', false, 'error', 'no_access');
  end if;
  if p_changes is null or jsonb_typeof(p_changes) <> 'array'
     or jsonb_array_length(p_changes) > 400
     or pg_column_size(p_changes) > 3000000 then
    return jsonb_build_object('ok', false, 'error', 'bad_request');
  end if;

  -- Locks the trip row: pushes are applied one after another, so revisions are
  -- handed out in commit order.
  update public.temp_trip t set rev = t.rev + 1 where t.id = m.trip_id returning t.rev into v_rev;

  select count(*) into v_count from public.temp_trip_docs d where d.trip_id = m.trip_id;

  for c in select * from jsonb_array_elements(p_changes) loop
    v_id   := c ->> 'id';
    v_kind := c ->> 'kind';
    v_data := coalesce(c -> 'data', '{}'::jsonb);
    v_del  := coalesce((c ->> 'deleted')::boolean, false);
    v_base := coalesce((c ->> 'base')::bigint, 0);

    if v_id is null or char_length(v_id) not between 1 and 80
       or v_kind is null or char_length(v_kind) not between 1 and 24
       or jsonb_typeof(v_data) <> 'object'
       or pg_column_size(v_data) > 600000 then
      res := res || jsonb_build_object('id', v_id, 'status', 'invalid');
      continue;
    end if;

    select * into cur from public.temp_trip_docs d
     where d.trip_id = m.trip_id and d.id = v_id
       for update;

    if not found then
      if v_count >= 6000 then
        res := res || jsonb_build_object('id', v_id, 'status', 'invalid');
        continue;
      end if;
      insert into public.temp_trip_docs (trip_id, id, kind, data, deleted, rev, updated_by)
      values (m.trip_id, v_id, v_kind, v_data, v_del, v_rev, m.id);
      v_count := v_count + 1;
      res := res || jsonb_build_object('id', v_id, 'status', 'ok', 'rev', v_rev);
    elsif cur.data = v_data and cur.deleted = v_del then
      res := res || jsonb_build_object('id', v_id, 'status', 'ok', 'rev', cur.rev);
    elsif cur.rev = v_base then
      update public.temp_trip_docs d
         set data = v_data, deleted = v_del, rev = v_rev, updated_at = now(), updated_by = m.id
       where d.trip_id = m.trip_id and d.id = v_id;
      res := res || jsonb_build_object('id', v_id, 'status', 'ok', 'rev', v_rev);
    else
      res := res || jsonb_build_object('id', v_id, 'status', 'conflict', 'doc', jsonb_build_object(
               'id', cur.id, 'kind', cur.kind, 'data', cur.data, 'deleted', cur.deleted,
               'rev', cur.rev, 'at', cur.updated_at, 'by', cur.updated_by));
    end if;
  end loop;

  return jsonb_build_object('ok', true, 'rev', v_rev, 'me', m.id, 'results', res);
end;
$$;

revoke all on function public.temp_trip_member(text)       from public, anon, authenticated;
revoke all on function public.temp_trip_pull(text, bigint) from public, anon, authenticated;
revoke all on function public.temp_trip_push(text, jsonb)  from public, anon, authenticated;
grant execute on function public.temp_trip_pull(text, bigint) to anon, authenticated;
grant execute on function public.temp_trip_push(text, jsonb)  to anon, authenticated;

-- Make the two functions visible to the Data API straight away.
notify pgrst, 'reload schema';

-- ── Places as a plain table ─────────────────────────────────────────────────
-- temp_trip_places shows every place in the plan, one row each, and can be
-- written to with ordinary SQL from the SQL editor:
--
--   insert into public.temp_trip_places (day, name, address, start_time, minutes, category, note)
--   values ('2026-12-28', 'Nidaros Cathedral', 'Bispegata 11, Trondheim', '13:00', 60, 'attraction', 'West front first');
--
-- It is a window onto temp_trip_docs, not a second copy: what is added in the
-- app shows up here, and a row added, changed or deleted here reaches both
-- phones within seconds (each write takes a new revision, which is what the
-- phones ask for). Leave lat/lon empty and the phone looks the address up and
-- fills them in. Only `name` is required.
--   day         date the place belongs to; empty = shortlist
--   start_time  'HH:MM'; empty = any time that day
--   minutes     planned length, default 60
--   category    attraction | restaurant | cafe | meal | walk | shopping | break | custom
--   status      planned | done | skipped
--   found       read-only: what the phone's address lookup matched, to check the pin
-- The browser roles cannot read or write it.
drop view if exists public.temp_trip_places;
create view public.temp_trip_places with (security_invoker = true) as
select d.id,
       case when d.data->>'date' ~ '^\d{4}-\d{2}-\d{2}$' then (d.data->>'date')::date end as day,
       d.data->>'title' as name,
       d.data#>>'{place,address}' as address,
       case when jsonb_typeof(d.data#>'{place,lat}') = 'number' then (d.data#>>'{place,lat}')::double precision end as lat,
       case when jsonb_typeof(d.data#>'{place,lon}') = 'number' then (d.data#>>'{place,lon}')::double precision end as lon,
       d.data#>>'{place,found}' as found,
       d.data->>'start' as start_time,
       case when jsonb_typeof(d.data->'dur') = 'number' then (d.data->>'dur')::numeric::integer end as minutes,
       coalesce(d.data->>'cat', 'custom') as category,
       d.data->>'notes' as note,
       coalesce(d.data->>'status', 'planned') as status,
       d.updated_at
  from public.temp_trip_docs d
 where d.kind = 'entry' and not d.deleted and d.data->>'type' = 'visit';

create or replace function public.temp_trip_places_write()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_trip  uuid;
  v_rev   bigint;
  v_id    text;
  v_data  jsonb;
  v_place jsonb;
  v_start text;
  v_cat   text;
  v_stat  text;
begin
  if tg_op = 'DELETE' then
    select d.trip_id into v_trip from public.temp_trip_docs d where d.id = old.id and d.kind = 'entry' limit 1;
    if v_trip is null then return old; end if;
    update public.temp_trip t set rev = t.rev + 1 where t.id = v_trip returning t.rev into v_rev;
    update public.temp_trip_docs d set deleted = true, rev = v_rev, updated_at = now(), updated_by = null
     where d.trip_id = v_trip and d.id = old.id;
    return old;
  end if;

  if new.name is null or btrim(new.name) = '' then raise exception 'a place needs a name'; end if;
  v_start := nullif(btrim(coalesce(new.start_time, '')), '');
  if v_start is not null then
    v_start := lpad(left(v_start, 5), 5, '0');
    if v_start !~ '^([01]\d|2[0-3]):[0-5]\d$' then raise exception 'start_time must look like 13:00'; end if;
  end if;
  v_cat := coalesce(nullif(btrim(new.category), ''), 'attraction');
  if v_cat not in ('attraction', 'restaurant', 'cafe', 'meal', 'walk', 'shopping', 'break', 'custom') then
    raise exception 'category must be one of attraction, restaurant, cafe, meal, walk, shopping, break, custom';
  end if;
  v_stat := coalesce(nullif(btrim(new.status), ''), 'planned');
  if v_stat not in ('planned', 'done', 'skipped', 'cancelled') then raise exception 'status must be planned, done or skipped'; end if;
  if (new.lat is null) <> (new.lon is null) then raise exception 'give both lat and lon, or neither'; end if;

  if tg_op = 'INSERT' then
    select t.id into v_trip from public.temp_trip t order by t.created_at limit 1;
    if v_trip is null then raise exception 'there is no trip yet'; end if;
    v_id := coalesce(nullif(btrim(new.id), ''), 'p-' || substr(md5(random()::text || clock_timestamp()::text), 1, 14));
    if exists (select 1 from public.temp_trip_docs d where d.trip_id = v_trip and d.id = v_id) then raise exception 'id % is already used', v_id; end if;
    v_data := jsonb_build_object('type', 'visit', 'plan', case when new.day is null then 'idea' else 'flexible' end,
                                 'sort', round(extract(epoch from clock_timestamp())::numeric, 3));
  else
    select d.trip_id, d.data into v_trip, v_data from public.temp_trip_docs d where d.id = old.id and d.kind = 'entry' limit 1;
    if v_trip is null then return null; end if;
    v_id := old.id;
    v_data := v_data - 'date' - 'start' - 'notes';
  end if;

  -- the place keeps whatever the app stored on it; a changed address drops the old pin unless a new one is given
  v_place := coalesce(v_data->'place', '{}'::jsonb) || jsonb_build_object('name', btrim(new.name));
  if tg_op = 'UPDATE' and new.address is distinct from old.address and new.lat is not distinct from old.lat and new.lon is not distinct from old.lon then
    v_place := v_place - 'lat' - 'lon' - 'geoq' - 'found';
  elsif new.lat is not null then
    v_place := v_place || jsonb_build_object('lat', new.lat, 'lon', new.lon);
  elsif tg_op = 'UPDATE' and old.lat is not null then
    v_place := v_place - 'lat' - 'lon' - 'geoq' - 'found';
  end if;
  if nullif(btrim(coalesce(new.address, '')), '') is null then v_place := v_place - 'address';
  else v_place := v_place || jsonb_build_object('address', btrim(new.address)); end if;

  v_data := v_data || jsonb_strip_nulls(jsonb_build_object(
              'title', btrim(new.name), 'cat', v_cat, 'status', v_stat,
              'date', to_char(new.day, 'YYYY-MM-DD'), 'start', v_start,
              'dur', coalesce(new.minutes, (v_data->>'dur')::numeric::integer, 60),
              'notes', nullif(new.note, ''))) || jsonb_build_object('place', v_place);

  update public.temp_trip t set rev = t.rev + 1 where t.id = v_trip returning t.rev into v_rev;
  if tg_op = 'INSERT' then
    insert into public.temp_trip_docs (trip_id, id, kind, data, rev) values (v_trip, v_id, 'entry', v_data, v_rev);
  else
    update public.temp_trip_docs d set data = v_data, rev = v_rev, updated_at = now(), updated_by = null
     where d.trip_id = v_trip and d.id = v_id;
  end if;
  new.id := v_id;
  return new;
end;
$$;

drop trigger if exists temp_trip_places_write on public.temp_trip_places;
create trigger temp_trip_places_write
  instead of insert or update or delete on public.temp_trip_places
  for each row execute function public.temp_trip_places_write();

revoke all on table public.temp_trip_places from public, anon, authenticated;
revoke all on function public.temp_trip_places_write() from public, anon, authenticated;
