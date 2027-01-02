import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// ============================================================================
// 홈(랭킹) 필터 카드 3줄 슬림 다이어트 (2026-12-31)
//  ① `세부 필터` 버튼 + 접이식 패널 제거 (규정 충족 필터 기본값·URL 파라미터는 유지)
//  ② `카드 도감` + [표 보기 | 카드 도감] 토글 제거 — 홈 랭킹은 항상 표 보기
//  ③ 필터 카드 3줄: ① 타자/투수 · 북원/영서 ② 리그 통산 | < 2026 ▾ > ③ 이름·팀 찾기 풀폭 (lg 이상 한 줄)
// ============================================================================

const read = (p: string) => readFileSync(p, 'utf8');
const leaderboard = read('src/features/wonju/components/LeaderboardView.tsx');
const hook = read('src/features/wonju/useWonjuPage.ts');
const app = read('src/wonju.tsx');
const urlParams = read('src/features/wonju/urlParams.ts');

describe('홈 랭킹 필터 카드 — 세부 필터 제거', () => {
  it('`세부 필터` 버튼·접이식 패널·슬라이더 아이콘이 남아있지 않다', () => {
    expect(leaderboard).not.toContain('세부 필터');
    expect(leaderboard).not.toContain('SlidersHorizontal');
    expect(leaderboard).not.toContain('mobileFiltersOpen');
    expect(leaderboard).not.toContain('useNarrowSearchPlaceholder');
    expect(leaderboard).not.toContain('activeSecondaryFilterCount');
  });

  it('규정 충족 기본값(true)과 티어 필터·URL 파라미터 호환은 그대로 유지한다', () => {
    // 규정 충족 기본 필터 — URL ?qual=0 이 아니면 항상 true
    expect(hook).toContain('initialUrl.current.qual ?? true');
    expect(hook).toContain("const [tierFilter, setTierFilter] = useState<'ALL' | TierGrade>");
    // 티어 필터는 티어 분포 카드 버튼으로 계속 동작한다
    expect(leaderboard).toContain('setTierFilter((prev: any) => (prev === t ? \'ALL\' : t))');
    // URL 키 목록에 mode 가 남아 있어 예전 ?mode=cards 링크는 주소 정리와 함께 표 보기로 폴백된다
    expect(urlParams).toContain("'mode'");
  });

  it('표 보기 범위(기본/상세/세이버) 토글은 필터 카드가 아니라 표 머리글로 옮겨 보존한다', () => {
    expect(leaderboard).toContain('aria-label="표 보기 범위"');
    expect(leaderboard).toContain("['saber', '세이버']");
  });
});

describe('홈 랭킹 필터 카드 — 카드 도감 제거(항상 표 보기)', () => {
  it('카드 도감 텍스트·뷰 전환 토글·도감 카드 그리드가 남아있지 않다', () => {
    expect(leaderboard).not.toContain('카드 도감');
    expect(leaderboard).not.toContain('>표 보기');
    expect(leaderboard).not.toContain('LayoutGrid');
    expect(leaderboard).not.toContain('Table2');
    expect(leaderboard).not.toContain('viewMode');
    expect(leaderboard).not.toContain('setViewMode');
    expect(leaderboard).not.toContain('dex-card-');
  });

  it('viewMode 상태와 ?mode=cards URL 기록을 제거하고 페이지당 10명으로 고정한다', () => {
    expect(hook).not.toContain('viewMode');
    expect(hook).not.toContain('ViewModeId');
    // 2027-01-02: ?mode= 는 1:1 비교 투타 맞대결 딥링크(mode=cross) 전용 — 홈 카드 도감(?mode=cards) 기록은 없다
    expect(hook).not.toContain('cards');
    expect(hook).not.toContain("params.set('mode', 'cards'");
    expect(hook).toContain('const pageSize = 10;');
    expect(app).not.toContain('viewMode');
  });
});

describe('홈 랭킹 필터 카드 — 3줄 슬림 구성', () => {
  it('카드 컨테이너: p-3 · gap-2 · 모바일 세로 3줄 / lg 이상 한 줄', () => {
    expect(leaderboard).toContain('className="bg-card rounded-2xl p-3 flex flex-col gap-2 lg:flex-row lg:items-center"');
    expect(leaderboard).toContain('aria-label="랭킹 필터"');
  });

  it('1줄: 타자/투수·북원/영서 컴팩트 세그먼트 — 360px에서는 북원·영서만, sm+에서 (2부)/(3부) 부수 라벨', () => {
    expect(leaderboard).toContain('aria-label="타자·투수 선택"');
    expect(leaderboard).toContain('aria-label="리그 선택"');
    expect(leaderboard).toContain('<span className="hidden sm:inline"> ({div})</span>');
    // 두 세그먼트가 flex-1 로 360px 1줄에 나란히 들어간다
    expect(leaderboard).toContain('grid flex-1 min-w-0 grid-cols-2 bg-card-2/70 border border-line/70 p-1 rounded-xl lg:flex lg:flex-none');
  });

  it('2줄: 시즌 스텝퍼는 h-9 로 슬림화, 리그 통산·이전/다음 시즌·연도 선택 유지', () => {
    expect(leaderboard).toContain('h-9 px-3 rounded-lg text-sm font-semibold transition-all whitespace-nowrap');
    expect(leaderboard).toContain('aria-label="이전 시즌"');
    expect(leaderboard).toContain('aria-label="다음 시즌"');
    expect(leaderboard).toContain('ariaLabel="연도별 시즌 선택"');
  });

  it('3줄: 검색은 토글 없이 풀폭(w-full) — 모바일은 w-full, lg 이상은 남는 폭 전체(lg:flex-1)', () => {
    expect(leaderboard).toContain('placeholder="이름·팀 찾기..."');
    expect(leaderboard).toContain('className="relative w-full min-w-0 lg:flex-1"');
    expect(leaderboard).toContain('className="w-full h-10 bg-card-2/70 border border-line focus:border-gold/60 focus:ring-2 focus:ring-gold/10 rounded-xl pl-8 pr-8 text-sm text-white placeholder:text-ink-3 outline-none transition-colors"');
  });
});
