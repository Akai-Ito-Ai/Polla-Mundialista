create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default 'Participante',
  role text not null default 'player' check (role in ('player', 'admin')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.matches (
  id uuid primary key default gen_random_uuid(),
  phase text not null,
  group_name text,
  home_team text not null,
  away_team text not null,
  kickoff_at timestamptz not null,
  status text not null default 'scheduled' check (status in ('scheduled', 'live', 'finished')),
  home_score integer check (home_score >= 0 and home_score <= 30),
  away_score integer check (away_score >= 0 and away_score <= 30),
  sort_order integer not null default 0,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint finished_matches_have_scores check (
    status <> 'finished' or (home_score is not null and away_score is not null)
  )
);

create table if not exists public.predictions (
  id uuid primary key default gen_random_uuid(),
  match_id uuid not null references public.matches(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade default auth.uid(),
  home_score integer not null check (home_score >= 0 and home_score <= 30),
  away_score integer not null check (away_score >= 0 and away_score <= 30),
  points integer not null default 0 check (points >= 0),
  scored_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, match_id)
);

create index if not exists matches_kickoff_idx on public.matches (kickoff_at);
create index if not exists matches_phase_idx on public.matches (phase);
create index if not exists predictions_user_idx on public.predictions (user_id);
create index if not exists predictions_match_idx on public.predictions (match_id);

create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, display_name)
  values (
    new.id,
    coalesce(nullif(new.raw_user_meta_data ->> 'display_name', ''), split_part(new.email, '@', 1), 'Participante')
  )
  on conflict (id) do nothing;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

create or replace function public.is_admin(user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.profiles
    where id = user_id and role = 'admin'
  );
$$;

create or replace function public.prevent_role_escalation()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is not null
    and old.role is distinct from new.role
    and not public.is_admin(auth.uid())
  then
    raise exception 'Solo un administrador puede cambiar roles.';
  end if;

  return new;
end;
$$;

create or replace function public.calculate_prediction_points(
  predicted_home integer,
  predicted_away integer,
  real_home integer,
  real_away integer
)
returns integer
language plpgsql
immutable
as $$
declare
  predicted_diff integer;
  real_diff integer;
begin
  if predicted_home is null
    or predicted_away is null
    or real_home is null
    or real_away is null
  then
    return 0;
  end if;

  if predicted_home = real_home and predicted_away = real_away then
    return 5;
  end if;

  predicted_diff := predicted_home - predicted_away;
  real_diff := real_home - real_away;

  if (predicted_diff = 0 and real_diff = 0)
    or (predicted_diff > 0 and real_diff > 0)
    or (predicted_diff < 0 and real_diff < 0)
  then
    return 3;
  end if;

  if predicted_diff = real_diff then
    return 1;
  end if;

  return 0;
end;
$$;

create or replace function public.score_prediction_before_save()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  current_match public.matches%rowtype;
begin
  select *
  into current_match
  from public.matches
  where id = new.match_id;

  if current_match.status = 'finished'
    and current_match.home_score is not null
    and current_match.away_score is not null
  then
    new.points := public.calculate_prediction_points(
      new.home_score,
      new.away_score,
      current_match.home_score,
      current_match.away_score
    );
    new.scored_at := now();
  else
    new.points := 0;
    new.scored_at := null;
  end if;

  new.updated_at := now();
  return new;
end;
$$;

create or replace function public.refresh_predictions_for_match()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.predictions
  set
    points = case
      when new.status = 'finished'
        and new.home_score is not null
        and new.away_score is not null
      then public.calculate_prediction_points(home_score, away_score, new.home_score, new.away_score)
      else 0
    end,
    scored_at = case
      when new.status = 'finished'
        and new.home_score is not null
        and new.away_score is not null
      then now()
      else null
    end,
    updated_at = now()
  where match_id = new.id;

  return new;
end;
$$;

drop trigger if exists set_profiles_updated_at on public.profiles;
create trigger set_profiles_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

drop trigger if exists prevent_role_escalation_trigger on public.profiles;
create trigger prevent_role_escalation_trigger
  before update on public.profiles
  for each row execute function public.prevent_role_escalation();

drop trigger if exists set_matches_updated_at on public.matches;
create trigger set_matches_updated_at
  before update on public.matches
  for each row execute function public.set_updated_at();

drop trigger if exists score_prediction_before_insert_update on public.predictions;
create trigger score_prediction_before_insert_update
  before insert or update on public.predictions
  for each row execute function public.score_prediction_before_save();

drop trigger if exists refresh_predictions_after_match_update on public.matches;
create trigger refresh_predictions_after_match_update
  after update of home_score, away_score, status on public.matches
  for each row execute function public.refresh_predictions_for_match();

alter table public.profiles enable row level security;
alter table public.matches enable row level security;
alter table public.predictions enable row level security;

drop policy if exists "profiles_select_authenticated" on public.profiles;
create policy "profiles_select_authenticated"
  on public.profiles for select
  to authenticated
  using (true);

drop policy if exists "profiles_insert_own" on public.profiles;
create policy "profiles_insert_own"
  on public.profiles for insert
  to authenticated
  with check (id = auth.uid());

drop policy if exists "profiles_update_own_or_admin" on public.profiles;
create policy "profiles_update_own_or_admin"
  on public.profiles for update
  to authenticated
  using (id = auth.uid() or public.is_admin(auth.uid()))
  with check (id = auth.uid() or public.is_admin(auth.uid()));

drop policy if exists "matches_select_authenticated" on public.matches;
create policy "matches_select_authenticated"
  on public.matches for select
  to authenticated
  using (true);

drop policy if exists "matches_admin_manage" on public.matches;
create policy "matches_admin_manage"
  on public.matches for all
  to authenticated
  using (public.is_admin(auth.uid()))
  with check (public.is_admin(auth.uid()));

drop policy if exists "predictions_select_visible" on public.predictions;
create policy "predictions_select_visible"
  on public.predictions for select
  to authenticated
  using (
    user_id = auth.uid()
    or public.is_admin(auth.uid())
    or exists (
      select 1
      from public.matches
      where matches.id = predictions.match_id
        and (matches.status <> 'scheduled' or matches.kickoff_at <= now())
    )
  );

drop policy if exists "predictions_insert_own_open_match" on public.predictions;
create policy "predictions_insert_own_open_match"
  on public.predictions for insert
  to authenticated
  with check (
    user_id = auth.uid()
    and exists (
      select 1
      from public.matches
      where matches.id = predictions.match_id
        and matches.status = 'scheduled'
        and matches.kickoff_at > now()
    )
  );

drop policy if exists "predictions_update_own_open_match" on public.predictions;
create policy "predictions_update_own_open_match"
  on public.predictions for update
  to authenticated
  using (
    user_id = auth.uid()
    and exists (
      select 1
      from public.matches
      where matches.id = predictions.match_id
        and matches.status = 'scheduled'
        and matches.kickoff_at > now()
    )
  )
  with check (
    user_id = auth.uid()
    and exists (
      select 1
      from public.matches
      where matches.id = predictions.match_id
        and matches.status = 'scheduled'
        and matches.kickoff_at > now()
    )
  );

drop policy if exists "predictions_delete_own_open_match" on public.predictions;
create policy "predictions_delete_own_open_match"
  on public.predictions for delete
  to authenticated
  using (
    user_id = auth.uid()
    and exists (
      select 1
      from public.matches
      where matches.id = predictions.match_id
        and matches.status = 'scheduled'
        and matches.kickoff_at > now()
    )
  );

grant usage on schema public to authenticated;
grant select, insert, update, delete on public.profiles to authenticated;
grant select, insert, update, delete on public.matches to authenticated;
grant select, insert, update, delete on public.predictions to authenticated;
grant execute on function public.calculate_prediction_points(integer, integer, integer, integer) to authenticated;
grant execute on function public.is_admin(uuid) to authenticated;

-- Para nombrar el primer administrador, crea una cuenta desde la app y luego ejecuta:
-- update public.profiles set role = 'admin' where display_name = 'Tu nombre';
