# WONJU.GG 화면 지도 (UI Map)

> 기준: 2026-12-26 `최근 5경기 폼 · 라이벌 · 티어 스냅샷 · UI 3종 · 에러 수집` 배포 후 `main`. 빠른 분석·수정을 위한 1장 요약. **새 작업 전 `docs/CHANGELOG.md`(최근 커밋 히스토리)와 이 파일만 먼저 확인.**
> 모든 화면은 `src/wonju.tsx`(App) 가 `useWonjuPage()` 상태를 내려주고, `?view=` 쿼리로 뷰를 고른다. 본문 `max-w-[1500px]`(데스크톱 확장 · 1440px 뷰포트 = 풀폭).

## 0. 공통

| 구분 | 내용 |
|---|---|
| 진입/라우팅 | `?view=leaderboard`(기본·생략) · `records` · `goldglove` · `team` · `profile` · `compare` · `schedule` — `src/features/wonju/useWonjuPage.ts` |
| URL 상태 유지(F5) | `useWonjuPage.ts` 가 핵심 상태를 URL 쿼리에 동기화(`replaceState` · 화면 이동은 `pushState`) — 랭킹 `season`(시즌/ALL)·`league`(영서리그만)·`pos=PITCHER`·`tier`·`mode=cards`·`detail`·`qual=0`·`sort`·`dir` / 프로필 `player`·`type`·`tab`(요약·스카우트·기록)·`pperiod` / 비교 `a`·`b`·`cseason` / 팀 `team`·`year`. 화면 안 로컬 상태는 `src/features/wonju/urlParams.ts` 로 — 기록실 `rtab`·`rleague`·`rpos`·`rmode`·`ryear`, 골든글러브 `gleague`·`gmode`·`gyear`·`gview`, 팀 전력 `ttab` |
| 공통 크롬 | `components/Chrome.tsx` — `AppHeader`(상단 스트립·검색·탭 · **인기 검색어 칩은 `leaderboard`(랭킹 홈) 전용** — 다른 탭에선 숨김), `MobileBottomNav`(하단 5칸: 랭킹·기록·골든글러브·팀전력·1:1비교), `PageHero`, `TopListCard`, `Pill` |
| 공통 부품 | `components/Shared.tsx` (`HelpTip`, `MethodologyDetails`, `TierBadge`, `TeamBadge`, `StatTh`, `useDialogA11y`, `rowActivateProps`), `components/CustomSelectSheet.tsx`(고대비 딥 네이비 바텀시트/PC 드롭다운), `components/AccordionSection.tsx`(공용 접이식 요약 스트립 — md 66px / sm 48px · `시즌 타이틀`·`월간 MVP`·밀스톤·기록실 접힘 공용), `components/TierChangeBadge.tsx`(직전 티어 스냅샷 대비 ▲/▼ — 변동 0이면 null 렌더), `components/FeedbackModal.tsx`(「기록 정정·의견 보내기」 FAB+모달, `openFeedbackModal()` · FAB 짧은 라벨 `의견 보내기`) |
| 데이터 파사드 | `dataClient.ts`(골든글러브·계보·배지·제보·최근 5경기 폼 `loadRecentFormSeason(연도)`·티어 스냅샷 `loadTierSnapshotPrev()` 등) · `math/mathData.ts`(math/games JSON 캐시 로더) · `useWonjuData.ts`(연도별 분할 번들 `web/seasons/{연도}.json`) |
| 부트 로드 | `data/meta.json` → `data/web/seasons/index.json` → 최신 시즌(2025·2026) `web/seasons/{연도}.json` → 검색 시 `web/seasons/players.json`, 아카이브는 필요할 때 `web/seasons/2008~2024.json` · 프로필 최근 폼은 `games/recent_form/{최신 시즌}.json` 지연 로드 |
| 푸터 | `src/wonju.tsx` — `출처: 게임원 공개 기록` + `기록 정정·의견 보내기`(버튼 → `openFeedbackModal()`) + `원주 리그 통산` 각주·기준일 |
| 보안 · 텔레메트리 | `index.html` CSP(`default-src 'self'`, connect: Supabase·Open-Meteo), `sourcemap:false`, `console` 제거. `analytics.ts` — 조용한 방문 통계(tab/player/team/search) + **클라이언트 에러 수집**(window error·unhandledrejection → `event_type: 'client_error'`, 화면 view + 160자 컷·URL/이메일/전화번호/긴 ID 마스킹, 세션당 최대 3건, Supabase 미설정·로컬 DEV 완전 무시) |

## 1. 6개 화면 + 프로필

| # | 화면 | URL | 담당 컴포넌트 | 섹션 순서 (위→아래) | 주로 쓰는 JSON | 특이사항 |
|---|---|---|---|---|---|---|
| 1 | **랭킹 홈** (티어 랭킹) | `/` (또는 `?view=leaderboard`) | `components/LeaderboardView.tsx` (+`ScheduleHomeCard`, `GymLeadersHomeCard`, `MonthlyMvpCard`, `TopListCard`) | ① `2027 경기일정` 진입 카드(모바일만, `sm:hidden`) → ② `타자/투수 TOP 4` — 모바일 `[타자 TOP 4 \| 투수 TOP 4]` 탭 1장, PC(lg+) 2열 카드 → ③ `티어 분포` 카드 → ④ `2026 시즌 타이틀` (`AccordionSection` 접힘) → ⑤ `2027 월간 MVP` (`AccordionSection` 접힘 · 대기/실데이터 본문 하단 **`기준일 YYYY. MM. DD.`** 1줄 · 2027년 3월 개막 전에는 대기 상태 + 선정 기준 공식 2줄, 실데이터 시 최신 월 4인 MVP + 월 선택 + 선수 탭 프로필 이동) → ⑥ `통산 기록 달성 임박` (`AccordionSection` 접힘) → ⑦ 필터 툴바(포지션·리그·시즌 스텝퍼·세부 필터·표/카드 도감) → ⑧ 랭킹 표(모바일 3지표 칩 + 10행 자연 스크롤, 페이지당 10명 `/ 1 / 13`) → ⑨ 페이지네이션 | `web/seasons/*.json`, `games/gym_leaders.json`, `games/monthly_mvp.json`, `games/schedule_upcoming.json`, `tier_snapshot_prev.json` | 표는 `max-h` 내부 스크롤 없음. `pageSize = viewMode==='cards' ? 24 : 10` (`useWonjuPage.ts`). 첫 화면 FAB(의견 보내기)는 모바일에서 숨김(스크롤 120px 이상 + 스크롤 업 정지 시 표시). `monthly_mvp.json` = `scripts/build_monthly_mvp.py` 산출(`minSeason: 2027`, 2027 데이터 없으면 `months: []`), 각 월/리그에 `avgTeamGames`·`minPa`·`minOuts` 기록. 티어 배지 옆 `TierChangeBadge` — 직전 스냅샷과 같으면 표시 0. 인기 검색어 칩은 이 화면에만 노출 |
| 2 | **역대 기록실** | `?view=records` (+`rtab`·`rleague`·`rpos`·`rmode`·`ryear`) | `components/RecordsView.tsx` (+`records/RecordsControls`, `RecordsBatterBoards` / `RecordsPitcherBoards`, `RecordsEnvTimeline`, `RecordsStadiumCompare`, `RecordsTeamTitlesBoard`, `RecordsPlayoffSummary`, `HallOfFamePanel`) | 서브탭 `기록실 보드 \| 명예의 전당` → (보드 탭) `OfficialBasisNote` → ① 컨트롤(리그 `북원/영서` · `타자/투수` · `연도별 순위/역대 1위/통산 순위` · 연도·부문(모바일 2칸 한 줄/PC 칩)) → ② 연도별·역대·통산 보드(10명 + `더보기` · **첫 화면 바로 노출**) → ③ `원주 18개 시즌 득점 환경 연대기`(접힘) → ④ `태장 1~4구장 비교 (파크 팩터)`(접힘) → ⑤ `구단 수비 · 팀워크 타이틀 보드`(접힘) → ⑥ `포스트시즌(가을야구)`(접힘) | `games/stadiums.json`, `math/game_ml_insights.json`(`errorAnalytics`), `playoff_summary.json`, `games/hall_of_fame.json`, `math/math_priors.json`(연대기 펼침), 전체 연도 `web/seasons/*.json`(역대/통산/연대기) | 접힘 스트립 4개 모두 `AccordionSection`(md, 66px). 구장 비교 배지 영역 `min-h-[50px] sm:min-h-[24px]` 고정 → 4구장 PF 박스 top 정렬 0px 오차. 타이틀 보드 내부 탭·칩 최소 36px. 명예의 전당은 별도 탭. 히어로 모바일 슬림(부제 1줄·배지 모바일 숨김) |
| 3 | **골든글러브** | `?view=goldglove` (+`gleague`·`gmode`·`gyear`·`gview`) | `components/GoldGloveView.tsx` (+`GoldGloveField`) | ① 시상식 헤더 → ② 리그 탭(`북원리그 2부 \| 영서리그 3부`) + 모드(`시즌별 수상자 \| 연도별 수상 기록`) → ③ 시즌 연도 `CustomSelectSheet` 1칸 + `그라운드 \| 포지션 표` 토글 → ④ 그라운드 뷰(9수비+DH) 또는 포지션 표(10행) → ⑤ 시즌 요약·`수상 기준 간단 보기`(details) → ⑥ 연도별 수상 기록(아카이브) | `games/gold_glove.json` | 연도 가로 스트립 삭제 → 드롭다운(`data-testid="gg-season-select"`, `2026~2008` 18개, 기록 없는 시즌은 `기록 없음` 표기). 탭·리그·연도·보기 방식은 URL 유지 |
| 4 | **팀 전력** | `?view=team` (+`team=<팀명>&year=<연도>`, `league=북원리그\|영서리그`, `ttab=lineup`) | `components/TeamView.tsx` (+`TeamFilterBar`, `LineupOptimizerPanel`, `FieldLineupBoard`) | ① 필터바(연도·리그·팀 검색 드롭다운·`전력·로스터 \| 7이닝 타순`) → ② 3단 요약(공격력·마운드·팀 티어 분포) → ③ `내 팀 전력 진단 & 스페셜리스트` — 헤더·Elo/SRS/최근5G·공식 공격/수비 순위·피타고리안만 열고, 하위 5블록(`수비 안정도`, `타선 분산도`, `팀 강점 포인트`, `보완·전술`, `스페셜리스트`)은 `AccordionSection`(sm, 57px) 접힘 → ④ 타자·투수 로스터(티어순, 기본 10명 + `더보기 (+N명)` — 내부 `max-h` 스크롤 없음) → ⑤ `북원 · 영서 팀 전력 비교표` | `games/team_lineage.json`, `team_rankings_official.json`, `math/game_ml_insights.json`, `math/math_priors.json`·`math_graph.json`·`math_forecasts.json`(라인업 탭), `games/lineup_defense.json` | 7이닝 고정(`TEAM_ERA_BASIS=7`). 로스터 `더보기` 상태는 팀/연도 변경 시 초기화. `ttab`(전력·로스터/7이닝 타순) URL 유지 |
| 5 | **1:1 비교** | `?view=compare` (+`a=<id>&b=<id>&cseason=<연도\|ALL>`) | `components/CompareView.tsx` (+`BayesianComparePanel`) | ① 비교 유형(타자/투수/투타 맞대결)·기간 선택 + 선수 A/B 선택 → ② VS 헤더 → ③ 핵심 비교/VS 판정(`예상 성적 & 승리 확률 비교`) → ④ 항목별 우위 비교(분석 방법론 details) | `games/player_traits_map.json`, `games/splits/{샤드}.json`(`getPlayerSplit`), `math/math_priors.json`, `math/math_forecasts.json` | 투수는 7/9이닝 토글 없음. 기간 기본 최신 시즌. **A·B 모두 선택되면** 상단 타이틀·A/B 카드의 중복 메타(종합 스탯·팀·티어 배지·아키타입)를 숨겨 슬림화 → VS 헤더·VS 판정 카드가 첫 화면에 바로 보임(390: 판정 top ≈ 700px) |
| 6 | **경기일정** | `?view=schedule` | `components/ScheduleView.tsx` | ① 현재 태장동 날씨 바(Open-Meteo, `오늘 태장동 맑음 · -11°C · 강수 0%`) → ② 빈 상태 `2027 시즌 일정 공지 대기 중`(또는 리그 탭·내 팀 고정·날짜별 경기) → ③ 하단 안내(매주 월요일 아침 자동 점검 1회만 표기) | `games/schedule_upcoming.json` + 외부 Open-Meteo API(16일 예보) | 하단 내비 5칸에는 없음(모바일=홈 일정 카드, PC=상단 `일정` 버튼). 리그 표기는 `북원/영서`만 (`2부/3부` 금지). |
| 7 | **프로필** (선수 도감) | `?view=profile&player=<id>&type=BATTER\|PITCHER&tab=summary\|scout\|records&pperiod=<연도\|ALL>` | `components/ProfileView.tsx` (+`profile/ProfileHeroCard`, **`profile/ProfileRecentFormCard`**, `ProfileToolbar`, `ProfileTabBar`, `ProfileMathLabCard`, `SprayChartCard`, `PlayerSplitsCards`, `SavantPercentileCard`, `PlayerBadgesBar`, `Wrapped2026Modal`, `ShareCardPreviewModal`) | ① **히어로 카드 최상단 — 이름 · 팀 · 티어 배지(+티어 변동 배지) · 티어 점수 · `라이벌 비교: {이름} →` 버튼** → ② 액션 툴바(랭킹 목록·도감 검색·타자/투수 전환·1:1 비교·`내 카드 저장`·2026 결산·링크 복사·선수 검색) → ③ 세부 탭(`요약 \| 타구·스카우팅 \| 시즌 기록`) + 조회 기간·자책 기준 → ④ `OfficialBasisNote` → ⑤ (요약) **`최근 N경기 폼` 카드**(최신 시즌 정규리그 최근 최대 5경기 · 하단 `정규리그 기준 · 기준일 YYYY. MM. DD.`) → 배지 바 → Savant 백분위 / Wrapped 2026 → 통산 추이 → 스플릿 → 스탯 바 → (스카우트) 스프레이·수리통계 랩·ML → (기록) 자격·마일스톤·시즌 표 | `games/recent_form/{연도}.json`, `games/splits/{샤드}.json`, `games/player_traits_map.json`, `games/player_badges.json`, `games/wrapped_2026.json`, `games/players_meta.json`, `ml_insights.json`, `math/math_forecasts.json`, `math/game_ml_insights.json`, `tier_snapshot_prev.json` | 모든 화면에서 선수 이름 탭 → 이 화면으로 이동. 외부 공유 카드(`shareCard.ts`) 지원. **라이벌 자동 추천**: 같은 리그·같은 포지션(타자/투수)·선수의 최신 시즌, 랭킹 홈 기본 정렬(타자 OPS↓·투수 ERA↑) 규정 충족자 중 내 바로 위(내가 1위면 바로 아래 2위) → 클릭 시 `?view=compare&a=내ID&b=라이벌ID` 로 바로 이동(`openCompareWithRival`). `tab`·`pperiod` 로 새로고침 유지 |

## 2. 데이터 산출물 (이번 추가)

| 파일 | 생성 | 내용 |
|---|---|---|
| `public/data/games/recent_form/{연도}.json` | `scripts/build_recent_form.py` (`pipeline.py --all` 포함) | 각 선수·역할(타자 `b`/투수 `p`)의 **최신 시즌 주 소속** 최근 최대 5경기 — 날짜·상대·점수·팀 결과·경기 기록(정규리그 · 2010 제외 · 몰수/기권 제외). 18개 연도 · 약 1.3MB |
| `public/data/tier_snapshot_prev.json` | `scripts/build_tier_snapshot.py` (+ `scripts/build_tier_snapshot.mjs` — `domain.ts` 를 esbuild 로 번들해 프론트와 같은 계산식) | 최신 시즌(2026) 리그·포지션별 규정 충족자의 직전 티어·점수·순위 스냅샷(241명 · 25.7KB). **새 경기 파싱 전에** 실행해 직전 상태를 저장 → 화면은 현재 값과 비교해 실제 변동이 있을 때만 ▲/▼ 배지(같거나 시즌이 다르면 배지 없음) |

## 3. 빠른 점검

```bash
npm run build          # check_data_integrity.py + tsc --noEmit + vite build
python3 scripts/pipeline.py --check   # 무결성·계약·SHA-256
npm run check:ui       # (선택) 390×844 6화면 빠른 자동 UI 점검 — playwright-core 필요
#   다른 서버로 확인: node scripts/quick_ui_check.mjs --base https://wonju-gg.github.io/
```

- `scripts/quick_ui_check.mjs`: 6개 화면 scrollHeight · 가로 오버플로 · 콘솔/페이지/CSP/HTTP 에러 · 금지어(`우산`, `민사고`, `demo-2027`, 일정 화면 `2부/3부`) · 첫 화면 FAB 겹침을 표로 출력, 이상 시 exit 1.
- `playwright-core` 는 `package.json` 에 넣지 않는다(빌드·CI 영향 0). 설치돼 있지 않으면 안내 후 SKIP.
