# WONJU.GG 「기록 정정 · 의견 보내기」 익명 · 비공개 제보함 연결 가이드 (Supabase 무료 티어)

WONJU.GG는 정적 사이트(GitHub Pages)입니다. 오른쪽 아래 **「기록 정정 · 의견 보내기」** 버튼을 누르면
**로그인 없이 익명으로** 제보를 보낼 수 있는 비공개 제보 모달이 열립니다.

- 프론트엔드(`src/features/wonju/components/FeedbackModal.tsx`)는 Supabase REST API로
  **`POST /rest/v1/feedback` (`Prefer: return=minimal`) — `INSERT`만** 호출합니다.
  `SELECT` / `UPDATE` / `DELETE` 요청은 코드에 없습니다.
- DB(PostgreSQL + RLS)도 `anon` 역할에 **INSERT만 허용**하고
  `SELECT` / `UPDATE` / `DELETE`는 **권한 회수 + RLS 기본 거부**로 완전히 차단합니다.
- 제보는 운영자(Supabase 대시보드의 `feedback` 테이블)만 비공개로 확인합니다.
  공개 게시판(GitHub Discussions / Issues 등)에는 아무것도 노출되지 않습니다.

> 소요 시간: 약 5분 · 비용: 0원 (Supabase Free)
> 테이블: `public.feedback` — `id`, `category`, `message`, `contact`, `page_url`, `created_at`

---

## 1단계 — Supabase 프로젝트 만들고 테이블 + RLS SQL 실행

1. https://supabase.com 로그인 → **New project** → 이름 `wonju-gg`, 지역은 가까운 곳
   (예: Northeast Asia – Seoul/Tokyo), DB 비밀번호 설정 → 생성(1~2분).
2. 왼쪽 **SQL Editor** → **New query** → 아래 SQL **전체**를 붙여넣고 **Run**.

```sql
-- ============================================================
-- WONJU.GG 「기록 정정 · 의견 보내기」 익명 비공개 제보함
--   anon 역할: INSERT 1건만 허용 / SELECT · UPDATE · DELETE 전면 차단
-- ============================================================

-- 1) 테이블
create table if not exists public.feedback (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  category text not null default 'other'
    check (category in ('bug', 'data', 'idea', 'other')),
  message text not null
    check (char_length(message) between 2 and 1000),
  contact text
    check (contact is null or char_length(contact) <= 80),
  page_url text
    check (page_url is null or char_length(page_url) <= 500)
);

comment on table public.feedback is
  'WONJU.GG 익명 비공개 제보함. anon은 INSERT만 가능, SELECT/UPDATE/DELETE 불가.';
comment on column public.feedback.category is
  'bug=버그, data=데이터 오류, idea=기능 제안, other=기타';
comment on column public.feedback.contact is
  '연락처/이름 (선택). 답변받고 싶을 때만 입력.';
comment on column public.feedback.page_url is
  '제보 시점의 현재 페이지 URL (프론트에서 자동 첨부).';

-- (혹시 이전 버전 테이블이 이미 있으면 컬럼을 맞춰 둔다)
alter table public.feedback add column if not exists category text not null default 'other';
alter table public.feedback add column if not exists message text not null default '';
alter table public.feedback add column if not exists contact text;
alter table public.feedback add column if not exists page_url text;

-- 2) RLS 켜기 — 정책이 없는 동작(SELECT/UPDATE/DELETE)은 기본 전부 거부
alter table public.feedback enable row level security;

-- 3) 읽기·수정·삭제 정책이 남아 있으면 모두 제거 (INSERT 정책만 남긴다)
drop policy if exists "feedback_insert_anon" on public.feedback;
drop policy if exists "feedback_read_anon" on public.feedback;
drop policy if exists "feedback_read_all" on public.feedback;
drop policy if exists "feedback_update_anon" on public.feedback;
drop policy if exists "feedback_delete_anon" on public.feedback;

-- 4) 테이블 권한: anon/authenticated 의 모든 권한 회수 → anon 에 INSERT(4개 컬럼)만 부여
revoke all on table public.feedback from anon, authenticated;
grant usage on schema public to anon;
grant insert (category, message, contact, page_url) on table public.feedback to anon;

-- 5) 유일한 RLS 정책: anon INSERT 1건만 허용 (서버 쪽 값 검증 포함)
create policy "feedback_insert_anon"
  on public.feedback for insert
  to anon
  with check (
    category in ('bug', 'data', 'idea', 'other')
    and char_length(message) between 2 and 1000
    and (contact is null or char_length(contact) <= 80)
    and (page_url is null or char_length(page_url) <= 500)
  );

-- 6) 도배 방지 트리거 (분당 최대 6건 + 같은 내용 60초 내 재등록 차단)
--    security definer: anon 이 읽지 못해도 트리거 내부 집계는 가능.
create or replace function public.feedback_ratelimit()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if (select count(*) from public.feedback
      where created_at > now() - interval '1 minute') >= 6 then
    raise exception '잠시 후 다시 시도해 주세요 (분당 최대 6건)';
  end if;
  if exists (
    select 1 from public.feedback
    where message = new.message
      and created_at > now() - interval '60 seconds'
  ) then
    raise exception '같은 내용을 방금 보냈어요';
  end if;
  return new;
end;
$$;

-- 트리거 함수가 PostgREST RPC(/rest/v1/rpc/feedback_ratelimit)로 노출되지 않게 실행 권한 회수
revoke all on function public.feedback_ratelimit() from public, anon, authenticated;

drop trigger if exists feedback_ratelimit_trg on public.feedback;
create trigger feedback_ratelimit_trg
  before insert on public.feedback
  for each row execute function public.feedback_ratelimit();
```

### 1-1. 설정 확인 (같은 SQL Editor에서 실행)

```sql
-- 정책: INSERT 정책 1개만 나와야 정상
select policyname, cmd, roles
from pg_policies
where schemaname = 'public' and tablename = 'feedback';

-- 권한: anon 은 SELECT/UPDATE/DELETE 불가(false), INSERT 가능(true) 이어야 정상
select
  has_table_privilege('anon', 'public.feedback', 'SELECT')                 as anon_select,   -- false
  has_table_privilege('anon', 'public.feedback', 'UPDATE')                 as anon_update,   -- false
  has_table_privilege('anon', 'public.feedback', 'DELETE')                 as anon_delete,   -- false
  has_any_column_privilege('anon', 'public.feedback', 'INSERT')            as anon_insert;   -- true
```

> ⚠️ Supabase 대시보드 **Table Editor**는 관리자 권한으로 보기 때문에 제보가 그대로 보입니다.
> `anon`(사이트 방문자)은 같은 테이블을 읽을 수 없습니다.

---

## 2단계 — Project URL · anon 공개 키 확인

Supabase 왼쪽 **Project Settings → API** (또는 **Data API**)에서 두 값을 복사합니다.

- **Project URL** — `https://xxxxxxxx.supabase.co`
- **anon / public key** — `eyJhbGci...` (공개되어도 되는 키)

> 🚫 **`service_role` 키(secret)는 절대 프론트엔드·`.env.local`·GitHub Secrets 어디에도 넣지 마세요.**
> `service_role` 키는 RLS를 무시하고 테이블 전체를 읽을 수 있습니다. 사이트에는 `anon` 키만 씁니다.

---

## 3단계 — 로컬 `.env.local` (선택: 로컬 빌드 확인용)

저장소 루트(`<저장소-루트>/.env.local`)에 아래 두 줄을 넣습니다.
(`*.local` 은 `.gitignore`에 있어 커밋되지 않습니다.)

```bash
VITE_SUPABASE_URL=https://xxxxxxxx.supabase.co
VITE_SUPABASE_ANON_KEY=eyJhbGci...
```

---

## 4단계 — GitHub Secrets 등록 + `deploy.yml`에 env 주입

1. GitHub 저장소 → **Settings → Secrets and variables → Actions → New repository secret**
   두 개를 등록합니다.
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY`
2. `.github/workflows/deploy.yml` 의 **Build** 단계에 두 env를 전달해야 자동 배포 빌드에도 값이 들어갑니다.
   현재 `deploy.yml`에는 env 주입이 **없습니다**(2026-12-24 확인). GitHub App 토큰의 `workflows`
   권한 제약으로 에이전트가 이 파일을 직접 커밋할 수 없으므로, GitHub 웹에서
   **`.github/workflows/deploy.yml` → 연필(Edit) 아이콘**을 눌러 Build 단계를 아래처럼 바꿔 주세요.

```yaml
      - name: Build
        env:
          VITE_SUPABASE_URL: ${{ secrets.VITE_SUPABASE_URL }}
          VITE_SUPABASE_ANON_KEY: ${{ secrets.VITE_SUPABASE_ANON_KEY }}
        run: npm run build
```

> Vite는 `VITE_*` 값을 빌드 시 정적 번들에 인라인합니다. `anon` 키는 원래 공개 키이고
> DB 쪽에서 INSERT 외 전부 막혀 있으므로 노출되어도 안전합니다.

---

## 5단계 — 다시 배포하고 확인

```bash
cd <저장소-루트>
npm run build        # check_data_integrity.py && tsc --noEmit && vite build
git push origin main # GitHub Actions 가 GitHub Pages 로 자동 배포
```

배포 1~2분 뒤 https://wonju-gg.github.io/ 에 들어가 오른쪽 아래 **「기록 정정 · 의견 보내기」** →
분류(🐛 버그 / 📊 데이터 오류 / 💡 기능 제안 / 💬 기타) 선택 → 내용 입력(필수, 최대 1,000자)
→ 연락처/이름(선택) → **비공개로 보내기** → "비공개로 접수했어요" 가 보이면 성공입니다.
Supabase 대시보드 **Table Editor → feedback** 에 방금 보낸 행이 들어와 있어야 합니다.

### API 단독 확인 (선택, 터미널)

```bash
# 1) INSERT — 201 Created (본문 없음) 이면 정상
curl -i -X POST "$VITE_SUPABASE_URL/rest/v1/feedback" \
  -H "apikey: $VITE_SUPABASE_ANON_KEY" \
  -H "Authorization: Bearer $VITE_SUPABASE_ANON_KEY" \
  -H "Content-Type: application/json" \
  -H "Prefer: return=minimal" \
  -d '{"category":"bug","message":"연결 테스트 제보입니다","contact":null,"page_url":"https://wonju-gg.github.io/"}'

# 2) SELECT — 반드시 거부(401/403 permission denied)되어야 정상 (읽을 수 있으면 RLS 설정 오류!)
curl -i "$VITE_SUPABASE_URL/rest/v1/feedback?select=*" \
  -H "apikey: $VITE_SUPABASE_ANON_KEY" \
  -H "Authorization: Bearer $VITE_SUPABASE_ANON_KEY"
```

### 키를 아직 넣지 않았을 때

- 사이트는 아무 오류 없이 그대로 동작합니다(콘솔 오류 0건).
- 「기록 정정 · 의견 보내기」 모달을 열면 **"제보 수신함 연결 준비 중 — 지금은 제보를 보낼 수 없어요"**
  안내가 보이고 보내기 버튼이 비활성화됩니다.
- 키를 넣고 다시 배포하면 이 안내가 사라지고 바로 전송됩니다.

### 문제가 생기면

- **`401` / `403` (Invalid API key)**: `.env.local`·GitHub Secrets 의 `VITE_SUPABASE_ANON_KEY`가
  `anon`(public) 키인지, `VITE_SUPABASE_URL`이 `https://xxxx.supabase.co`(뒤 `/` 없이도 무방)인지 확인.
- **`42501 permission denied for table feedback`**: 1단계 4번 `grant insert (...)` 가 실행됐는지 확인.
  `revoke all` 후 `grant insert`를 다시 실행하세요.
- **`42501 permission denied for sequence`** 등: `id`는 `gen_random_uuid()` 기본값이라 시퀀스가 필요 없습니다.
  테이블이 예전 구성으로 만들어졌다면 1단계 SQL을 처음부터 다시 실행하세요.
- **같은 내용을 방금 보냈어요 / 잠시 후 다시 시도해 주세요**: 도배 방지 트리거입니다(정상).
- **제보 정리**: Supabase SQL Editor(관리자)에서
  `delete from public.feedback where created_at < now() - interval '7 days';`
  또는 Table Editor에서 행 삭제.
- **운영자만 내보내기**: Supabase Table Editor → `feedback` → Export CSV, 또는 SQL Editor에서
  `select * from public.feedback order by created_at desc;`

---

## 선택: 사이트 안 `🔒 관리자 전용 댓글 보기` 설정

제보 모달 하단 구석의 **`🔒 관리자`** 링크를 누르면 열리는 관리자 로그인 화면으로
사이트 안에서 바로 제보 목록을 확인(최신순 100건)하고 삭제할 수 있습니다.

- 로그인은 **Supabase Auth(이메일 + 비밀번호)** 로만 하며, 비밀번호·`service_role` 키·관리자 토큰은
  사이트 코드 어디에도 저장되지 않습니다.
- 액세스 토큰은 브라우저 탭의 **`sessionStorage`** 에만 보관하므로 탭을 닫으면 자동으로 로그아웃되고,
  `로그아웃` 버튼을 누르면 `/auth/v1/logout` 호출과 함께 `sessionStorage` 를 즉시 비웁니다.
- 실제 **조회(SELECT)·삭제(DELETE) 권한**은 전적으로 아래 Supabase **RLS 정책**이 강제합니다.
  (정책이 없으면 로그인에 성공해도 목록이 비어 보이거나
  `"관리자 권한이 없거나 아직 관리자 RLS 정책이 적용되지 않았어요"` 안내가 표시됩니다.)

### 1) 관리자 계정 만들기

Supabase 대시보드 → **Authentication → Users → Add user → Create new user**

- Email: `<ADMIN_EMAIL>`
  - `<ADMIN_EMAIL>` 자리에는 실제 관리자 계정 이메일을 넣고, 아래 SQL 의 `<ADMIN_EMAIL>` 도 **같은 이메일로 바꿔서** 실행하세요. (저장소 문서에는 개인 이메일을 적지 않습니다.)
- Password: 원하는 강력한 비밀번호 (사이트 코드·문서에는 적지 않습니다)
- **Auto Confirm User** 체크 ✅ (체크하지 않으면 이메일 확인 전까지 로그인이 거부됩니다)

### 2) 관리자 전용 RLS SQL 실행

**SQL Editor → New query** 에 아래 SQL 전체를 붙여넣고 **Run**.

```sql
grant select, delete on table public.feedback to authenticated;

drop policy if exists "feedback_select_admin" on public.feedback;
create policy "feedback_select_admin"
  on public.feedback for select
  to authenticated
  using ((auth.jwt() ->> 'email') = '<ADMIN_EMAIL>');

drop policy if exists "feedback_delete_admin" on public.feedback;
create policy "feedback_delete_admin"
  on public.feedback for delete
  to authenticated
  using ((auth.jwt() ->> 'email') = '<ADMIN_EMAIL>');
```

> ✅ `anon`(일반 방문자) 역할에는 여전히 INSERT 외 권한이 없습니다. 위 정책은 `authenticated` 역할
> 중에서도 JWT 의 이메일이 운영자 계정과 정확히 같을 때만 적용됩니다.

### 3) 확인

```sql
-- 정책: feedback_insert_anon / feedback_select_admin / feedback_delete_admin 3개가 나오면 정상
select policyname, cmd, roles
from pg_policies
where schemaname = 'public' and tablename = 'feedback';

-- 권한: authenticated 는 SELECT·DELETE 가능(true), anon 은 그대로 불가(false)
select
  has_table_privilege('authenticated', 'public.feedback', 'SELECT') as auth_select,   -- true
  has_table_privilege('authenticated', 'public.feedback', 'DELETE') as auth_delete,   -- true
  has_table_privilege('anon', 'public.feedback', 'SELECT')          as anon_select,   -- false
  has_table_privilege('anon', 'public.feedback', 'DELETE')          as anon_delete;   -- false
```

그다음 https://wonju-gg.github.io/ 에서 오른쪽 아래 **「기록 정정 · 의견 보내기」** → 모달 하단의 **`🔒 관리자`** →
관리자 이메일·비밀번호 입력 → **로그인** → **`관리자 전용 제보함`** 에 제보가 보이면 성공입니다.

### 문제가 생기면 (관리자 화면)

- **`이메일 또는 비밀번호가 올바르지 않아요`**: Authentication → Users 에서 이메일·비밀번호를 확인하고,
  `Auto Confirm User` 가 체크돼 있는지(또는 Confirm email 완료 상태인지) 확인하세요.
- **목록이 비어 보이거나 `관리자 권한이 없거나 아직 관리자 RLS 정책이 적용되지 않았어요`**:
  위 2) SQL 이 실행됐는지, 로그인한 계정의 이메일이 정책의 이메일과 정확히 같은지 확인하세요.
- **`로그인이 만료됐어요`**: 탭을 닫으면 세션이 사라집니다. 다시 로그인하세요.
- **관리자 화면을 끄고 싶을 때**: 프론트엔드(`FeedbackModal.tsx`)에서 `🔒 관리자` 링크만 제거하면 됩니다.

---

## 선택: 관리자 전용 조용한 방문 통계(`analytics_events`) 설정

사이트 관리자 화면(`🔒 관리자` → 로그인 → **`방문 통계`** 탭)에서만 보이는 조용한 방문 통계입니다.

- 일반 방문자 화면에는 **조회수·통계 숫자·배지를 어디에도 표시하지 않습니다.**
- **개인정보 0건**: IP · 쿠키 · 이메일 · 전화번호 · 기기 식별자 · fingerprint 를 저장하는 컬럼이 없습니다.
  남기는 값은 `event_type`(tab/player/team/search/**client_error**) · `target_key`(탭 id·선수 id·팀 이름·소문자 검색어·오류가 난 화면 id) ·
  `label`(표시용 이름 / client_error 는 160자로 자른 짧은 오류 메시지 — URL·이메일·전화번호·긴 ID 마스킹) · `league`(리그, 선택) · `has_results`(검색 결과 유무, 선택) 뿐입니다.
- **client_error(2026-12-26 · 2026-12-30 확장)**: `window` error · `unhandledrejection` 에 더해 ① 같은 출처 `SCRIPT`·`LINK` 로드 실패(`[404/LOAD] 태그 경로`) ② 감시 API 실패(`[API 상태] 메서드 경로` — 같은 출처 `/data/*`, supabase `/rest/v1/*` · `/functions/v1/*`, 401/429/AbortError/`analytics_events`/`/auth/v1/*` 제외, 네트워크 오류는 `[API 0]`) ③ 오더지 푸시 발송 실패(`[PUSH_FAIL] 실패/대상 codes=사유코드`, HTTP 200이어도 `failed > 0`) 를 `event_type = 'client_error'` 로 보냅니다. **세션당 최대 8건 · 같은 오류(분류+메시지)는 1회만** · Supabase 미연결/로컬 DEV·localhost 는 무시 · 메시지는 160자 컷이며 URL·쿼리스트링·토큰·UUID(`:id`)·12자리 초대토큰(`:token`)·이메일·전화번호 마스킹(Authorization·apikey·요청 본문·이름·구독주소는 절대 싣지 않음). 방문 통계 집계에는 넣지 않고 로그(→ 텔레그램)만 남깁니다.
- 프론트엔드(`src/features/wonju/analytics.ts`)는 Supabase 가 설정된 실서비스 빌드에서만,
  **익명 `anon` 키로 `POST /rest/v1/analytics_events` (`Prefer: return=minimal`) INSERT 만** 호출합니다.
  실패(테이블 미생성 404 · 권한 42501 · 네트워크)는 **콘솔 출력 없이 조용히 무시**하며 UI 를 막지 않습니다.
- `analytics_events` 테이블이 아직 없어도 사이트는 그대로 동작합니다. 관리자 **`방문 통계`** 탭에
  `아직 analytics_events 테이블 SQL이 실행되지 않았어요` 안내가 보이면 아래 SQL 을 실행하세요.
- 이 SQL 은 위의 **`관리자 계정 만들기`(<ADMIN_EMAIL>) · `관리자 전용 RLS SQL`** 을 이미 실행한
  상태를 전제로 합니다.

### 1) SQL Editor 에 붙여넣을 전체 SQL

**SQL Editor → New query** 에 아래 SQL 전체를 붙여넣고 **Run**.

```sql
-- ============================================================
-- WONJU.GG 「관리자 전용 조용한 방문 통계」 analytics_events
--   anon              : INSERT 만 허용 (SELECT · UPDATE · DELETE 불가)
--   authenticated 운영자 : SELECT · DELETE 만 허용 (이메일 = <ADMIN_EMAIL>)
--   개인정보(IP · 쿠키 · 이메일 · 기기 식별자) 컬럼 없음
-- ============================================================

-- 1) 테이블
create table if not exists public.analytics_events (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  event_type text not null
    check (event_type in ('tab', 'player', 'team', 'search', 'client_error')),
  target_key text not null
    check (char_length(target_key) between 1 and 120),
  label text
    check (label is null or char_length(label) <= 160),
  league text
    check (league is null or char_length(league) <= 40),
  has_results boolean
);

comment on table public.analytics_events is
  'WONJU.GG 관리자 전용 조용한 방문 통계. 개인정보 컬럼 없음. anon은 INSERT만, 운영자만 SELECT/DELETE.';
comment on column public.analytics_events.event_type is
  'tab=탭 조회, player=선수 프로필 조회, team=팀 전력 조회, search=검색, client_error=클라이언트·운영 오류(API·자산 404·푸시 실패 포함, 세션 8건·중복 1회·160자 컷)';
comment on column public.analytics_events.target_key is
  '집계 키: 탭 id / 선수 id / 팀 이름 / 소문자 검색어';
comment on column public.analytics_events.label is
  '표시용 이름: 탭 이름 · 선수 이름 · 팀 이름 · 검색어 원문';
comment on column public.analytics_events.league is
  '리그 이름(예: 북원리그) — 선택 값';
comment on column public.analytics_events.has_results is
  'search 전용: 검색 결과가 1건 이상 있었는지 (결과 0건 검색어 발굴용)';

-- 2) 인덱스: 최근 기간 조회 · 종류별 조회
create index if not exists analytics_events_created_at_idx
  on public.analytics_events (created_at desc);
create index if not exists analytics_events_type_created_at_idx
  on public.analytics_events (event_type, created_at desc);

-- 3) RLS 켜기 — 정책이 없는 동작은 기본 전부 거부
--    (SELECT 정책이 없으면 운영자 로그인 상태여도 빈 목록이 온다)
alter table public.analytics_events enable row level security;

-- 4) 테이블 권한: anon/authenticated 의 모든 권한을 회수한 뒤 필요한 것만 부여
revoke all on table public.analytics_events from anon, authenticated;
grant usage on schema public to anon;
--    anon 은 INSERT 만 (id·created_at 은 기본값이라 컬럼 목록에서 뺀다)
grant insert (event_type, target_key, label, league, has_results)
  on table public.analytics_events to anon;
--    authenticated 는 SELECT · DELETE 만 (실제 허용 범위는 아래 RLS 정책의 이메일 조건이 정한다)
grant select, delete on table public.analytics_events to authenticated;

-- 5) RLS 정책 3개
--    (a) anon INSERT: 값 검증 포함. has_results 는 search 일 때만 허용
drop policy if exists "analytics_events_insert_anon" on public.analytics_events;
create policy "analytics_events_insert_anon"
  on public.analytics_events for insert
  to anon
  with check (
    event_type in ('tab', 'player', 'team', 'search', 'client_error')
    and char_length(target_key) between 1 and 120
    and (label is null or char_length(label) <= 160)
    and (league is null or char_length(league) <= 40)
    and (has_results is null or event_type = 'search')
  );

--    (b) 운영자 SELECT
drop policy if exists "analytics_events_select_admin" on public.analytics_events;
create policy "analytics_events_select_admin"
  on public.analytics_events for select
  to authenticated
  using ((auth.jwt() ->> 'email') = '<ADMIN_EMAIL>');

--    (c) 운영자 DELETE (90일 지난 기록 정리)
drop policy if exists "analytics_events_delete_admin" on public.analytics_events;
create policy "analytics_events_delete_admin"
  on public.analytics_events for delete
  to authenticated
  using ((auth.jwt() ->> 'email') = '<ADMIN_EMAIL>');

-- 6) 도배 방지 트리거 (과도한 용량 방지)
--    · 분당 전체 300건을 넘으면 조용히 버린다
--    · 같은 종류(event_type) + 같은 대상(target_key)이 3초 안에 또 들어오면 중복으로 보고 조용히 버린다
--    · return null 로 INSERT 를 건너뛰므로 anon 쪽에는 오류가 보이지 않는다
--    · security definer: anon 이 SELECT 권한이 없어도 트리거 내부 집계는 가능
create or replace function public.analytics_events_guard()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if (select count(*) from public.analytics_events
      where created_at > now() - interval '1 minute') >= 300 then
    return null;
  end if;
  if exists (
    select 1 from public.analytics_events
    where created_at > now() - interval '3 seconds'
      and event_type = new.event_type
      and target_key = new.target_key
  ) then
    return null;
  end if;
  return new;
end;
$$;

-- 트리거 함수가 PostgREST RPC(/rest/v1/rpc/analytics_events_guard)로 노출되지 않게 실행 권한 회수
revoke all on function public.analytics_events_guard() from public, anon, authenticated;

drop trigger if exists analytics_events_guard_trg on public.analytics_events;
create trigger analytics_events_guard_trg
  before insert on public.analytics_events
  for each row execute function public.analytics_events_guard();
```

### 1-1) 이미 위 SQL 을 실행한 경우 — `client_error` 허용 마이그레이션 (2026-12-26)

`analytics_events` 가 이미 만들어진 상태라면 아래 SQL 만 한 번 실행하면 됩니다.
(실행 전에는 `client_error` INSERT 가 RLS·CHECK 에서 조용히 거부되어 사이트에는 아무 영향이 없습니다.)

```sql
-- 클라이언트 에러(client_error) 이벤트 허용 + label 160자
alter table public.analytics_events drop constraint if exists analytics_events_event_type_check;
alter table public.analytics_events
  add constraint analytics_events_event_type_check
  check (event_type in ('tab', 'player', 'team', 'search', 'client_error'));

alter table public.analytics_events drop constraint if exists analytics_events_label_check;
alter table public.analytics_events
  add constraint analytics_events_label_check
  check (label is null or char_length(label) <= 160);

drop policy if exists "analytics_events_insert_anon" on public.analytics_events;
create policy "analytics_events_insert_anon"
  on public.analytics_events for insert
  to anon
  with check (
    event_type in ('tab', 'player', 'team', 'search', 'client_error')
    and char_length(target_key) between 1 and 120
    and (label is null or char_length(label) <= 160)
    and (league is null or char_length(league) <= 40)
    and (has_results is null or event_type = 'search')
  );
```

### 2) 설정 확인 (같은 SQL Editor 에서 실행)

```sql
-- 정책: analytics_events_insert_anon / analytics_events_select_admin / analytics_events_delete_admin 3개면 정상
select policyname, cmd, roles
from pg_policies
where schemaname = 'public' and tablename = 'analytics_events';

-- 권한: anon 은 INSERT 만(true), SELECT/DELETE 불가(false)
--       authenticated 는 SELECT·DELETE 가능(true)
select
  has_any_column_privilege('anon', 'public.analytics_events', 'INSERT')      as anon_insert,   -- true
  has_table_privilege('anon', 'public.analytics_events', 'SELECT')           as anon_select,   -- false
  has_table_privilege('anon', 'public.analytics_events', 'UPDATE')           as anon_update,   -- false
  has_table_privilege('anon', 'public.analytics_events', 'DELETE')           as anon_delete,   -- false
  has_table_privilege('authenticated', 'public.analytics_events', 'SELECT')  as auth_select,   -- true
  has_table_privilege('authenticated', 'public.analytics_events', 'DELETE')  as auth_delete;   -- true
```

### 3) 확인

SQL 실행 후 https://wonju-gg.github.io/ 에서 **`기록 정정·의견 보내기` → `🔒 관리자` → 로그인 → `방문 통계`** 탭을 열면
최근 7일 / 30일 **탭 조회 · 선수 조회 · 검색** KPI 와 **인기 탭 · 많이 본 선수 · 많이 본 팀 ·
인기 검색어 · 결과 0건 검색어**가 보입니다. 기간을 바꾸거나 `새로고침`을 눌러 다시 읽을 수 있고,
하단 `90일 지난 기록 정리` 는 2단계 인라인 확인 후 90일이 지난 기록만 삭제합니다.

> ✅ `anon`(일반 방문자)은 INSERT 만 가능하고 읽을 수 없습니다. 조회·삭제는 운영자 이메일 JWT 로만 허용됩니다.
> ℹ️ 방문 통계는 로그인한 관리자 화면에만 보이며, 사이트의 일반 화면에는 아무 통계 숫자도 표시되지 않습니다.

### 문제가 생기면 (방문 통계)

- **`아직 analytics_events 테이블 SQL이 실행되지 않았어요`**: 위 1) SQL 이 아직 실행되지 않았습니다. Supabase SQL Editor 에서 전체를 실행하세요.
- **`analytics_events 테이블 권한이 없어요` (42501)**: 위 1) SQL 의 `grant select, delete ... to authenticated` 와 `analytics_events_select_admin` 정책이 실행됐는지 확인하세요.
- **비어 보여요**: 방문이 없으면 빈 표가 정상입니다. 방문이 있었는데도 비어 보이면 `analytics_events_select_admin` 정책의 이메일이 로그인한 계정과 같은지 확인하세요.
- **집계가 `최신 5,000건 기준 집계`로 표시돼요**: 최근 N일 기록이 5,000건을 넘었다는 뜻이며, 최신 5,000건만으로 집계합니다. `90일 지난 기록 정리` 로 오래된 기록을 줄이거나 기간을 7일로 좁혀 보세요.
- **SQL 로 직접 정리(선택)**: `delete from public.analytics_events where created_at < now() - interval '90 days';`
- **전체 삭제(선택)**: `truncate table public.analytics_events;`

---

## 선택: 공개 인기 검색어 RPC(`get_popular_players`) — 랭킹 홈 「🔥 인기」 칩 실시간 연동

랭킹 홈 검색창 아래 **`🔥 인기` 칩**을 `analytics_events` 의 실제 선수 조회(`event_type = 'player'`)를
최근 14일 집계한 **TOP 6** 으로 바꿔 줍니다. (기본값: 최근 14일 · 최대 6명)

- 프론트엔드(`src/features/wonju/popularPlayers.ts`)는 Supabase 가 설정된 실서비스 빌드에서만,
  **익명 `anon` 키로 `POST /rest/v1/rpc/get_popular_players` (`{ p_days: 14, p_limit: 6 }`) 만** 호출합니다.
  응답은 `Array<{ player_id: string; hits: number }>` — **원본 로그·검색어 텍스트·시간·개인정보는 나가지 않습니다.**
- **`sessionStorage` 60초 캐시(`wgg:popular-players:v2`)** 로 새로고침·탭 이동 시 중복 호출 0회,
  60초가 지나면 다시 조회해 클릭 집계가 1분 안에 반영됩니다(구버전 `v1` 10분 캐시는 무시).
  실패(404 RPC 미생성 · 401/403 · 네트워크 · 타임아웃 · 비정상 응답)는 **콘솔 에러 없이 조용히 무시**하고,
  실패는 캐시하지 않습니다.
- **성적 기반 고정 폴백 없음**: 실제 클릭 인기 선수(데이터에 존재하는 선수만 · 최대 6개 · 같은 선수 중복 0)만
  노출합니다. 클릭 집계가 0건이면 `[]` 라서 「🔥 인기」 칩 줄과 검색 드롭다운의 `오늘의 주목 선수` 섹션이 통째로 숨겨집니다.
- 로컬 개발(`import.meta.env.DEV`) 에서는 호출하지 않습니다.
- 이 SQL 은 위의 **`analytics_events` 테이블 SQL** 을 이미 실행한 상태를 전제로 합니다.

### 1) SQL Editor 에 붙여넣을 전체 SQL

**SQL Editor → New query** 에 아래 SQL 전체를 붙여넣고 **Run**.

```sql
-- ============================================================
-- WONJU.GG 공개 인기 선수 RPC — get_popular_players
--   · anon/authenticated: EXECUTE 만 허용 (analytics_events 원본 SELECT 는 그대로 차단)
--   · 반환: 최근 N일 선수 조회(event_type='player') player_id · hits 만
--   · 보안 하드닝: security definer + search_path = public, pg_temp
--                 p_days 1..30 · p_limit 1..10 강제
-- ============================================================
create or replace function public.get_popular_players(
  p_days int default 14,
  p_limit int default 6
)
returns table (
  player_id text,
  hits bigint
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select
    e.target_key as player_id,
    count(*)::bigint as hits
  from public.analytics_events e
  where e.event_type = 'player'
    and e.created_at >= now() - make_interval(days => greatest(1, least(coalesce(p_days, 14), 30)))
    and e.target_key is not null
    and length(e.target_key) between 1 and 120
  group by e.target_key
  order by count(*) desc, max(e.created_at) desc
  limit greatest(1, least(coalesce(p_limit, 6), 10));
$$;

revoke all on function public.get_popular_players(int, int) from public;
grant execute on function public.get_popular_players(int, int) to anon, authenticated;
```

> ℹ️ `security definer` 로 함수 소유자(관리자) 권한으로 집계하므로 `anon` 이 `analytics_events` 원본을
> 읽지 못해도(RLS·권한 차단 유지) 선수 ID·클릭 수 집계만 돌려줍니다. `set search_path = public, pg_temp` 와
> `p_days` 1..30 · `p_limit` 1..10 제한으로 임의 기간 대량 조회·search_path 주입을 막습니다.

### 2) 확인 (터미널 · 같은 SQL Editor)

```bash
# 200 + JSON 배열(최대 6건 · { player_id, hits } 만) 이면 정상
curl -s -i -X POST "$VITE_SUPABASE_URL/rest/v1/rpc/get_popular_players" \
  -H "apikey: $VITE_SUPABASE_ANON_KEY" \
  -H "Authorization: Bearer $VITE_SUPABASE_ANON_KEY" \
  -H "Content-Type: application/json" \
  -d '{"p_days":14,"p_limit":6}'
```

```sql
-- 함수 권한: anon/authenticated EXECUTE 가능(true) 이어야 정상
select
  has_function_privilege('anon', 'public.get_popular_players(int,int)', 'EXECUTE')          as anon_exec,   -- true
  has_function_privilege('authenticated', 'public.get_popular_players(int,int)', 'EXECUTE') as auth_exec;   -- true
```

### 3) 확인

SQL 실행 후 https://wonju-gg.github.io/ 랭킹 홈을 새로고침하면 `🔥 인기` 칩에 실제 클릭이 많은 선수가 나타납니다.
(조회가 쌓이기 전에는 칩이 표시되지 않음 · 60초 캐시 후 갱신)

### 문제가 생기면 (인기 검색어)

- **칩이 안 보여요**: 14일 안에 `event_type='player'` 조회가 0건이면(정상) 칩을 숨깁니다. RPC 가 `404` 일 수도 있으니 위 2) `curl` 로 상태를 확인하세요.
- **`404` / `PGRST202` (Could not find the function)**: 위 1) SQL 이 실행되지 않았습니다. SQL Editor 에서 전체를 실행하세요.
- **`401` / `403` / `42501 permission denied for function`**: `grant execute on function public.get_popular_players(int, int) to anon, authenticated;` 가 실행됐는지 확인하세요.
- **`401` / `403` (Invalid API key)**: `.env.local` · GitHub Secrets 의 `VITE_SUPABASE_ANON_KEY` 가 `anon`(public) 키인지 확인하세요.
- **바로 반영되지 않아요**: 브라우저 탭 `sessionStorage` 의 `wgg:popular-players:v2` 60초 캐시 때문입니다. 홈으로 돌아오거나 60초 뒤 새로고침하세요.
