import { BadgeCheck } from 'lucide-react';
import LEAGUE_RULES from '../../../../../config/league-rules.json';

export type ProfileEligibilityCardProps = {
  selectedPlayer: { type: string; seasons: any[] };
  profileData: any;
  profilePeriod: string;
};

type EligibilityItem = {
  key: string;
  label: string;
  met: boolean;
  badgeText: string;
  detail: string;
  tip?: string;
};

/**
 * 시즌 규정 · 7강(PO) 출전 자격 체크 (2026-12-31 3차)
 * — 여러 타일 대신 한 줄 요약 카드로 축소: 항목을 칩으로 나열하고 충족 여부 배지를 강조한다.
 */
export function ProfileEligibilityCard({ selectedPlayer, profileData, profilePeriod }: ProfileEligibilityCardProps) {
  return (
    <>
      {profilePeriod !== 'ALL' && (() => {
        const yrRecs = (selectedPlayer.seasons || []).filter(
          (s: any) => String(s.year) === String(profilePeriod)
        );
        const gamesVals = yrRecs
          .map((s: any) => s.teamGames)
          .filter((v: any): v is number => typeof v === 'number' && v > 0);
        if (gamesVals.length === 0) return null;
        const isMultiTeam = yrRecs.length > 1;
        const officialGames = Math.max(...gamesVals);
        const poDiv = LEAGUE_RULES.gameRules.playoffMinGameDivisor || 3;
        const poFloor = Math.floor(officialGames / poDiv);
        const poCeil = Math.ceil(officialGames / poDiv);
        const poHasGap = officialGames % poDiv !== 0;
        const curG = Number(profileData.activeStats.g || 0);
        const poRemain = Math.max(0, poCeil - curG);

        const mult = LEAGUE_RULES.gameRules.qualifiedMultiplier || 2;
        const reqPa =
          profileData.activeStats.requiredPa != null
            ? Number(profileData.activeStats.requiredPa)
            : officialGames * mult;
        const curPa = Number(profileData.activeStats.pa || 0);
        const paRemain = Math.max(0, reqPa - curPa);

        const reqOuts = officialGames * mult * 3;
        const curOuts = Number(profileData.activeStats.outs || 0);
        const outsRemain = Math.max(0, reqOuts - curOuts);
        const reqEraG = Math.floor(officialGames * (LEAGUE_RULES.gameRules.eraMinAppearanceRatio || 0.5));
        const eraGRemain = Math.max(0, reqEraG - curG);

        const fmtRemOuts = (o: number) =>
          `${Math.floor(o / 3)}${o % 3 === 1 ? '.1' : o % 3 === 2 ? '.2' : '.0'}`;

        // 요강 개정 연도(현재 2026-02-28)를 과거 시즌 화면에 그대로 붙이면
        // "2012 시즌인데 2026 요강"처럼 보이므로, 현행 개정 연도 시즌에만 개정일을 표기하고
        // 과거 시즌은 '당해 시즌 요강 기준'으로 정리한다.
        const rulesRevision = String(LEAGUE_RULES.gameRules.rulesRevision || '');
        const rulesYear = /^\d{4}/.test(rulesRevision) ? rulesRevision.slice(0, 4) : '';
        const rulesNote =
          rulesYear && String(profilePeriod) === rulesYear
            ? `WBSA 요강(${rulesRevision})`
            : '당해 시즌 요강 기준';

        const items: EligibilityItem[] = [
          {
            key: 'po',
            label: 'PO(7강) 최소 출전 (제9조)',
            met: poRemain === 0,
            badgeText: poRemain === 0 ? '✓ 충족' : `${poRemain}경기 남음`,
            detail: `현재 ${curG}경기 / ${
              poHasGap ? `${poFloor}~${poCeil}경기 (안전 ${poCeil})` : `${poCeil}경기`
            }`,
            tip: '플레이오프(7강) 출전을 위한 최소 정규리그 출전 경기 수 (리그 규정 제9조)'
          }
        ];

        if (selectedPlayer.type === 'BATTER') {
          items.push({
            key: 'pa',
            label: '타자 규정타석 (제10조)',
            met: paRemain === 0,
            badgeText: paRemain === 0 ? '✓ 충족' : `${paRemain}타석 남음`,
            detail: `현재 ${curPa}타석 / ${reqPa}타석`,
            tip: '팀 정식경기 × 2 타석을 채워야 규정타석으로 인정 (리그 규정 제10조)'
          });
        } else {
          items.push(
            {
              key: 'ip',
              label: '투수 규정이닝 (제10조)',
              met: outsRemain === 0,
              badgeText: outsRemain === 0 ? '✓ 충족' : `${fmtRemOuts(outsRemain)}이닝 남음`,
              detail: `현재 ${profileData.activeStats.ipDisplay}이닝 / ${officialGames * mult}.0이닝`,
              tip: '팀 정식경기 × 2 이닝을 채워야 규정이닝으로 인정 (리그 규정 제10조)'
            },
            {
              key: 'eraG',
              label: '평균자책 1위 등판 1/2+ (버림)',
              met: eraGRemain === 0,
              badgeText: eraGRemain === 0 ? '✓ 충족' : `${eraGRemain}경기 더 등판`,
              detail: `현재 ${curG}경기 / ${reqEraG}경기 이상`,
              tip: '평균자책 1위 후보가 되려면 팀 정식경기의 1/2 이상 등판해야 함 (버림)'
            }
          );
        }

        return (
          <section
            data-testid="profile-eligibility-card"
            className="bg-card border border-line/70 rounded-2xl px-3.5 py-3 sm:px-5 sm:py-3.5 space-y-2"
          >
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <h2 className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-extrabold text-white">
                <BadgeCheck className="w-4 h-4 text-cyan-300 shrink-0" />
                {profilePeriod} 시즌 규정 · 7강(PO) 출전 자격 체크
              </h2>
              <span
                data-testid="profile-eligibility-rules"
                className="text-[11px] font-mono text-ink-2 tabular-nums"
              >
                정식경기 {officialGames}경기 기준 · {rulesNote}
              </span>
            </div>

            <div data-testid="eligibility-summary" className="flex flex-wrap items-center gap-1.5 sm:gap-2">
              {items.map((it) => (
                <div
                  key={it.key}
                  data-testid={`eligibility-item-${it.key}`}
                  title={it.tip}
                  className={`inline-flex max-w-full flex-wrap items-center gap-x-1.5 gap-y-0.5 rounded-lg border px-2 py-1.5 ${
                    it.met
                      ? 'bg-emerald-500/[0.08] border-emerald-400/35'
                      : 'bg-amber-500/[0.08] border-amber-400/35'
                  }`}
                >
                  <span className="text-[11px] sm:text-xs font-bold text-slate-100 whitespace-nowrap">
                    {it.label}
                  </span>
                  <span
                    data-testid={`eligibility-badge-${it.key}`}
                    data-met={it.met ? 'true' : 'false'}
                    className={`inline-flex items-center px-1.5 py-0.5 rounded-md text-[11px] font-black whitespace-nowrap ${
                      it.met
                        ? 'bg-emerald-400 text-emerald-950'
                        : 'bg-amber-400 text-amber-950'
                    }`}
                  >
                    {it.badgeText}
                  </span>
                  <span className="text-[10px] sm:text-[11px] font-mono text-ink-2 tabular-nums leading-snug">
                    {it.detail}
                  </span>
                </div>
              ))}
            </div>

            {isMultiTeam && (
              <p className="text-[11px] text-ink-3 leading-relaxed">
                ※ 해당 시즌 복수 팀/리그 기록이 있어 소속 팀별 분리 확인이 필요합니다.
              </p>
            )}
          </section>
        );
      })()}
    </>
  );
}
