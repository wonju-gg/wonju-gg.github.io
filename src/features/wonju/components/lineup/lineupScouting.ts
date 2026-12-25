import { computeBatterStats, computePitcherStats, type BatterBaselines } from '../../domain';
import type { GameMlInsightsData, SprayBucket } from '../../math/mathData';
import { FALLBACK_LATEST_SEASON } from '../../season';

/** 상대 팀 스카우팅: 경계 타자 2명(타구 시프트 팁) · 주력 투수 · 상대 수비 프로필 · 공략 포인트 3줄 */
export function buildOpponentScouting({
  oppBoardRow,
  batters,
  pitchers,
  activeYear,
  batterBaselines,
  eraBasis,
  gameMl,
  sprayAll
}: {
  oppBoardRow: any;
  batters: any[];
  pitchers: any[];
  activeYear: string;
  batterBaselines?: BatterBaselines;
  eraBasis: number;
  gameMl: GameMlInsightsData | null;
  sprayAll: Record<string, Record<string, SprayBucket>> | null;
}) {
    if (!oppBoardRow) return null;
    const isCareer = activeYear === 'ALL';
    const oppBatters = (batters || [])
      .map((p: any) => {
        const recs = (p.seasons || []).filter(
          (s: any) => s.team === oppBoardRow.team && (isCareer || String(s.year) === activeYear)
        );
        if (recs.length === 0) return null;
        const st = computeBatterStats(recs, batterBaselines);
        if (!st || st.pa <= 0) return null;
        return { player: p, stats: st };
      })
      .filter(Boolean) as { player: any; stats: any }[];

    oppBatters.sort(
      (a, b) =>
        (b.stats.pa >= 8 ? 1 : 0) - (a.stats.pa >= 8 ? 1 : 0) ||
        b.stats.ops - a.stats.ops ||
        b.stats.pa - a.stats.pa
    );
    const topBat = oppBatters.slice(0, 2);

    const oppPitchers = (pitchers || [])
      .map((p: any) => {
        const recs = (p.seasons || []).filter(
          (s: any) => s.team === oppBoardRow.team && (isCareer || String(s.year) === activeYear)
        );
        if (recs.length === 0) return null;
        const st = computePitcherStats(recs, eraBasis);
        if (!st || st.outs <= 0) return null;
        return { player: p, stats: st };
      })
      .filter(Boolean) as { player: any; stats: any }[];

    oppPitchers.sort(
      (a, b) =>
        b.stats.outs - a.stats.outs ||
        (a.stats.eraSafe ?? 99) - (b.stats.eraSafe ?? 99)
    );
    const acePitcher = oppPitchers[0] || null;
    const aceLoad = acePitcher ? gameMl?.pitcherLoad?.[acePitcher.player.id] : null;

    const getSprayTip = (pid: string): string | null => {
      const bucket = sprayAll?.[pid]?.career || sprayAll?.[pid]?.[activeYear];
      if (!bucket?.dir) return null;
      const lf = bucket.dir.LF || 0;
      const cf = bucket.dir.CF || 0;
      const rf = bucket.dir.RF || 0;
      const totalDir = lf + cf + rf;
      if (totalDir < 5) return null;
      const lfPct = Math.round((lf / totalDir) * 100);
      const rfPct = Math.round((rf / totalDir) * 100);
      if (lfPct >= 52) return `좌익수 방향 ${lfPct}% 집중 · 좌측 시프트 권장`;
      if (rfPct >= 52) return `우익수 방향 ${rfPct}% 집중 · 우측 갭 대비`;
      return `고른 스프레이 (좌 ${lfPct}% · 우 ${rfPct}%)`;
    };

    const defenseBySeason = gameMl?.errorAnalytics?.teamDefenseBySeason || {};
    const defenseYearsDesc = Object.keys(defenseBySeason).sort((a, b) => Number(b) - Number(a));
    const oppSeasonLookup =
      activeYear && activeYear !== 'ALL' ? String(activeYear) : defenseYearsDesc[0] || FALLBACK_LATEST_SEASON;
    const oppDef =
      [oppSeasonLookup, ...defenseYearsDesc]
        .map((y) => defenseBySeason[y]?.[oppBoardRow.team])
        .find(Boolean) || null;

    const tips: string[] = [];
    if (acePitcher) {
      const bbRate = acePitcher.stats.outs > 0 ? (acePitcher.stats.bb * 21) / acePitcher.stats.outs : 0;
      if (bbRate >= 4.2) {
        tips.push(`상대 에이스 ${acePitcher.player.name} 선수의 ${eraBasis}이닝당 볼넷이 ${bbRate.toFixed(1)}개로 높은 편 — 초구부터 성급한 스윙보다 존 확인 유리`);
      } else {
        tips.push(`상대 에이스 ${acePitcher.player.name} (ERA ${acePitcher.stats.eraSafe?.toFixed(2) ?? '—'})의 제구가 안정적 — 1·2구 적극 공략 및 번트/기동력 흔들기 검토`);
      }
      if (aceLoad && aceLoad.avgNp != null && aceLoad.avgNp >= 75) {
        tips.push(`평균 투구 수 ${aceLoad.avgNp.toFixed(0)}구로 투구 부담이 큰 유형 — 커트와 공 고르기로 조기 강판 유도`);
      }
      const tto1 = gameMl?.ttopCurve?.[0];
      const tto3 = gameMl?.ttopCurve?.[2];
      if (tto1 && tto3) {
        tips.push(
          `원주 완투 기준 타순 3바퀴째(19타자~) 평균 피OPS(투수가 허용한 OPS) ${tto3.ops.toFixed(3)} · 삼진율 ${tto3.kPct.toFixed(1)}%(1바퀴 ${tto1.kPct.toFixed(1)}%) — 중반 이후 재공략 노림수 유효`
        );
      }
    }
    if (oppDef && oppDef.weakPos.length > 0 && oppDef.ePerG >= 0.9) {
      tips.push(
        `상대 수비 실책(경기당 ${oppDef.ePerG.toFixed(2)}개)이 ${oppDef.weakPos.join('·')} 방면에 집중` +
          (oppDef.throwPct != null && oppDef.throwPct >= 45 ? ` (송구 실책 ${oppDef.throwPct.toFixed(0)}%)` : '') +
          ' — 해당 방향 강습 땅볼·번트 및 적극 주루 압박 유리'
      );
    }
    if ((oppBoardRow.teamEra ?? 0) >= 6.0) {
      tips.push(`상대 팀 ERA ${oppBoardRow.teamEra.toFixed(2)} — 장타 위주 빅이닝 공략 가능`);
    } else if (oppBoardRow.teamOps >= 0.9) {
      tips.push(`상대 팀 OPS(출루+장타) ${oppBoardRow.teamOps.toFixed(3)} 강타선 — 주자 모으기 전 핵심 타자 1·2번과의 정면 승부 볼배합 집중`);
    }
    if (tips.length === 0) {
      tips.push('타선·마운드 지표가 균형 잡힌 상대입니다. 상위 타선 출루 후 클린업 연결에 초점을 맞추세요.');
    }

    return {
      topBat: topBat.map((item) => ({ ...item, sprayTip: getSprayTip(item.player.id) })),
      acePitcher,
      aceLoad,
      oppDef,
      tips: tips.slice(0, 3),
    };
}
