// Client-side recent search history, daily featured players, and data-driven related search chips

export interface SearchChipItem {
  id: string;
  name: string;
  type: 'BATTER' | 'PITCHER';
  team: string;
  tag?: string;
}

export const PLAYER_SEARCH_LIMIT = 10;

/**
 * 헤더 글로벌 선수 검색 — 선수명·ID 는 전체 기간, 팀명은 '최신 시즌' 소속팀만 매칭한다.
 *  · 과거 소속팀 히스토리(_teams·옛 시즌 team)로 타 팀 선수가 섞이던 문제 수정
 *    (예: WOLVES 검색 시 예전에 WOLVES 였지만 지금은 다른 팀인 선수 제외).
 *  · 같은 최신 시즌에 두 팀(북원+영서)으로 이중 등록된 선수는 두 팀 어느 쪽으로도 검색된다.
 *  · 정렬 우선순위: 이름 완전일치 → 이름 앞부분 → 이름 포함 → ID 포함 → 최신 소속팀 포함(원래 순서 유지).
 */
export function searchPlayers(allPlayers: any[], query: string, limit: number = PLAYER_SEARCH_LIMIT): any[] {
  const q = String(query ?? '').trim().toLowerCase();
  if (!q || !Array.isArray(allPlayers)) return [];
  const max = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : PLAYER_SEARCH_LIMIT;

  const matched: Array<{ player: any; rank: number; order: number }> = [];
  allPlayers.forEach((p, order) => {
    if (!p) return;
    const name = String(p.name ?? '').toLowerCase();
    const id = String(p.id ?? '').toLowerCase();
    const nameHit = name.includes(q);
    const idHit = id.includes(q);

    let teamHit = false;
    if (!nameHit && !idHit) {
      const seasons: any[] = Array.isArray(p.seasons) ? p.seasons : [];
      let latestYear = -Infinity;
      for (const s of seasons) {
        const y = Number(s?.year);
        if (Number.isFinite(y) && y > latestYear) latestYear = y;
      }
      teamHit = seasons.some(
        (s) =>
          Number(s?.year) === latestYear &&
          String(s?.team ?? '').toLowerCase().includes(q)
      );
    }
    if (!nameHit && !idHit && !teamHit) return;

    const rank = name === q ? 0 : name.startsWith(q) ? 1 : nameHit ? 2 : idHit ? 3 : 4;
    matched.push({ player: p, rank, order });
  });

  matched.sort((a, b) => a.rank - b.rank || a.order - b.order);
  return matched.slice(0, max).map((m) => m.player);
}

const RECENT_KEY = 'wonju_gg_recent_searches_v1';
const MY_TEAM_KEY = 'wonju_gg_my_team_v1';
const RECENT_TEAMS_KEY = 'wonju_gg_recent_teams_v1';
const MAX_RECENT = 6;
const MAX_RECENT_TEAMS = 4;

export function loadPinnedTeam(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const val = window.localStorage.getItem(MY_TEAM_KEY);
    return val && val.trim() ? val.trim() : null;
  } catch {
    return null;
  }
}

export function savePinnedTeam(team: string | null): string | null {
  const clean = team && team.trim() ? team.trim() : null;
  if (typeof window !== 'undefined') {
    try {
      if (clean) window.localStorage.setItem(MY_TEAM_KEY, clean);
      else window.localStorage.removeItem(MY_TEAM_KEY);
    } catch {
      // Ignore
    }
  }
  return clean;
}

export function loadRecentTeams(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(RECENT_TEAMS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).slice(0, MAX_RECENT_TEAMS);
  } catch {
    return [];
  }
}

export function saveRecentTeam(team: string): string[] {
  const clean = team.trim();
  if (!clean) return loadRecentTeams();
  const prev = loadRecentTeams().filter((t) => t !== clean);
  const next = [clean, ...prev].slice(0, MAX_RECENT_TEAMS);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(RECENT_TEAMS_KEY, JSON.stringify(next));
    } catch {
      // Ignore
    }
  }
  return next;
}

export function loadRecentSearches(): SearchChipItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(RECENT_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((x) => x && typeof x.id === 'string' && typeof x.name === 'string')
      .slice(0, MAX_RECENT);
  } catch {
    return [];
  }
}

export function saveRecentSearch(item: SearchChipItem): SearchChipItem[] {
  const prev = loadRecentSearches().filter((x) => !(x.id === item.id && x.type === item.type));
  const next = [item, ...prev].slice(0, MAX_RECENT);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(RECENT_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota / privacy mode errors
    }
  }
  return next;
}

export function removeRecentSearchItem(id: string, type: 'BATTER' | 'PITCHER'): SearchChipItem[] {
  const next = loadRecentSearches().filter((x) => !(x.id === id && x.type === type));
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(RECENT_KEY, JSON.stringify(next));
    } catch {
      // Ignore
    }
  }
  return next;
}

export function clearAllRecentSearches(): SearchChipItem[] {
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(RECENT_KEY);
    } catch {
      // Ignore
    }
  }
  return [];
}

function dailyHash(str: string, daySeed: number): number {
  let h = daySeed >>> 0;
  for (let i = 0; i < str.length; i += 1) {
    h = (Math.imul(h ^ str.charCodeAt(i), 2654435761)) >>> 0;
  }
  return h;
}

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
let cachedDailySeed: { dayKey: string; seed: number } = { dayKey: '', seed: 0 };

/** KST 기준 오늘 날짜 시드(YYYYMMDD). 하루 동안은 같은 값이라 캐시한다.
 *  (Intl toLocaleDateString with timeZone 은 첫 호출 시 ICU/타임존 초기화로 수십 ms 가 들어
 *   홈 초기 로드 메인스레드를 막았기 때문에 UTC+9 산술로 계산한다. 한국은 DST 가 없다.) */
export function getDailySeedKst(): number {
  try {
    const kst = new Date(Date.now() + KST_OFFSET_MS);
    const y = kst.getUTCFullYear();
    const m = kst.getUTCMonth() + 1;
    const d = kst.getUTCDate();
    const dayKey = `${y}-${m}-${d}`;
    if (cachedDailySeed.dayKey === dayKey) return cachedDailySeed.seed;
    const seed = y * 10000 + m * 100 + d;
    cachedDailySeed = { dayKey, seed };
    return seed;
  } catch {
    return 20261220;
  }
}

/** Build deterministic daily-rotated featured player chips from TOP 5 & active stars */
export function buildFeaturedSearchChips(
  topHighlights: { topBatters: any[]; topPitchers: any[] },
  allPlayers: any[],
): SearchChipItem[] {
  const candidates: SearchChipItem[] = [];
  const seen = new Set<string>();

  const push = (item: SearchChipItem) => {
    const key = `${item.id}-${item.type}`;
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push(item);
  };

  for (const r of topHighlights.topBatters || []) {
    push({
      id: r.player.id,
      name: r.player.name,
      type: 'BATTER',
      team: r.team || r.player.seasons?.[0]?.team || '',
      tag: `OPS ${r.stats.ops.toFixed(3)}`,
    });
  }

  for (const r of topHighlights.topPitchers || []) {
    push({
      id: r.player.id,
      name: r.player.name,
      type: 'PITCHER',
      team: r.team || r.player.seasons?.[0]?.team || '',
      tag: `ERA ${r.stats.era.toFixed(2)}`,
    });
  }

  // Add high-activity recent players for daily variety
  const recentActive = allPlayers
    .filter((p) => {
      const yr = Number(p.seasons?.[0]?.year || 0);
      const paOrOuts = p.type === 'BATTER' ? (p.seasons?.[0]?.pa || 0) : (p.seasons?.[0]?.outs || 0);
      return yr >= 2025 && paOrOuts >= 30;
    })
    .slice(0, 30);

  for (const p of recentActive) {
    push({
      id: p.id,
      name: p.name,
      type: p.type,
      team: p.seasons?.[0]?.team || '',
      tag: p.type === 'BATTER' ? '주목 타자' : '주목 투수',
    });
  }

  const seed = getDailySeedKst();
  // Always keep #1 batter and #1 pitcher at front, rotate remaining pool by today's date
  const pinned = candidates.slice(0, 2);
  const rest = candidates
    .slice(2)
    .sort((a, b) => dailyHash(a.id, seed) - dailyHash(b.id, seed))
    .slice(0, 4);

  return [...pinned, ...rest];
}

/** Build related search chips (style twins + same-team players) for an anchor player */
export function buildRelatedSearchChips(
  anchor: any | null,
  allPlayers: any[],
  mlInsights: any,
): SearchChipItem[] {
  if (!anchor) return [];
  const related: SearchChipItem[] = [];
  const seen = new Set<string>([`${anchor.id}-${anchor.type}`]);

  // 1. Style similarity twins from ml_insights.json
  const simList =
    anchor.type === 'BATTER'
      ? mlInsights?.similar?.batters?.[anchor.id]
      : mlInsights?.similar?.pitchers?.[anchor.id];

  if (Array.isArray(simList)) {
    for (const sim of simList.slice(0, 3)) {
      const key = `${sim.id}-${anchor.type}`;
      if (seen.has(key)) continue;
      seen.add(key);
      related.push({
        id: sim.id,
        name: sim.name,
        type: anchor.type,
        team: sim.team || '',
        tag: `닮은꼴 ${sim.similarity}%`,
      });
    }
  }

  // 2. Same latest team teammates
  const anchorTeam = anchor.seasons?.[0]?.team;
  if (anchorTeam) {
    for (const p of allPlayers) {
      if (related.length >= 6) break;
      const key = `${p.id}-${p.type}`;
      if (seen.has(key)) continue;
      if (p.seasons?.[0]?.team === anchorTeam) {
        seen.add(key);
        related.push({
          id: p.id,
          name: p.name,
          type: p.type,
          team: anchorTeam,
          tag: '같은 팀',
        });
      }
    }
  }

  return related.slice(0, 5);
}
