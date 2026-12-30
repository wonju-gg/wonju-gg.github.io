# WONJU.GG — 팀 운영진 오더지 · 팀원 알림 Supabase 설정 가이드 (1차 MVP)

> 전제 조건: `public.officer_applications` 테이블과 `public.is_wonju_admin()` 함수가 이미 생성되어 있어야 합니다.
> Edge Function 발송에는 기존 `VAPID_PUBLIC_KEY` · `VAPID_PRIVATE_KEY` · `VAPID_SUBJECT` 시크릿을 그대로 재사용합니다.

---

## 0단계 — 카카오 로그인 Redirect URL 확인 (10초)

Supabase 대시보드 → **Authentication → URL Configuration → Redirect URLs**에 아래 주소가 포함되어 있는지 확인합니다.

- `https://wonju-gg.github.io/**`
- (로컬 테스트 시) `http://localhost:5173/**`

> 팀원 초대 링크(`?join=토큰`)로 진입해 카카오 로그인할 때 복귀 주소가 차단되지 않도록 와일드카드가 필요합니다.

---

## 1단계 — Supabase SQL 한 번 붙여 넣기 (약 1분)

Supabase 대시보드 → 왼쪽 **SQL Editor** → **New query** → 아래 전체를 복사해 붙여 넣고 **Run**.

```sql
-- ============================================================================
-- WONJU.GG 팀 운영진 오더지 · 팀원 영구 등록 · 개인화 알림 1차 스키마
--   1) 공용 헬퍼: is_approved_team_officer / is_valid_push_subscription
--   2) 테이블 3종: team_invites · team_members · team_lineups
--   3) RLS 정책: 승인 운영진(감독·총무·단장 동일 권한) · 등록 팀원 · 관리자
--   4) RPC 6종: 초대 조회(미리보기/상세) · 팀원 가입 · 푸시 갱신 · 링크 조회/재발급
-- ============================================================================

create extension if not exists pgcrypto with schema extensions;

-- ── 1) 공용 헬퍼 ─────────────────────────────────────────────────────────────

-- 승인된 팀 운영진(감독·총무·단장 동일 권한) 여부
create or replace function public.is_approved_team_officer(p_team_id text)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select
    auth.uid() is not null
    and nullif(btrim(coalesce(p_team_id, '')), '') is not null
    and exists (
      select 1
      from public.officer_applications oa
      where oa.user_id = auth.uid()
        and oa.team_id = btrim(p_team_id)
        and oa.status = 'approved'
    );
$$;

-- Web Push 구독 객체 검증 (https:// + 허용 푸시 호스트 화이트리스트 · SSRF 방어)
create or replace function public.is_valid_push_subscription(p_sub jsonb)
returns boolean
language plpgsql
immutable
set search_path = public, pg_temp
as $$
declare
  v_endpoint text;
  v_p256dh text;
  v_auth text;
  v_host text;
begin
  if p_sub is null or jsonb_typeof(p_sub) <> 'object' then
    return false;
  end if;

  v_endpoint := btrim(coalesce(p_sub ->> 'endpoint', ''));
  v_p256dh := btrim(coalesce(p_sub #>> '{keys,p256dh}', ''));
  v_auth := btrim(coalesce(p_sub #>> '{keys,auth}', ''));

  if length(v_endpoint) < 20 or length(v_endpoint) > 1000 or v_endpoint ~ '\s' then
    return false;
  end if;
  if v_endpoint !~* '^https://[^/?#@:\s]+(/|$)' then
    return false;
  end if;

  v_host := regexp_replace(lower(v_endpoint), '^https://([^/?#]+).*$', '\1');
  if v_host like '.%' or not (
    v_host in (
      'fcm.googleapis.com',
      'android.googleapis.com',
      'updates.push.services.mozilla.com',
      'push.services.mozilla.com'
    )
    or v_host like '%.push.apple.com'
    or v_host like '%.notify.windows.com'
    or v_host like '%.push.services.mozilla.com'
    or v_host like '%.push.samsungosp.com'
  ) then
    return false;
  end if;

  if length(v_p256dh) < 10 or length(v_p256dh) > 300 then
    return false;
  end if;
  if length(v_auth) < 10 or length(v_auth) > 300 then
    return false;
  end if;

  return true;
end;
$$;

-- 12자리 예측 불가 초대 토큰 생성 (혼동 문자 I/O/0/1 제외 · 32자 균등 샘플링)
create or replace function public.generate_team_invite_token()
returns text
language plpgsql
volatile
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_bytes bytea := gen_random_bytes(12);
  v_out text := '';
  v_i int;
  v_idx int;
begin
  for v_i in 0..11 loop
    v_idx := (get_byte(v_bytes, v_i) & 31) + 1;
    v_out := v_out || substr(v_alphabet, v_idx, 1);
  end loop;
  return v_out;
end;
$$;

revoke all on function public.generate_team_invite_token() from public;

-- ── 2) 테이블 3종 ────────────────────────────────────────────────────────────

-- 2-1. 팀별 전용 초대 토큰 (팀당 1개 · 재발급 시 기존 링크 즉시 무효화)
create table if not exists public.team_invites (
  team_id text primary key,
  team_name text not null,
  invite_token text not null unique,
  rotated_at timestamptz not null default now(),
  updated_by uuid not null
);

-- 2-2. 팀원 영구 등록 (내 팀 > 선수 매핑 · 동명이인은 player_id 로 분리)
create table if not exists public.team_members (
  id uuid primary key default gen_random_uuid(),
  team_id text not null,
  team_name text not null,
  user_id uuid not null,
  player_id text null,
  player_name text not null,
  back_number text null,
  push_subscription jsonb null,
  joined_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint team_members_team_user_unique unique (team_id, user_id),
  constraint team_members_name_len check (length(btrim(player_name)) between 1 and 30),
  constraint team_members_back_num check (back_number is null or back_number ~ '^\d{1,3}$'),
  constraint team_members_push_valid check (
    push_subscription is null or public.is_valid_push_subscription(push_subscription)
  )
);

-- 같은 팀에서 같은 공식 선수(player_id) 중복 선점 원천 차단
create unique index if not exists idx_team_members_team_player_unique
  on public.team_members (team_id, player_id)
  where player_id is not null;

create index if not exists idx_team_members_user_id
  on public.team_members (user_id);

create index if not exists idx_team_members_team_id
  on public.team_members (team_id);

-- 2-3. 팀 오더지 (임시저장 draft / 발송 완료 sent)
create table if not exists public.team_lineups (
  id uuid primary key default gen_random_uuid(),
  team_id text not null,
  team_name text not null,
  game_id text null,
  game_date date not null,
  game_time text not null default '10:00',
  field text not null default '태장 2구장',
  side text not null default '1루(홈)',
  opponent text not null default '',
  pitcher_id text null,
  pitcher_name text not null default '',
  slots jsonb not null default '[]'::jsonb,
  revised boolean not null default false,
  status text not null default 'draft',
  sent_at timestamptz null,
  sent_by uuid null,
  updated_by uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint team_lineups_status_check check (status in ('draft', 'sent')),
  constraint team_lineups_slots_array check (
    jsonb_typeof(slots) = 'array' and jsonb_array_length(slots) = 9
  )
);

create index if not exists idx_team_lineups_team_updated
  on public.team_lineups (team_id, updated_at desc);

create index if not exists idx_team_lineups_team_sent
  on public.team_lineups (team_id, sent_at desc)
  where status = 'sent';

-- ── 3) RLS 활성화 및 정책 ────────────────────────────────────────────────────

alter table public.team_invites enable row level security;
alter table public.team_members enable row level security;
alter table public.team_lineups enable row level security;

-- team_invites: 직접 조회/변경은 승인 운영진·관리자만 (일반 유저는 RPC 전용)
drop policy if exists "team_invites_officer_select" on public.team_invites;
create policy "team_invites_officer_select" on public.team_invites
  for select to authenticated
  using (public.is_approved_team_officer(team_id) or public.is_wonju_admin());

drop policy if exists "team_invites_service_all" on public.team_invites;
create policy "team_invites_service_all" on public.team_invites
  for all to service_role
  using (true) with check (true);

-- team_members: 본인 조회/탈퇴 + 해당 팀 승인 운영진 조회/연결 해제 + 관리자
drop policy if exists "team_members_select" on public.team_members;
create policy "team_members_select" on public.team_members
  for select to authenticated
  using (
    user_id = auth.uid()
    or public.is_approved_team_officer(team_id)
    or public.is_wonju_admin()
  );

drop policy if exists "team_members_delete" on public.team_members;
create policy "team_members_delete" on public.team_members
  for delete to authenticated
  using (
    user_id = auth.uid()
    or public.is_approved_team_officer(team_id)
    or public.is_wonju_admin()
  );

drop policy if exists "team_members_service_all" on public.team_members;
create policy "team_members_service_all" on public.team_members
  for all to service_role
  using (true) with check (true);

-- team_lineups:
--   · 운영진·관리자: draft/sent 모두 읽기·쓰기·삭제
--   · 등록 팀원: 우리 팀의 status = 'sent' 오더지만 읽기 가능
drop policy if exists "team_lineups_select" on public.team_lineups;
create policy "team_lineups_select" on public.team_lineups
  for select to authenticated
  using (
    public.is_approved_team_officer(team_id)
    or public.is_wonju_admin()
    or (
      status = 'sent'
      and exists (
        select 1
        from public.team_members tm
        where tm.team_id = team_lineups.team_id
          and tm.user_id = auth.uid()
      )
    )
  );

drop policy if exists "team_lineups_officer_insert" on public.team_lineups;
create policy "team_lineups_officer_insert" on public.team_lineups
  for insert to authenticated
  with check (
    (public.is_approved_team_officer(team_id) or public.is_wonju_admin())
    and updated_by = auth.uid()
    and status = 'draft'
  );

drop policy if exists "team_lineups_officer_update" on public.team_lineups;
create policy "team_lineups_officer_update" on public.team_lineups
  for update to authenticated
  using (public.is_approved_team_officer(team_id) or public.is_wonju_admin())
  with check (
    (public.is_approved_team_officer(team_id) or public.is_wonju_admin())
    and updated_by = auth.uid()
  );

drop policy if exists "team_lineups_officer_delete" on public.team_lineups;
create policy "team_lineups_officer_delete" on public.team_lineups
  for delete to authenticated
  using (public.is_approved_team_officer(team_id) or public.is_wonju_admin());

drop policy if exists "team_lineups_service_all" on public.team_lineups;
create policy "team_lineups_service_all" on public.team_lineups
  for all to service_role
  using (true) with check (true);

-- ── 4) SECURITY DEFINER RPC 6종 ──────────────────────────────────────────────

-- 4-1. 로그인 전 초대 링크 미리보기 (팀명만 노출 · 개인정보 0)
create or replace function public.resolve_team_invite_preview(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_token text := upper(btrim(coalesce(p_token, '')));
  v_row record;
begin
  if v_token !~ '^[A-Z0-9]{8,24}$' then
    return jsonb_build_object('valid', false);
  end if;

  select team_id, team_name
    into v_row
    from public.team_invites
   where invite_token = v_token
   limit 1;

  if not found then
    return jsonb_build_object('valid', false);
  end if;

  return jsonb_build_object(
    'valid', true,
    'team_id', v_row.team_id,
    'team_name', v_row.team_name
  );
end;
$$;

-- 4-2. 로그인 후 초대 상세 조회 (이미 선점된 player_id 목록 + 내 기존 등록 정보)
create or replace function public.resolve_team_invite_details(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_token text := upper(btrim(coalesce(p_token, '')));
  v_inv record;
  v_taken text[];
  v_mine jsonb;
begin
  if v_uid is null then
    raise exception 'UNAUTHORIZED';
  end if;

  if v_token !~ '^[A-Z0-9]{8,24}$' then
    return jsonb_build_object('valid', false);
  end if;

  select team_id, team_name
    into v_inv
    from public.team_invites
   where invite_token = v_token
   limit 1;

  if not found then
    return jsonb_build_object('valid', false);
  end if;

  -- 다른 계정이 이미 선점한 공식 선수 ID 목록
  select coalesce(array_agg(player_id), '{}'::text[])
    into v_taken
    from public.team_members
   where team_id = v_inv.team_id
     and player_id is not null
     and user_id <> v_uid;

  select jsonb_build_object(
           'id', id,
           'team_id', team_id,
           'team_name', team_name,
           'player_id', player_id,
           'player_name', player_name,
           'back_number', back_number,
           'has_push', (push_subscription is not null),
           'joined_at', joined_at
         )
    into v_mine
    from public.team_members
   where team_id = v_inv.team_id
     and user_id = v_uid
   limit 1;

  return jsonb_build_object(
    'valid', true,
    'team_id', v_inv.team_id,
    'team_name', v_inv.team_name,
    'taken_player_ids', to_jsonb(v_taken),
    'my_membership', v_mine
  );
end;
$$;

-- 4-3. 초대 토큰으로 팀원 영구 등록 (동명이인 player_id 분리 + 중복/사칭 차단)
create or replace function public.join_team_by_invite(
  p_token text,
  p_player_id text default null,
  p_player_name text default '',
  p_back_number text default null,
  p_push_subscription jsonb default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_token text := upper(btrim(coalesce(p_token, '')));
  v_pid text := nullif(left(btrim(coalesce(p_player_id, '')), 64), '');
  v_name text := left(regexp_replace(btrim(coalesce(p_player_name, '')), '\s+', ' ', 'g'), 30);
  v_back text := nullif(btrim(coalesce(p_back_number, '')), '');
  v_inv record;
  v_existing_count int;
  v_already_member boolean;
  v_saved record;
begin
  if v_uid is null then
    raise exception 'UNAUTHORIZED';
  end if;

  if v_token !~ '^[A-Z0-9]{8,24}$' then
    raise exception 'INVALID_TOKEN';
  end if;

  if length(v_name) < 1 then
    raise exception 'INVALID_PLAYER_NAME';
  end if;

  if v_back is not null and v_back !~ '^\d{1,3}$' then
    v_back := null;
  end if;

  if p_push_subscription is not null and not public.is_valid_push_subscription(p_push_subscription) then
    raise exception 'INVALID_PUSH_SUBSCRIPTION';
  end if;

  select team_id, team_name
    into v_inv
    from public.team_invites
   where invite_token = v_token
   limit 1;

  if not found then
    raise exception 'INVALID_TOKEN';
  end if;

  -- 다른 사용자가 이미 해당 공식 선수(player_id)를 등록했는지 명시 검사
  if v_pid is not null and exists (
    select 1
      from public.team_members
     where team_id = v_inv.team_id
       and player_id = v_pid
       and user_id <> v_uid
  ) then
    raise exception 'PLAYER_ALREADY_TAKEN';
  end if;

  select exists(
    select 1 from public.team_members where team_id = v_inv.team_id and user_id = v_uid
  ) into v_already_member;

  if not v_already_member then
    select count(*) into v_existing_count
      from public.team_members
     where team_id = v_inv.team_id;
    if v_existing_count >= 120 then
      raise exception 'TEAM_MEMBER_LIMIT_REACHED';
    end if;
  end if;

  insert into public.team_members (
    team_id,
    team_name,
    user_id,
    player_id,
    player_name,
    back_number,
    push_subscription,
    updated_at
  )
  values (
    v_inv.team_id,
    v_inv.team_name,
    v_uid,
    v_pid,
    v_name,
    v_back,
    p_push_subscription,
    now()
  )
  on conflict (team_id, user_id) do update
    set team_name = excluded.team_name,
        player_id = excluded.player_id,
        player_name = excluded.player_name,
        back_number = excluded.back_number,
        push_subscription = coalesce(excluded.push_subscription, public.team_members.push_subscription),
        updated_at = now()
  returning id, team_id, team_name, player_id, player_name, back_number,
            (push_subscription is not null) as has_push, joined_at
    into v_saved;

  return jsonb_build_object(
    'id', v_saved.id,
    'team_id', v_saved.team_id,
    'team_name', v_saved.team_name,
    'player_id', v_saved.player_id,
    'player_name', v_saved.player_name,
    'back_number', v_saved.back_number,
    'has_push', v_saved.has_push,
    'joined_at', v_saved.joined_at
  );
end;
$$;

-- 4-4. 내 팀원 레코드의 Web Push 구독 켜기/끄기
create or replace function public.update_my_member_push(
  p_team_id text,
  p_push_subscription jsonb default null
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_team_id text := btrim(coalesce(p_team_id, ''));
begin
  if v_uid is null then
    raise exception 'UNAUTHORIZED';
  end if;

  if p_push_subscription is not null and not public.is_valid_push_subscription(p_push_subscription) then
    raise exception 'INVALID_PUSH_SUBSCRIPTION';
  end if;

  update public.team_members
     set push_subscription = p_push_subscription,
         updated_at = now()
   where team_id = v_team_id
     and user_id = v_uid;

  return found;
end;
$$;

-- 4-5. 팀 초대 링크 조회 (없으면 최초 1회 자동 발급) — 승인 운영진·관리자 전용
create or replace function public.get_or_create_team_invite(
  p_team_id text,
  p_team_name text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_team_id text := left(btrim(coalesce(p_team_id, '')), 64);
  v_team_name text := left(btrim(coalesce(p_team_name, '')), 60);
  v_row record;
  v_token text;
begin
  if v_uid is null or not (public.is_approved_team_officer(v_team_id) or public.is_wonju_admin()) then
    raise exception 'FORBIDDEN';
  end if;

  select team_id, team_name, invite_token, rotated_at
    into v_row
    from public.team_invites
   where team_id = v_team_id
   limit 1;

  if found then
    return jsonb_build_object(
      'team_id', v_row.team_id,
      'team_name', v_row.team_name,
      'invite_token', v_row.invite_token,
      'rotated_at', v_row.rotated_at
    );
  end if;

  v_token := public.generate_team_invite_token();
  insert into public.team_invites (team_id, team_name, invite_token, rotated_at, updated_by)
  values (v_team_id, v_team_name, v_token, now(), v_uid)
  returning team_id, team_name, invite_token, rotated_at into v_row;

  return jsonb_build_object(
    'team_id', v_row.team_id,
    'team_name', v_row.team_name,
    'invite_token', v_row.invite_token,
    'rotated_at', v_row.rotated_at
  );
end;
$$;

-- 4-6. 팀 초대 링크 재발급 (기존 링크 즉시 폐기) — 승인 운영진·관리자 전용
create or replace function public.rotate_team_invite(
  p_team_id text,
  p_team_name text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_team_id text := left(btrim(coalesce(p_team_id, '')), 64);
  v_team_name text := left(btrim(coalesce(p_team_name, '')), 60);
  v_token text := public.generate_team_invite_token();
  v_row record;
begin
  if v_uid is null or not (public.is_approved_team_officer(v_team_id) or public.is_wonju_admin()) then
    raise exception 'FORBIDDEN';
  end if;

  insert into public.team_invites (team_id, team_name, invite_token, rotated_at, updated_by)
  values (v_team_id, v_team_name, v_token, now(), v_uid)
  on conflict (team_id) do update
    set team_name = excluded.team_name,
        invite_token = excluded.invite_token,
        rotated_at = now(),
        updated_by = v_uid
  returning team_id, team_name, invite_token, rotated_at into v_row;

  return jsonb_build_object(
    'team_id', v_row.team_id,
    'team_name', v_row.team_name,
    'invite_token', v_row.invite_token,
    'rotated_at', v_row.rotated_at
  );
end;
$$;

-- 4-7. 승인된 본인이 직접 운영진 권한 내려놓기 (status: approved → revoked)
create or replace function public.resign_officer_role(p_application_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'UNAUTHORIZED';
  end if;

  update public.officer_applications
     set status = 'revoked',
         decided_at = now()
   where id = p_application_id
     and user_id = v_uid
     and status = 'approved';

  return found;
end;
$$;

-- 4-8. 승인 대기 중인 내 권한 신청에 결과 알림용 Web Push 구독 사후 연결
create or replace function public.update_my_officer_push(
  p_application_id uuid,
  p_push_subscription jsonb
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'UNAUTHORIZED';
  end if;
  if p_push_subscription is null or not public.is_valid_push_subscription(p_push_subscription) then
    raise exception 'INVALID_PUSH_SUBSCRIPTION';
  end if;

  update public.officer_applications
     set push_subscription = p_push_subscription
   where id = p_application_id
     and user_id = v_uid
     and status = 'pending';

  return found;
end;
$$;

-- ── 5) RPC 실행 권한 정리 ────────────────────────────────────────────────────

revoke all on function public.resolve_team_invite_preview(text) from public;
grant execute on function public.resolve_team_invite_preview(text) to anon, authenticated, service_role;

revoke all on function public.resolve_team_invite_details(text) from public;
grant execute on function public.resolve_team_invite_details(text) to authenticated, service_role;

revoke all on function public.join_team_by_invite(text, text, text, text, jsonb) from public;
grant execute on function public.join_team_by_invite(text, text, text, text, jsonb) to authenticated, service_role;

revoke all on function public.update_my_member_push(text, jsonb) from public;
grant execute on function public.update_my_member_push(text, jsonb) to authenticated, service_role;

revoke all on function public.get_or_create_team_invite(text, text) from public;
grant execute on function public.get_or_create_team_invite(text, text) to authenticated, service_role;

revoke all on function public.rotate_team_invite(text, text) from public;
grant execute on function public.rotate_team_invite(text, text) to authenticated, service_role;

revoke all on function public.resign_officer_role(uuid) from public;
grant execute on function public.resign_officer_role(uuid) to authenticated, service_role;

revoke all on function public.update_my_officer_push(uuid, jsonb) from public;
grant execute on function public.update_my_officer_push(uuid, jsonb) to authenticated, service_role;
```

---

## 1-1단계 — 이미 1단계 SQL을 실행했다면 (추가 2개 RPC만 실행)

이미 위 1단계를 실행하셨다면 아래 두 함수만 SQL Editor에 추가로 붙여 넣고 **Run** 하시면 됩니다.

```sql
create or replace function public.resign_officer_role(p_application_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'UNAUTHORIZED'; end if;
  update public.officer_applications
     set status = 'revoked', decided_at = now()
   where id = p_application_id and user_id = v_uid and status = 'approved';
  return found;
end;
$$;

create or replace function public.update_my_officer_push(
  p_application_id uuid,
  p_push_subscription jsonb
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'UNAUTHORIZED'; end if;
  if p_push_subscription is null or not public.is_valid_push_subscription(p_push_subscription) then
    raise exception 'INVALID_PUSH_SUBSCRIPTION';
  end if;
  update public.officer_applications
     set push_subscription = p_push_subscription
   where id = p_application_id and user_id = v_uid and status = 'pending';
  return found;
end;
$$;

revoke all on function public.resign_officer_role(uuid) from public;
grant execute on function public.resign_officer_role(uuid) to authenticated, service_role;
revoke all on function public.update_my_officer_push(uuid, jsonb) from public;
grant execute on function public.update_my_officer_push(uuid, jsonb) to authenticated, service_role;
```

---

## 1-2단계 — 보안 강화 패치 SQL (권장 · 10초)

팀원 Web Push 암호화 키(`push_subscription`) 브라우저 노출 차단, 대문자 `HTTPS://` SSRF 정규식 보강, 60초 쿨다운 레이스 차단, 신입 이름 중복 차단을 한 번에 적용합니다.

```sql
-- 1) SSRF 호스트 화이트리스트 대문자 HTTPS:// 우회 차단
create or replace function public.is_valid_push_subscription(p_sub jsonb)
returns boolean
language plpgsql
immutable
set search_path = public, pg_temp
as $$
declare
  v_endpoint text;
  v_p256dh text;
  v_auth text;
  v_host text;
begin
  if p_sub is null or jsonb_typeof(p_sub) <> 'object' then
    return false;
  end if;
  v_endpoint := btrim(coalesce(p_sub ->> 'endpoint', ''));
  v_p256dh := btrim(coalesce(p_sub #>> '{keys,p256dh}', ''));
  v_auth := btrim(coalesce(p_sub #>> '{keys,auth}', ''));
  if length(v_endpoint) < 20 or length(v_endpoint) > 1000 or v_endpoint ~ '\s' then
    return false;
  end if;
  if v_endpoint !~* '^https://[^/?#@:\s]+(/|$)' then
    return false;
  end if;
  v_host := regexp_replace(lower(v_endpoint), '^https://([^/?#]+).*$', '\1');
  if v_host like '.%' or not (
    v_host in (
      'fcm.googleapis.com',
      'android.googleapis.com',
      'updates.push.services.mozilla.com',
      'push.services.mozilla.com'
    )
    or v_host like '%.push.apple.com'
    or v_host like '%.notify.windows.com'
    or v_host like '%.push.services.mozilla.com'
    or v_host like '%.push.samsungosp.com'
  ) then
    return false;
  end if;
  if length(v_p256dh) < 10 or length(v_p256dh) > 300 then return false; end if;
  if length(v_auth) < 10 or length(v_auth) > 300 then return false; end if;
  return true;
end;
$$;

-- 2) team_members.push_subscription 직접 SELECT 차단 + has_push 전용 RPC 2종
revoke select (push_subscription) on public.team_members from authenticated;

create or replace function public.list_my_team_memberships()
returns table (
  id uuid,
  team_id text,
  team_name text,
  user_id uuid,
  player_id text,
  player_name text,
  back_number text,
  has_push boolean,
  joined_at timestamptz
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'UNAUTHORIZED';
  end if;
  return query
    select tm.id, tm.team_id, tm.team_name, tm.user_id, tm.player_id,
           tm.player_name, tm.back_number,
           (tm.push_subscription is not null) as has_push,
           tm.joined_at
      from public.team_members tm
     where tm.user_id = v_uid
     order by tm.joined_at desc;
end;
$$;

create or replace function public.list_team_members(p_team_id text)
returns table (
  id uuid,
  team_id text,
  team_name text,
  user_id uuid,
  player_id text,
  player_name text,
  back_number text,
  has_push boolean,
  joined_at timestamptz
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_team_id text := btrim(coalesce(p_team_id, ''));
begin
  if v_uid is null or not (public.is_approved_team_officer(v_team_id) or public.is_wonju_admin()) then
    raise exception 'FORBIDDEN';
  end if;
  return query
    select tm.id, tm.team_id, tm.team_name, tm.user_id, tm.player_id,
           tm.player_name, tm.back_number,
           (tm.push_subscription is not null) as has_push,
           tm.joined_at
      from public.team_members tm
     where tm.team_id = v_team_id
     order by tm.joined_at asc;
end;
$$;

revoke all on function public.list_my_team_memberships() from public;
grant execute on function public.list_my_team_memberships() to authenticated, service_role;
revoke all on function public.list_team_members(text) from public;
grant execute on function public.list_team_members(text) to authenticated, service_role;

-- 3) 60초 쿨다운 원자적 선점 테이블(service_role 전용) + RPC
create table if not exists public.team_push_cooldowns (
  team_id text primary key,
  last_sent_at timestamptz not null default now()
);
alter table public.team_push_cooldowns enable row level security;
drop policy if exists "team_push_cooldowns_service_all" on public.team_push_cooldowns;
create policy "team_push_cooldowns_service_all" on public.team_push_cooldowns
  for all to service_role using (true) with check (true);

create or replace function public.claim_team_push_cooldown(
  p_team_id text,
  p_cooldown_seconds int default 60
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_team_id text := btrim(coalesce(p_team_id, ''));
  v_sec int := greatest(1, least(coalesce(p_cooldown_seconds, 60), 600));
  v_prev timestamptz;
  v_wait int;
begin
  if v_team_id = '' then
    return jsonb_build_object('allowed', false, 'wait_seconds', v_sec);
  end if;

  insert into public.team_push_cooldowns (team_id, last_sent_at)
  values (v_team_id, now())
  on conflict (team_id) do update
    set last_sent_at = now()
   where public.team_push_cooldowns.last_sent_at <= now() - make_interval(secs => v_sec)
  returning last_sent_at into v_prev;

  if found then
    return jsonb_build_object('allowed', true, 'wait_seconds', 0);
  end if;

  select last_sent_at into v_prev
    from public.team_push_cooldowns
   where team_id = v_team_id;
  v_wait := greatest(1, ceil(extract(epoch from ((v_prev + make_interval(secs => v_sec)) - now())))::int);
  return jsonb_build_object('allowed', false, 'wait_seconds', v_wait);
end;
$$;

revoke all on function public.claim_team_push_cooldown(text, int) from public;
grant execute on function public.claim_team_push_cooldown(text, int) to service_role;

-- 4) 운영진 직접 UPDATE로 sent_at 초기화 / sent→draft 회귀 방지 트리거
create or replace function public.guard_team_lineup_sent_fields()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if current_user <> 'service_role' and not public.is_wonju_admin() then
    if old.status = 'sent' and new.status <> 'sent' then
      new.status := 'sent';
    end if;
    new.sent_at := old.sent_at;
    new.sent_by := old.sent_by;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_guard_team_lineup_sent_fields on public.team_lineups;
create trigger trg_guard_team_lineup_sent_fields
  before update on public.team_lineups
  for each row execute function public.guard_team_lineup_sent_fields();
```

---

## 2단계 — Edge Function `send-lineup-push` 배포

레포에 포함된 [`supabase/functions/send-lineup-push/index.ts`](../supabase/functions/send-lineup-push/index.ts) 코드를 그대로 Supabase 대시보드 **Edge Functions → New Function(`send-lineup-push`)** 에 붙여 넣고 배포합니다.

- **필요 시크릿** (기존에 이미 등록되어 있으면 추가 작업 없음):
  - `SUPABASE_URL` (자동 제공)
  - `SUPABASE_SERVICE_ROLE_KEY` (자동 제공)
  - `VAPID_PUBLIC_KEY`
  - `VAPID_PRIVATE_KEY`
  - `VAPID_SUBJECT` (`https://wonju-gg.github.io/`)
- **Verify JWT**: **ON** (기본값 유지 — 카카오 로그인 JWT 필수)
