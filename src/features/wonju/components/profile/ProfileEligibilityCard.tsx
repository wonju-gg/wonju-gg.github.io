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
 * 시즌 출전 자격 카드 (2026-12-31 4차 정리)
 * — 전 항목을 100% 폭 · 2줄 구조(항목명 + 충족 배지 / 핵심 수치)로 통일하고 문구를 슬림화했다.
 * — 계산 로직(정식경기 1/3 · ×2 규정타석·규정이닝 · 1/2 등판)은 변경하지 않는다.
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
        const poCeil = Math.ceil(officialGames / poDiv);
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

        const items: EligibilityItem[] = [
          {
            key: 'po',
            label: 'PO(7강) 최소 출전',
            met: poRemain === 0,
            badgeText: poRemain === 0 ? '✓ 충족' : `${poRemain}경기 남음`,
            detail: `현재 ${curG}경기 / 기준 ${poCeil}경기`,
            tip: '플레이오프(7강) 출전을 위한 최소 정규리그 출전 경기 수 (정식경기의 1/3 이상)'
          }
        ];

        if (selectedPlayer.type === 'BATTER') {
          items.push({
            key: 'pa',
            label: '타자 규정타석',
            met: paRemain === 0,
            badgeText: paRemain === 0 ? '✓ 충족' : `${paRemain}타석 남음`,
            detail: `현재 ${curPa}타석 / 기준 ${reqPa}타석`,
            tip: '팀 정식경기 × 2 타석을 채워야 규정타석으로 인정'
          });
        } else {
          items.push(
            {
              key: 'ip',
              label: '투수 규정이닝',
              met: outsRemain === 0,
              badgeText: outsRemain === 0 ? '✓ 충족' : `${fmtRemOuts(outsRemain)}이닝 남음`,
              detail: `현재 ${profileData.activeStats.ipDisplay}이닝 / 기준 ${officialGames * mult}.0이닝`,
              tip: '팀 정식경기 × 2 이닝을 채워야 규정이닝으로 인정'
            },
            {
              key: 'eraG',
              label: '평균자책 1위 등판 1/2+',
              met: eraGRemain === 0,
              badgeText: eraGRemain === 0 ? '✓ 충족' : `${eraGRemain}경기 남음`,
              detail: `현재 ${curG}경기 / 기준 ${reqEraG}경기`,
              tip: '평균자책 1위 후보가 되려면 팀 정식경기의 1/2 이상 등판해야 함 (버림)'
            }
          );
        }

        return (
          <section
            data-testid="profile-eligibility-card"
            className="bg-card border border-line/70 rounded-2xl px-3.5 py-3 sm:px-5 sm:py-3.5 space-y-2.5"
          >
            <div className="space-y-0.5">
              <h2 className="flex items-center gap-1.5 text-xs sm:text-sm font-extrabold text-white">
                <BadgeCheck className="w-4 h-4 text-cyan-300 shrink-0" />
                {profilePeriod} 시즌 출전 자격
              </h2>
              <p
                data-testid="profile-eligibility-rules"
                className="text-[11px] sm:text-xs text-ink-2 tabular-nums"
              >
                정식경기 {officialGames}경기 기준
              </p>
            </div>

            <div data-testid="eligibility-summary" className="flex flex-col gap-1.5 sm:gap-2">
              {items.map((it) => (
                <div
                  key={it.key}
                  data-testid={`eligibility-item-${it.key}`}
                  title={it.tip}
                  className={`w-full rounded-lg border px-3 py-2 ${
                    it.met
                      ? 'bg-emerald-500/[0.08] border-emerald-400/35'
                      : 'bg-amber-500/[0.08] border-amber-400/35'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="min-w-0 font-semibold text-xs sm:text-sm text-white leading-snug">
                      {it.label}
                    </span>
                    <span
                      data-testid={`eligibility-badge-${it.key}`}
                      data-met={it.met ? 'true' : 'false'}
                      className={`ml-auto shrink-0 inline-flex items-center px-1.5 py-0.5 rounded-md text-[11px] font-black whitespace-nowrap ${
                        it.met
                          ? 'bg-emerald-400 text-emerald-950'
                          : 'bg-amber-400 text-amber-950'
                      }`}
                    >
                      {it.badgeText}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[11px] sm:text-xs text-ink-2 tabular-nums leading-snug whitespace-nowrap">
                    {it.detail}
                  </p>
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
