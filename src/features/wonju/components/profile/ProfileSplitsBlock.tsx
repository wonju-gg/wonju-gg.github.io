import type { PlayerSplits } from '../../playerSplits';
import { BatterSplitsSection, PitcherSplitsSection } from '../PlayerSplitsCards';

export type ProfileSplitsBlockProps = {
  selectedPlayer: { id: string; type: string };
  playerSplit: PlayerSplits | null;
  profilePeriod: string;
  openPlayerProfile: (id: string, type?: 'BATTER' | 'PITCHER') => void;
  /** 발산형 막대 기준선 — 타자 전체 OPS / 투수 전체 평균자책(eraBasis 기준) */
  careerOps?: number | null;
  careerEra?: number | null;
  eraBasis?: number;
};

/** 구장·시간대·이닝·투타 상성 스플릿 + 투수 인생 등판·스타일 칩 (해당 선수 샤드 1개 로드) */
export function ProfileSplitsBlock({
  selectedPlayer,
  playerSplit,
  profilePeriod,
  openPlayerProfile,
  careerOps,
  careerEra,
  eraBasis = 7
}: ProfileSplitsBlockProps) {
  const entry = selectedPlayer ? playerSplit : null;
  const hasBatterSplits = Boolean(
    selectedPlayer?.type === 'BATTER' &&
      entry?.b &&
      (entry.b.vsThrows || entry.b.stadiums || entry.b.timeSplits || entry.b.inningSplits || entry.b.regularVsPo || entry.b.h2h)
  );
  const hasPitcherSplits = Boolean(
    selectedPlayer?.type === 'PITCHER' &&
      entry?.p &&
      (entry.p.vsBats || entry.p.stadiums || entry.p.timeSplits || entry.p.regularVsPo || entry.p.h2h || entry.p.pitcherBest || entry.p.pitcherStyle)
  );
  if (!hasBatterSplits && !hasPitcherSplits) return null;

  const periodNote = profilePeriod === 'ALL' ? '2011~2026 원주 리그 통산(정규리그) 기준' : `${profilePeriod} 조회 중 · 스플릿은 2011~2026 원주 리그 통산(정규리그) 기준`;

  // 투수 타자 상성 기준선 = 상대 타자 전체 OPS (vs 우타/좌타 타석 가중 평균)
  const vsBats = entry?.p?.vsBats;
  const vsRows = [vsBats?.R, vsBats?.L].filter((r) => r && r.PA > 0);
  const vsPa = vsRows.reduce((acc, r) => acc + (r!.PA || 0), 0);
  const opponentOpsBaseline =
    vsRows.length > 0 && vsPa > 0 ? vsRows.reduce((acc, r) => acc + (r!.OPS || 0) * (r!.PA || 0), 0) / vsPa : null;

  return (
    <>
      {/* 연도 필터와 무관한 '통산 누적' 구역임을 먼저 알려 주는 구분 헤더 */}
      <div
        data-testid="profile-splits-career-header"
        className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 rounded-xl border border-amber-400/35 bg-amber-400/[0.08] px-3.5 py-2.5"
      >
        <span className="inline-flex flex-wrap items-center gap-x-1.5 text-xs sm:text-sm font-extrabold text-amber-200 leading-snug">
          <span aria-hidden="true">📊</span>
          2011~2026 원주 리그 통산 누적
          <span className="font-bold text-amber-100/75">(정규리그 · 연도 필터 미적용)</span>
        </span>
        <span className="text-[11px] sm:text-xs font-semibold text-ink-3 leading-snug">
          {profilePeriod === 'ALL' ? '정규리그 2011~2026 합산' : `${profilePeriod} 시즌을 선택해도 아래 스플릿은 2011~2026 정규리그 통산 기준`}
        </span>
      </div>
      {hasBatterSplits ? (
        <BatterSplitsSection
          splits={entry!.b!}
          periodNote={periodNote}
          onOpenPlayer={openPlayerProfile}
          baselineOps={careerOps ?? null}
        />
      ) : (
        <PitcherSplitsSection
          splits={entry!.p!}
          periodNote={periodNote}
          onOpenPlayer={openPlayerProfile}
          baselineEra={careerEra != null ? careerEra * (7 / eraBasis) : null}
          baselineOps={opponentOpsBaseline}
        />
      )}
    </>
  );
}
