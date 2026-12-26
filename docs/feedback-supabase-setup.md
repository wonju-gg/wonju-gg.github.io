# WONJU.GG 「개선 제보」 익명 · 비공개 제보함 연결 가이드 (Supabase 무료 티어)

WONJU.GG는 정적 사이트(GitHub Pages)입니다. 오른쪽 아래 **「개선 제보」** 버튼을 누르면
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
-- WONJU.GG 「개선 제보」 익명 비공개 제보함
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
set search_path = public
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

저장소 루트(`/workspace/wonju-gg-repo/.env.local`)에 아래 두 줄을 넣습니다.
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
cd /workspace/wonju-gg-repo
npm run build        # check_data_integrity.py && tsc --noEmit && vite build
git push origin main # GitHub Actions 가 GitHub Pages 로 자동 배포
```

배포 1~2분 뒤 https://wonju-gg.github.io/ 에 들어가 오른쪽 아래 **「개선 제보」** →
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
- 「개선 제보」 모달을 열면 **"제보 수신함 연결 준비 중 — 지금은 제보를 보낼 수 없어요"**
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

- Email: `hopedad.0604@gmail.com`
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
  using ((auth.jwt() ->> 'email') = 'hopedad.0604@gmail.com');

drop policy if exists "feedback_delete_admin" on public.feedback;
create policy "feedback_delete_admin"
  on public.feedback for delete
  to authenticated
  using ((auth.jwt() ->> 'email') = 'hopedad.0604@gmail.com');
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

그다음 https://wonju-gg.github.io/ 에서 오른쪽 아래 **「개선 제보」** → 모달 하단의 **`🔒 관리자`** →
관리자 이메일·비밀번호 입력 → **로그인** → **`관리자 전용 제보함`** 에 제보가 보이면 성공입니다.

### 문제가 생기면 (관리자 화면)

- **`이메일 또는 비밀번호가 올바르지 않아요`**: Authentication → Users 에서 이메일·비밀번호를 확인하고,
  `Auto Confirm User` 가 체크돼 있는지(또는 Confirm email 완료 상태인지) 확인하세요.
- **목록이 비어 보이거나 `관리자 권한이 없거나 아직 관리자 RLS 정책이 적용되지 않았어요`**:
  위 2) SQL 이 실행됐는지, 로그인한 계정의 이메일이 정책의 이메일과 정확히 같은지 확인하세요.
- **`로그인이 만료됐어요`**: 탭을 닫으면 세션이 사라집니다. 다시 로그인하세요.
- **관리자 화면을 끄고 싶을 때**: 프론트엔드(`FeedbackModal.tsx`)에서 `🔒 관리자` 링크만 제거하면 됩니다.
