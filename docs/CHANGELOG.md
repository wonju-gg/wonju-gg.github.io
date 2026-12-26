# WONJU.GG 변경 기록 (CHANGELOG)

> **새 작업 전에는 이 파일(`docs/CHANGELOG.md`)과 `docs/ui-map.md`만 먼저 확인하고, 바뀐 화면만 `npm run check:ui`(또는 `node scripts/quick_ui_check.mjs`)로 검증한다.**
> 무거운 전체 빌드·전수 QA는 필요할 때만 — 아래 최근 커밋 표로 관련 커밋·날짜를 먼저 찾고, 커밋할 때마다 이 표 맨 위에 새 항목을 추가한다.

기준: `main` · 최근 60개 커밋 + 이번 커밋 (최신 → 과거)

| 커밋 | 날짜 | 핵심 요약 |
|---|---|---|
| `(이번 커밋)` | 2026-12-27 | **style(footer)** `[데이터 기준]` **모바일 푸터·안내 박스 `·` 구분자 줄바꿈 완벽 정리 — 360·390·640·768·1024·1440 실측 줄 앞/줄 끝 매달린 `·` 0건** — `src/wonju.tsx` 푸터: 모바일(`<sm`)은 `·` 구분자 숨김(`hidden sm:inline`) + 항목마다 한 줄 중앙 정렬(`flex-col` · `gap-y-0.5` · `whitespace-nowrap`) → `원주시야구소프트볼협회 비공식 기록실` / `출처: 게임원 공개 기록` / `기록 정정·의견 보내기`, 각주는 `원주 리그 통산 = … 2008~2026` / `(2010 제외 · 몰수 제외)` / `포스트시즌(2011~2026)은 별도 표기` / `기준일 2026. 12. 21.` 4줄 · `sm+` 는 `flex-row flex-wrap` 한 줄 `·` 구분자(기준일 각주는 `md+` 에서만 `·` · 768 이상 1줄 · 1440 기존과 동일) + **`Shared.tsx` `OfficialBasisNote`**: scope 를 `·` 로 나눈 덩어리 단위로 모바일(`<md`)은 `·` 숨김 + 덩어리마다 한 줄(`원주 리그 통산 = 정규리그 2008~2026` / `2010 제외` / `몰수 제외` / `포스트시즌 별도` / `기준일 2026. 12. 21.`), `md+` 는 한 줄 `·` 구분자(768·1024·1440 1줄) — 390 홈·기록실·1:1 비교·프로필 줄 끝 `·` 매달림 제거 + **같은 유형 모바일 매달림 3곳 함께 정리**: `ScheduleView.tsx` 하단 안내 `구장·시간이` `whitespace-nowrap`(줄 끝 `구장·` 방지) + `최근 반영` 앞 `·` 모바일 숨김 · `GoldGloveView.tsx` `수상 기준 간단 보기` 비중을 두 덩어리(`비중: 지명타자 100:0 · 1루·외야 70:30` / `포수·내야 60:40 · 투수 85:15`)로(360 줄 끝 `포수·내야 60:40 ·` 방지) · `profile/ProfileRecentFormCard.tsx` 요약 보조 문구 `block sm:inline` + `·` 모바일 숨김(프로필 `최근 5경기 폼` 줄 앞 `· 5경기 …` 방지) · `npm run build` 0에러 · `pipeline.py --check` PASS · `quick_ui_check` 6/6 PASS — 데이터 수치·계산식 변경 0건 |
| `bbf5193` | 2026-12-27 | **fix(ui)** `[데이터 기준]` **`?pos=PITCHER` 직접 접속 시 `통산 기록 달성 임박` 보드가 타자 기준으로 남던 문제** — `milestones.ts` `buildUpcomingMilestonesBoard(..., onlyType)` · `LeaderboardView.tsx` 가 현재 포지션(`positionTab`) 풀만 스캔 → 투수 모드 요약 `북원 투수 6명 임박 — 이원택·나동주·최광수 외 3명`(펼침: 통산 투구이닝·탈삼진·승리·세이브·등판 · 기준 줄 `최근 2시즌 활동 기준 · 투수 기록`) · 타자/투수 탭 전환 시 즉시 동기화(타자 모드 기존 `북원 6명 임박 — 나인환·강석우·장윤수 외 3명` 유지) + **투수 모드 배지·티어 설명의 타자 문구 제거** — `규정충족` 배지 title `리그 규정(정식경기 × 2) 타석 충족` → 투수는 `협회 규정이닝(팀 정식경기 × 2) 및 정식경기 1/2 이상 등판 충족` · `TierBadge` 에 `type` prop 추가(`domain.ts` `descBatter`/`descPitcher` — S+ `거포`/`에이스`, A+ `중심 타선`/`선발 에이스`, UNRANKED 300타석/60이닝) → 랭킹(모바일·PC·카드 도감)·TOP 4 카드·프로필·1:1 비교에 현재 포지션 전달 · `TierGuideModal` 에 `position` prop — 투수 화면이면 `투수 · 순수 투구 실력` 카드가 먼저 + 부제 `지금 보는 화면: 투수` + **푸터 `·` 구분자 줄 끝 매달림 제거** — `src/wonju.tsx`: 각 항목을 `inline-block whitespace-nowrap` 덩어리로 묶고 `·` 를 뒤 항목 안에 넣음(모바일 `원주시야구소프트볼협회 비공식 기록실 · 출처: 게임원 공개 기록` / `· 기록 정정·의견 보내기`, 각주는 `max-w-3xl` 로 1440 1줄) → 360·390·768·1024·1440 줄 끝 `·` 0건 — 데이터 수치·계산식 변경 0건 |
| `8d802ae` | 2026-12-27 | **fix(polish)** `[데이터 기준]` **커스텀 404 페이지**(`public/404.html` → `dist/404.html` · 다크 네이비 #0B1120 + 로얄 골드 `404` + `홈으로 돌아가기` → `https://wonju-gg.github.io/` · 390/1440 가로 오버플로 0) + **URL 파라미터 정규화**(`urlParams.ts` · `useWonjuPage.ts`: `?sort=INVALID` → 포지션별 허용 정렬 키 검증 후 기본 정렬(타자 OPS↓·투수 ERA↑), `?season=9999`·`cseason`·`pperiod`·`year` → 실제 시즌 목록 밖이면 기본값, 모르는 키 `?period=9999` 제거 → `replaceState` 로 주소 정리 · `?dir=` 없는 `?sort=` 는 낮을수록 좋은 지표 자동 asc) + **동적 `document.title`**(홈 `WONJU.GG · 원주시 사회인야구 기록실` · 프로필 `{선수명} ({소속팀}) · WONJU.GG` · 역대 기록실·골든글러브·1:1 비교·팀 전력·경기일정) + **랭킹 표 정렬 기준 표시**(표 위 `정렬: {열 이름} · 높은 순↓/낮은 순↑` 1줄 `data-testid="sort-indicator"` + 활성 열 헤더 골드 밑줄·`aria-sort`) + **저장 카드 기록 범위 1줄**(프로필 PNG `원주 리그 통산 (정규리그 기준)` / `{연도} 시즌 (정규리그 기준)` · Wrapped PNG `2026 시즌 (정규리그 기준)` · 미리보기 모달 `기록 범위` 1줄) + **투수 화면 타자용 안내 제거**(기본 보기 안내문 `2루타·3루타·득점·볼넷·도루` → 투수는 `볼넷·피안타·FIP·ERA−`) + **역대 1위 표 연도 셀 `whitespace-nowrap`**(모바일 42px 열 · PC) + **푸터 `기록기록` 오타 수정** — `출처: 게임원 공개 기록` 과 `기록 정정·의견 보내기` 사이 `·` 구분자 추가 + 기준일 `whitespace-nowrap` · 팀전력 `노블레스` 24 vs 29명은 버그 아님(고유 선수 ID 24명 vs 역할별 로스터 22+7=29, 투타 겸업 5명 중복) — 데이터 수치·계산식 변경 0건 |
| `95d34aa` | 2026-12-26 | **fix(ui)** `[데이터 기준]` **1:1 비교 판정 %를 분포 차트 위 첫 화면으로** — `BayesianComparePanel.tsx`: 패널 최상단에 판정 요약 박스(`data-testid="compare-verdict"`: `누구 우세 XX%` · `사실상 동급 %` · ROPE 막대 · `근거: … · 지표 기준` 1줄, `data-testid="compare-verdict-basis"`) 배치, 지표 토글·L4·BF·결투 카드는 그 아래로 이동(차트 `data-testid="compare-dist-chart"` 는 판정 뒤) · `CompareView.tsx`: bothReady 시 A/B 선택칸 라벨 인라인 슬림 + 모바일(390)에서 각주 `OfficialBasisNote` 를 패널 아래로 이동 → 실측 판정 박스 bottom **390×844 728(하단 내비 778 위) · 360×800 728(734 위) · 1440×900 817**, 차트 top 390=825 · 1440=895 (이전 390 판정 top 866 → 728) + **PC 홈 `상세` 표 가로 스크롤 안내문 제거** — `LeaderboardView.tsx` 에 `tableOverflow` 상태 추가(`ResizeObserver` 로 `scrollWidth > clientWidth` 실측) → 1440 상세(0px)에서는 `전체 세부 한글 기록을 표시 중입니다.` 만, 실제 넘치는 1024 상세(329px)에서만 `좌우로 스크롤해 확인하세요` 표시 + **프로필 히어로 우측 3칸 중복 교체** — `ProfileHeroCard.tsx`: 타자 `티어 점수 / OPS / 홈런` → **`티어 점수 / 장타율(SLG) / 안타`**(OPS 1.615·홈런 3 이 아래 타일과 중복), 투수 `티어 점수 / ERA / 탈삼진` → **`티어 점수 / FIP (7이닝) / 9이닝 삼진(K/9)`**, 카드 안 `justify-between` · `lg:flex-1 lg:max-w-[min(660px,calc(100%_-_528px))]`(1440 카드 204px·우측 블록 635px)로 가운데 빈 공간 축소 — 데이터 수치·계산식 변경 0건 |
| `920ff12` | 2026-12-26 | **fix(desktop)** `[데이터 기준]` **홈 시즌 필터 ↔ 상단 `TOP 4` 제목·데이터 동기화**(`dashboardTop4` 가 선택 시즌 2008~2026 사용 · 예: `2025 북원 타자 TOP 4` · 통산(ALL) 선택 시에만 최신 2026 유지 + `통산 보기 선택 중 · TOP 4는 2026 시즌 기준` 1줄) + **PC 헤더 검색창 중앙 균형**(`max-w-[680px]` · xl+ 뷰포트 정중앙 `left-1/2 -translate-x-1/2`, 인기 칩 xl+ 가운데 정렬) + **PC 프로필 히어로 우측 핵심 요약 미니 3칸**(lg+ · 타자 티어 점수/OPS/홈런 · 투수 티어 점수/ERA(7이닝)/탈삼진 · 기존 값 그대로 · 모바일 숨김) + **기록실/골든글러브 PC 히어로 슬림**(기록실 `compactOnDesktop` 233→157px · 골든글러브 197→165px) + **1440 랭킹 표 가로 스크롤 0px**(`StatTh dense` · 셀 px-1 · 도움말 축소 · 비활성 정렬 화살표 숨김 · 투수 상세 라벨 `평균자책`/`삼진/7`·`삼진/9`·`볼넷/9` — 타자 상세 24열·투수 상세 25열·세이버 모두 0px) — 데이터 수치·계산식 변경 0건 |
| `b764482` | 2026-12-26 | **fix(ui)** `[데이터 기준]` **홈 `영서` 필터 ↔ 상단 `TOP 4` 동기화**(카드 리그 탭 = 하단 필터 단일 상태 `leagueFilter` 양방향 · 제목 `2026 영서 타자 TOP 4` · 모바일 TOP4 행 리그 note 숨김) + **프로필 액션 툴바 슬림**(핵심 1줄 `1:1 비교` · `내 카드 저장` · `더보기 ▾`, 랭킹 목록·도감 검색·타자/투수 전환·2026 결산·링크 복사·선수 검색은 더보기 패널) + **기록실 모바일 첫 화면 압축**(히어로 `compactOnMobile` · 컨트롤 4줄→3줄 186px · 순위 행 이름+소속 한 줄 → 390×844 1~3위 온전 노출) + **PC 컨트롤 폭 제한**(헤더 검색창 520px · 골든글러브 연도 드롭다운 260px) + **월간 MVP 접힌 헤더 `월간 MVP (2027년 3월 개막 예정)`** — 데이터 수치·계산식 변경 0건 |
| `af0603e` | 2026-12-26 | **feat(profile+ux)** `[데이터 기준]` 프로필 `최근 5경기 폼` 카드(최신 시즌 정규리그 최대 5경기 · 하단 `정규리그 기준 · 기준일 YYYY. MM. DD.` · `scripts/build_recent_form.py` → `games/recent_form/{연도}.json`) + **라이벌 자동 추천**(같은 리그·포지션·최신 시즌 기본 정렬 바로 위/1위면 2위 → `?view=compare&a&b` 원탭 이동) + **프로필 헤더 재배치**(이름·팀·티어 최상단, 투타/기간 컨트롤 아래로) + **데스크톱 본문 1500px** + **URL 상태 유지(F5)**(`useWonjuPage.ts` + `urlParams.ts`) + **UX 3종**(인기 검색어 칩 홈 전용 · 기록실 순위 보드 첫 화면 노출 · 비교 A·B 선택 시 중복 헤더 제거·VS 판정 상단) + **티어 스냅샷 구조**(`scripts/build_tier_snapshot.py` → `tier_snapshot_prev.json`, 변동 0이면 배지 없음) + **클라이언트 에러 수집**(`client_error` · 세션 3건 · 160자 컷 · Supabase 미설정 시 무시) + 월간 MVP `기준일` 1줄 |
| `af0603e` | 2026-12-26 | **docs(terms)** `[데이터 기준]` 문구 기준 정리(수치·계산식 변경 0건) — `원주 공식 통산` → **`원주 리그 통산`** 전수 교체 · `도감 카드 캡처` → **`내 카드 저장`** · `개선 제보` → **`기록 정정·의견 보내기`**(FAB 짧은 라벨 `의견 보내기`, 모달 제목 `기록 정정 · 의견 보내기`) · `docs/ui-map.md` 최신화(기록실 순서·프로필·비교·데이터 산출물) |
| `c34cd47` | 2026-12-26 | feat(mvp): add 2027+ Monthly MVP auto-builder and collapsed UI scaffold — `scripts/build_monthly_mvp.py`(평균 팀 경기 기반 유동 최소 타석·이닝, 2027+ 전용·`months: []` 대기) + `MonthlyMvpCard`(시즌 타이틀 아래 접이식 스트립) + `monthly_mvp.json` |
| `b12a33f` | 2026-12-26 | fix(accuracy): fix K/7 vs K/9 calculation, milestone remaining text, HoF scope wording, mobile TOP4 tab sync |
| `62a3ae9` | 2026-12-26 | fix(trust): resolve 5 reliability bugs (hof nested click, same-player compare, missing player, search Esc, career scope label) |
| `7c90ed1` | 2026-12-26 | feat(ui): fix P1 layout defects and encapsulate records/team/home into summary strips |
| `5fa4b8d` | 2026-12-26 | feat(records): add Taejang 1-4 stadium park factor comparison board |
| `df96585` | 2026-12-26 | chore(schedule): remove demo preview data ahead of 2027 season |
| `1065c2f` | 2026-12-26 | feat(schedule): integrate Open-Meteo Taejang weather and compact table layout |
| `3467aa1` | 2026-12-26 | refactor(schedule): simplify schedule view (remove gameone link, 2부/3부, .ics, map) |
| `fc7a84a` | 2026-12-26 | feat(schedule): add 2027 schedule view (A-plan, Taejang 1-4) with demo preview mode |
| `9f07b61` | 2026-12-26 | feat(analytics): add private admin-only view/search analytics via Supabase |
| `e688c6a` | 2026-12-26 | feat(feedback): add secure Supabase Auth admin-only comment view |
| `158b842` | 2026-12-26 | feat(footer): restore feedback notice now that Supabase inbox is live |
| `3ec9e1e` | 2026-12-26 | Update deploy.yml |
| `a44bb04` | 2026-12-26 | Update deploy.yml |
| `ecc5add` | 2026-12-25 | feat(gym): 💣💨 시즌 타이틀 장외홈런왕·그라운드홈런왕 분리 — 홈런왕 1개 → 2개(총 16개) · hr_breakdown 집계 |
| `cd059be` | 2026-12-25 | feat(gym): 🏷️ 탈환·방어전 게임 문구 제거 — '시즌 타이틀'·1위·2위·초접전·전년 1위로 정통 야구 표현 통일 |
| `86df378` | 2026-12-25 | feat(gym): 🏷️ '체육관 관장' → '타이틀' 문구 전면 교체 + 조사(으로/로) 교정 · 스코리가미 제거 |
| `9d0db66` | 2026-12-25 | feat(gym): 👑⚡ 체육관 관장님 왕좌 배지·방어전 — 홈 슬림 카드·14개 왕좌 모달·프로필 골드 배지·랭킹 표 👑 |
| `42b50e9` | 2026-12-25 | feat(records): 🗺️ 원주 스코리가미 — 2008~2026 정규리그 6,657경기 스코어 지도(지연 로드) |
| `98802a2` | 2026-12-25 | feat(gg): A 묶음(A1~A7) 알짜 마감 — 문구·터치 타깃·칩 분리·시즌 상수·중복 유틸·대비 보정 |
| `bc03aff` | 2026-12-24 | feat(gg): 골든글러브 방법론 4줄 초간단 정리 — '수상 기준 간단 보기' |
| `4f8b75b` | 2026-12-24 | feat(ui): 티어 점수·규정 팝업 초간단 리뉴얼 + 푸터 중복 1줄 정리 |
| `8179a90` | 2026-12-24 | feat(ui): 사설·메모 4곳 문구 다이어트 + 모바일 랭킹 핵심 지표 칩 전환 + 푸터 1줄 축약 |
| `809b784` | 2026-12-24 | feat(ranking): 모바일 랭킹 필터바 풀폭 6줄 칼정렬 압축 + 장외홈런 무테 골드 텍스트 |
| `abfa761` | 2026-12-24 | feat(team): 팀 전력 히어로 모바일 배지 숨김으로 39% 슬림화(135→83px) — 첫 화면에 팀 마운드 노출 |
| `532f94e` | 2026-12-24 | feat(layout): 5탭 배치 개편(TOP4 최상단·골든글러브 3층·비교 2026 기본·팀 히어로 슬림·기록실 타이트) + 2027 즉시 노출 + 홈 히어로 제거 |
| `c92afeb` | 2026-12-24 | feat(polish): 푸터 TODAY/ALL 가운데 정렬·중복 오타 수정 + 페이지네이션 좌우 균형 + 인기 칩 모바일 왼쪽 밀착 |
| `811b29d` | 2026-12-24 | feat(design): 상단 로고 겹침 수정 + 샴페인 화이트 필 10% + 슬림 히어로·1위 골드 림·Savant 골드 스케일·플로팅 글래스 내비 |
| `b473ec9` | 2026-12-24 | feat(design): 럭셔리 리뉴얼 — Pretendard Variable + 옵시디언 네이비·로얄 골드 10% 절제 + 황금비율 타이포 |
| `81aeb6c` | 2026-12-24 | feat(polish): 전 탭 간격·정렬 마감 + 초보자 용어 HelpTip·용어가이드 확충 |
| `90ba4fa` | 2026-12-24 | feat(team): 팀 전력·팀 타이틀·7이닝 타순 모바일 칼각 정렬 + 타순 번호 탭 이동·선택 안내 바 |
| `38e9186` | 2026-12-24 | feat(records): 선배님 친화 UX — 포스트시즌 최신순·페이지네이션, 북원/영서 리그 탭 분리, 10명 페이지네이션, 모바일 핵심 수치 한 화면 |
| `8126e4e` | 2026-12-24 | feat(records): 기록실 타자 순위 기본 10위 컷 + '더보기 (+N명)'/'접기' 버튼 UI 개선 |
| `be094e4` | 2026-12-24 | feat(records): 포스트시즌 탭 '전체' 삭제 → 북원(2부)·영서(3부) 2개만, 기본 북원 선택 |
| `7b3835a` | 2026-12-24 | feat(records): 실책 곡선 X축 명확화·타이틀 안내·팀명 2단 구조 + 포스트시즌 리그 탭 분리·가을야구 리그 배지 |
| `9b6831f` | 2026-12-24 | fix(records): 실책별 승률 곡선 Y축 라벨(74%)·첫 점 라벨(65.9%) 겹침 수정 + 하단 안내 문구 삭제 |
| `669afb3` | 2026-12-24 | feat: 모바일 퍼스트 P0+P1 + 보안 강화 + 로얄 골드 OG 교체, 2027 우승 확률 시뮬레이터 제거 |
| `569f1d2` | 2026-12-24 | feat: 2027 우승 확률·예상 순위 시뮬레이터 + 원주 야구 명예의 전당(2008~2026) 구현 |
| `91bc674` | 2026-12-24 | feat(feedback): Giscus 제거 → Supabase 익명 비공개 제보 모달(INSERT-only RLS) |
| `23eec50` | 2026-12-24 | feat: 개선 제보 Giscus 실시간 댓글 활성화 (General 카테고리 기본값) |
| `9618962` | 2026-12-24 | feat(tier): 타자 EB-wOBA + 투수 정석 공식(FIP7 45%·ERA7 30%·WHIP 15%·이닝 10%) 전환 |
| `212147d` | 2026-12-24 | feat: 프로필 히어로 카드 다이어트(접이식 소속·타이틀·업적) + 키 없는 Giscus 댓글 연동 |
| `67afd08` | 2026-12-24 | perf+feat: 프로필 2026 Savant 조건부 표시·2011~2026 통산 구분 헤더 + 홈 버벅거림 최적화 |
| `be5ba71` | 2026-12-24 | fix(mobile): 스플릿 카드 360px 우측 잘림 제거·이모지 중복 정리·제목 말줄임 해제·개선 제보 버튼 컴팩트화 |
| `483cbe7` | 2026-12-24 | refactor: player_splits 앞2자 샤딩(splits/*.json) · 거대 컴포넌트 3종 분리(lineup/profile/records) · tsconfig strict:true |
| `dc2d51f` | 2026-12-24 | fix: 2010 혼입 4곳 전수 제거 + 데이터 캡슐화(core/pipeline/manifest/dataClient) |
| `50fd7e8` | 2026-12-24 | feat: 상대 투수 확정(완투+BF·DP 체크섬 100%) 투타 상성·6PA+ H2H · 태장1~4/아침오후/이닝3구간 스플릿 · 투수 인생등판·스타일 칩 · 1:1 비교 VS 헤더·줄다리기 막대 |
| `d93bdad` | 2026-12-24 | 🏆 그랜드 피날레: 몰수경기 필터·팀키·2010 제외·club_id 계보·포스트시즌 통합 + 수리통계 감사(wOBA/EB·경로분석·Elo·백테스트) + UI/타이포 마감 + 개선 제보 |
| `74bbaa2` | 2026-12-23 | chore: 상단·모바일 메뉴에서 선수 도감 탭 제거 (5탭 슬림화) · 모든 선수명 프로필 이동 연결 |
| `d7121c0` | 2026-12-23 | chore: 골든글러브 헤더 배지·전체 필터·7이닝/9이닝 토글 정리 |
| `dc93347` | 2026-12-23 | feat: 팀 전력 필터 슬림화·연도별 리그 정확 분리 및 감독님 오더지 조작·공유 UX 개선 |
| `d1bb5f2` | 2026-12-23 | perf: 대용량 정적 JSON(타구 분포·시즌 데이터) 샤드/연도별 분할 로딩 |
| `41c2c6b` | 2026-12-23 | fix: 도감 튕김·자동화 3종·TOP4 팝업·인기검색어 A안·GG 2·3위·수상배지 통합 반영 |
| `4ba3bd7` | 2026-12-23 | fix: 골든글러브 진입·전환 시 선택 포지션 초기화 (기본 미선택) |
| `6a56e11` | 2026-12-23 | feat: 시즌별·포지션별 수리통계 골든글러브 탭 추가 |
| `1f5be83` | 2026-12-23 | feat: 2008~2026 박스스코어 기반 칭호·업적 배지 26종 및 반응형 모달 추가 |
| `b9434b5` | 2026-12-23 | fix: 초기 URL 프로필 진입 시 ml_insights 지연 로드 및 기준 라벨 보정 |
| `fec6613` | 2026-12-23 | fix: 도감 기본 시즌·라벨 명확화, Wrapped/모바일 QA 5건 수정 및 ml_insights lazy 로드 |
| `9c8a095` | 2026-12-23 | feat: 그라운드 오더지 최근성 P(start), 포지션별 EB·유의성 게이트 및 EDRS 기대실점 엔진 적용 |
| `cace0f8` | 2026-12-23 | feat: Savant 백분위 카드 및 2026 WONJU.GG Wrapped 연말 결산 모달(PNG 저장 포함) 추가 |
| `08c2fa2` | 2026-12-23 | feat: 박스스코어 주전 라인업 초기 배치 및 실책 최소화 자동 배정 엔진 추가 |
