# WONJU.GG 「개선 제보 · 자유 댓글」 무료 실시간 DB 연결 가이드 (Supabase 무료 티어)

WONJU.GG 는 정적 사이트(GitHub Pages)입니다. 댓글 DB 없이도 사이트는 그대로 동작하고,
아래 3단계로 **Supabase 무료 티어**를 연결한 뒤 다시 배포하면 사이트 오른쪽 아래
**「개선 제보」** 버튼에서 누구나 아이디어·오류·기록 정정을 실시간으로 남길 수 있습니다.

> 소요 시간: 약 5분 · 비용: 0원 (Supabase Free: 프로젝트 2개, DB 500MB, 월 5GB 전송)
> 개인정보는 받지 않는 구조(닉네임 선택 20자 + 내용 500자)로 만들어져 있습니다.

---

## 1단계 — Supabase 프로젝트 만들고 테이블 생성 (SQL 한 번 붙여넣기)

1. https://supabase.com 에 로그인 → **New project** → 이름 `wonju-gg`, 지역은 가까운 곳(예: Northeast Asia – Seoul/Tokyo), 비밀번호 설정 → 생성(1~2분).
2. 왼쪽 **SQL Editor** → **New query** → 아래 SQL 전체를 붙여넣고 **Run**.

```sql
-- 1) 댓글 테이블
create table if not exists public.wonju_feedback (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  kind text not null default 'idea' check (kind in ('idea','bug','data')),
  author text not null default '익명' check (char_length(author) <= 20),
  body text not null check (char_length(body) between 2 and 500),
  page text default ''
);

-- 2) 최신순 조회용 인덱스
create index if not exists wonju_feedback_created_idx on public.wonju_feedback (created_at desc);

-- 3) RLS: 누구나 읽기/등록만 가능(수정·삭제 불가), 개인정보 컬럼 없음
alter table public.wonju_feedback enable row level security;

drop policy if exists "wonju_feedback_read" on public.wonju_feedback;
create policy "wonju_feedback_read"
  on public.wonju_feedback for select
  to anon
  using (true);

drop policy if exists "wonju_feedback_insert" on public.wonju_feedback;
create policy "wonju_feedback_insert"
  on public.wonju_feedback for insert
  to anon
  with check (char_length(body) <= 500);

-- 4) 도배 방지(같은 내용 60초 내 재등록 차단 + 분당 6건 상한)
create or replace function public.wonju_feedback_ratelimit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if (select count(*) from public.wonju_feedback where created_at > now() - interval '1 minute') >= 6 then
    raise exception '잠시 후 다시 시도해 주세요 (분당 최대 6건)';
  end if;
  if exists (
    select 1 from public.wonju_feedback
    where body = new.body and created_at > now() - interval '60 seconds'
  ) then
    raise exception '같은 내용을 방금 등록했어요';
  end if;
  return new;
end;
$$;

drop trigger if exists wonju_feedback_ratelimit_trg on public.wonju_feedback;
create trigger wonju_feedback_ratelimit_trg
  before insert on public.wonju_feedback
  for each row execute function public.wonju_feedback_ratelimit();
```

## 2단계 — 프로젝트 URL · anon 공개 키 복사해서 저장

1. Supabase 왼쪽 **Project Settings → API** (또는 **Data API**)에서 두 값을 복사합니다.
   - **Project URL** (`https://xxxxxxxx.supabase.co`)
   - **anon / public key** (`eyJhbGci...` — 앞으로 나와도 되는 공개 키. **service_role 키는 절대 넣지 마세요!**)
2. 저장소 루트에 `.env.local` 파일을 만들고 아래 두 줄을 넣습니다(이 파일은 커밋하지 않습니다).

```bash
VITE_SUPABASE_URL=https://xxxxxxxx.supabase.co
VITE_SUPABASE_ANON_KEY=eyJhbGci...
```

3. GitHub 에도 같은 값을 넣어 주면 자동 배포에서도 활성화됩니다.
   GitHub 저장소 → **Settings → Secrets and variables → Actions → New repository secret**
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY`
   (워크플로 `.github/workflows/deploy.yml` 의 `npm run build` 단계에 `env:` 로 전달하면 됩니다)

## 3단계 — 다시 배포하고 버튼 확인

```bash
cd /workspace/wonju-gg-repo
npm run build        # check_data_integrity.py && tsc --noEmit && vite build
git push origin main # GitHub Actions 가 gh-pages 로 자동 배포
```

배포 1~2분 뒤 https://wonju-gg.github.io 에 들어가 오른쪽 아래 **「개선 제보」** 버튼 →
**💡 아이디어 / 🐛 오류 제보 / 📝 기록 정정** 중 골라 닉네임·내용을 적고 **등록** → 아래 **최근 댓글**에
바로 나타나면 연결 완료입니다.

### 키를 아직 넣지 않았을 때
- 사이트는 아무 오류 없이 그대로 동작합니다.
- 「개선 제보」 버튼을 누르면 *"실시간 댓글 DB가 아직 연결되지 않았어요"* 안내 박스만 깔끔하게 보입니다.
- 댓글은 Supabase 대시보드 **Table Editor → wonju_feedback** 에서 바로 확인·삭제할 수 있습니다(모니터링·관리).

### 문제가 생기면
- **댓글이 안 보여요**: 1단계의 `wonju_feedback_read` 정책(select to anon)이 실행됐는지 SQL Editor 에서 확인하세요.
- **등록이 401/403**: `.env.local` 의 `VITE_SUPABASE_ANON_KEY` 가 anon(public) 키인지 확인하세요.
- **도배가 많아요**: SQL Editor 에서 `delete from public.wonju_feedback where created_at < now() - interval '7 days';` 로 정리하거나 트리거의 상한(6건/분)을 낮추세요.
