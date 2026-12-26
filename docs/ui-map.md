# WONJU.GG 화면 지도 (UI Map)

> 기준: 2026-12-26 `2027 월간 MVP` 배포 후 `main`. 빠른 분석·수정을 위한 1장 요약. **새 작업 전 `docs/CHANGELOG.md`(최근 커밋 히스토리)와 이 파일만 먼저 확인.**
> 모든 화면은 `src/wonju.tsx`(App) 가 `useWonjuPage()` 상태를 내려주고, `?view=` 쿼리로 뷰를 고른다.

## 0. 공통

| 구분 | 내용 |
|---|---|
| 진입/라우팅 | `?view=leaderboard`(기본·생략) · `records` · `goldglove` · `team` · `profile` · `compare` · `schedule` — `src/features/wonju/useWonjuPage.ts` (`readUrlState` / `writeUrlState`, `history.pushState`) |
| 공통 크롬 | `components/Chrome.tsx` — `AppHeader`(상단 스트립·검색·탭), `MobileBottomNav`(하단 5칸: 랭킹·기록·골든글러브·팀전력·1:1비교), `PageHero`, `TopListCard`, `Pill` |
| 공통 부품 | `components/Shared.tsx` (`HelpTip`, `MethodologyDetails`, `TierBadge`, `TeamBadge`, `StatTh`, `useDialogA11y`, `rowActivateProps`), `components/CustomSelectSheet.tsx`(고대비 딥 네이비 바텀시트/PC 드롭다운), `components/AccordionSection.tsx`(공용 접이식 요약 스트립 — md 66px / sm 48px · `시즌 타이틀`·`월간 MVP`·밀스톤·기록실 접힘 공용), `components/FeedbackModal.tsx`(개선 제보 FAB+모달, `openFeedbackModal()`) |
| 데이터 파사드 | `dataClient.ts`(골든글러브·계보·배지·제보 등) · `math/mathData.ts`(math/games JSON 캐시 로더) · `useWonjuData.ts`(연도별 분할 번들 `web/seasons/{연도}.json`) |
| 부트 로드 | `data/meta.json` → `data/web/seasons/index.json` → 최신 시즌(2025·2026) `web/seasons/{연도}.json` → 검색 시 `web/seasons/players.json`, 아카이브는 필요할 때 `web/seasons/2008~2024.json` |
| 푸터 | `src/wonju.tsx` — `출처: 게임원 공개 기록` + `정정·개선 요청은 제보함`(버튼 → `openFeedbackModal()`) |
| 보안 | `index.html` CSP(`default-src 'self'`, connect: Supabase·Open-Meteo), `sourcemap:false`, `console` 제거 |

## 1. 6개 화면 + 프로필

| # | 화면 | URL | 담당 컴포넌트 | 섹션 순서 (위→아래) | 주로 쓰는 JSON | 특이사항 |
|---|---|---|---|---|---|---|
| 1 | **랭킹 홈** (티어 랭킹) | `/` (또는 `?view=leaderboard`) | `components/LeaderboardView.tsx` (+`ScheduleHomeCard`, `GymLeadersHomeCard`, `MonthlyMvpCard`, `TopListCard`) | ① `2027 경기일정` 진입 카드(모바일만, `sm:hidden`) → ② `타자/투수 TOP 4` — 모바일 `[타자 TOP 4 \| 투수 TOP 4]` 탭 1장, PC(lg+) 2열 카드 → ③ `티어 분포` 카드 → ④ `2026 시즌 타이틀` (`AccordionSection` 접힘) → ⑤ `2027 월간 MVP` (`AccordionSection` 접힘 · 2027년 3월 개막 전에는 대기 상태 + 선정 기준 공식 2줄, 실데이터 시 최신 월 4인 MVP + 월 선택 + 선수 탭 프로필 이동) → ⑥ `통산 기록 달성 임박` (`AccordionSection` 접힘) → ⑦ 필터 툴바(포지션·리그·시즌 스텝퍼·세부 필터·표/카드 도감) → ⑧ 랭킹 표(모바일 3지표 칩 + 10행 자연 스크롤, 페이지당 10명 `/ 1 / 13`) → ⑨ 페이지네이션 | `web/seasons/*.json`, `games/gym_leaders.json`, `games/monthly_mvp.json`, `games/schedule_upcoming.json` | 표는 `max-h` 내부 스크롤 없음. `pageSize = viewMode==='cards' ? 24 : 10` (`useWonjuPage.ts`). 첫 화면 FAB(개선 제보)는 모바일에서 숨김(스크롤 120px 이상 + 스크롤 업 정지 시 표시). `monthly_mvp.json` = `scripts/build_monthly_mvp.py` 산출(`minSeason: 2027`, 2027 데이터 없으면 `months: []`), 각 월/리그에 `avgTeamGames`·`minPa`·`minOuts` 기록 |
| 2 | **역대 기록실** | `?view=records` | `components/RecordsView.tsx` (+`records/RecordsEnvTimeline`, `RecordsStadiumCompare`, `RecordsControls`, `RecordsBatterBoards` / `RecordsPitcherBoards`, `RecordsTeamTitlesBoard`, `RecordsPlayoffSummary`, `HallOfFamePanel`) | 서브탭 `기록실 보드 \| 명예의 전당` → ① `원주 18개 시즌 득점 환경 연대기`(접힘) → ② `태장 1~4구장 비교 (파크 팩터)`(접힘, 환경 묶음) → ③ 컨트롤(리그 `북원/영서` · `타자/투수` · `연도별 순위/역대 1위/통산 순위` · 연도 드롭다운 · 부문 드롭다운(모바일)/칩(PC)) → ④ 연도별·역대·통산 보드(10명 + `더보기`) → ⑤ `구단 수비 · 팀워크 타이틀 보드`(접힘) → ⑥ `포스트시즌(가을야구)`(접힘) | `games/stadiums.json`, `math/game_ml_insights.json`(`errorAnalytics`), `playoff_summary.json`, `games/hall_of_fame.json`, `math/math_priors.json`(연대기 펼침), 전체 연도 `web/seasons/*.json`(역대/통산/연대기) | 접힘 스트립 4개 모두 `AccordionSection`(md, 66px). 구장 비교 배지 영역 `min-h-[50px] sm:min-h-[24px]` 고정 → 4구장 PF 박스 top 정렬 0px 오차. 타이틀 보드 내부 탭·칩 최소 36px. 명예의 전당은 별도 탭 |
| 3 | **골든글러브** | `?view=goldglove` | `components/GoldGloveView.tsx` (+`GoldGloveField`) | ① 시상식 헤더 → ② 리그 탭(`북원리그 2부 \| 영서리그 3부`) + 모드(`시즌별 수상자 \| 연도별 수상 기록`) → ③ 시즌 연도 `CustomSelectSheet` 1칸 + `그라운드 \| 포지션 표` 토글 → ④ 그라운드 뷰(9수비+DH) 또는 포지션 표(10행) → ⑤ 시즌 요약·`수상 기준 간단 보기`(details) → ⑥ 연도별 수상 기록(아카이브) | `games/gold_glove.json` | 연도 가로 스트립 삭제 → 드롭다운(`data-testid="gg-season-select"`, `2026~2008` 18개, 기록 없는 시즌은 `기록 없음` 표기) |
| 4 | **팀 전력** | `?view=team` (+`team=<팀명>&year=<연도>`, `league=북원리그\|영서리그`) | `components/TeamView.tsx` (+`TeamFilterBar`, `LineupOptimizerPanel`, `FieldLineupBoard`) | ① 필터바(연도·리그·팀 검색 드롭다운·`전력·로스터 \| 7이닝 타순`) → ② 3단 요약(공격력·마운드·팀 티어 분포) → ③ `내 팀 전력 진단 & 스페셜리스트` — 헤더·Elo/SRS/최근5G·공식 공격/수비 순위·피타고리안만 열고, 하위 5블록(`수비 안정도`, `타선 분산도`, `팀 강점 포인트`, `보완·전술`, `스페셜리스트`)은 `AccordionSection`(sm, 57px) 접힘 → ④ 타자·투수 로스터(티어순, 기본 10명 + `더보기 (+N명)` — 내부 `max-h` 스크롤 없음) → ⑤ `북원 · 영서 팀 전력 비교표` | `games/team_lineage.json`, `team_rankings_official.json`, `math/game_ml_insights.json`, `math/math_priors.json`·`math_graph.json`·`math_forecasts.json`(라인업 탭), `games/lineup_defense.json` | 7이닝 고정(`TEAM_ERA_BASIS=7`). 로스터 `더보기` 상태는 팀/연도 변경 시 초기화 |
| 5 | **1:1 비교** | `?view=compare` (+`a=<id>&b=<id>`) | `components/CompareView.tsx` (+`BayesianComparePanel`) | ① 비교 유형(타자/투수)·기간 선택 + 선수 A/B 선택 → ② 핵심 지표 비교 카드 → ③ 베이지안 비교(분석 방법론 details) | `games/player_traits_map.json`, `games/splits/{샤드}.json`(`getPlayerSplit`), `math/math_priors.json`, `math/math_forecasts.json` | 투수는 7/9이닝 토글 없음. 기간 기본 최신 시즌 |
| 6 | **경기일정** | `?view=schedule` | `components/ScheduleView.tsx` | ① 현재 태장동 날씨 바(Open-Meteo, `오늘 태장동 맑음 · -11°C · 강수 0%`) → ② 빈 상태 `2027 시즌 일정 공지 대기 중`(또는 리그 탭·내 팀 고정·날짜별 경기) → ③ 하단 안내(매주 월요일 아침 자동 점검 1회만 표기) | `games/schedule_upcoming.json` + 외부 Open-Meteo API(16일 예보) | 하단 내비 5칸에는 없음(모바일=홈 일정 카드, PC=상단 `일정` 버튼). 리그 표기는 `북원/영서`만 (`2부/3부` 금지). |
| 7 | **프로필** (선수 도감) | `?view=profile&player=<id>&type=BATTER\|PITCHER` | `components/ProfileView.tsx` (+`profile/ProfileHeroCard`, `ProfileMathLabCard`, `SprayChartCard`, `PlayerSplitsCards`, `SavantPercentileCard`, `PlayerBadgesBar`, `Wrapped2026Modal`, `ShareCardPreviewModal`) | ① 히어로 카드(티어·W-Score·기간/투타 전환) → ② 시즌 스플릿 카드 → ③ Savant 백분위 / Wrapped 2026 → ④ 수리통계 랩(`MethodologyDetails`) → ⑤ 스프레이 차트 → ⑥ 배지 | `games/splits/{샤드}.json`, `games/player_traits_map.json`, `games/player_badges.json`, `games/wrapped_2026.json`, `games/players_meta.json`, `ml_insights.json`, `math/math_forecasts.json`, `math/game_ml_insights.json` | 모든 화면에서 선수 이름 탭 → 이 화면으로 이동. 외부 공유 카드(`shareCard.ts`) 지원 |

## 2. 빠른 점검

```bash
npm run build          # check_data_integrity.py + tsc --noEmit + vite build
python3 scripts/pipeline.py --check   # 무결성·계약·SHA-256
npm run check:ui       # (선택) 390×844 6화면 빠른 자동 UI 점검 — playwright-core 필요
#   다른 서버로 확인: node scripts/quick_ui_check.mjs --base https://wonju-gg.github.io/
```

- `scripts/quick_ui_check.mjs`: 6개 화면 scrollHeight · 가로 오버플로 · 콘솔/페이지/CSP/HTTP 에러 · 금지어(`우산`, `민사고`, `demo-2027`, 일정 화면 `2부/3부`) · 첫 화면 FAB 겹침을 표로 출력, 이상 시 exit 1.
- `playwright-core` 는 `package.json` 에 넣지 않는다(빌드·CI 영향 0). 설치돼 있지 않으면 안내 후 SKIP.
