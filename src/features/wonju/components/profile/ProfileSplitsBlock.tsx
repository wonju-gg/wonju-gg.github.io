import type { PlayerSplits } from '../../playerSplits';
import { Award, Footprints } from 'lucide-react';
import { AccordionSection } from '../AccordionSection';
import { BatterSplitsSection, PitcherSplitsSection } from '../PlayerSplitsCards';

export type ProfileSplitsBlockProps = {
  selectedPlayer: { id: string; type: string };
  playerSplit: PlayerSplits | null;
  openPlayerProfile: (id: string, type?: 'BATTER' | 'PITCHER') => void;
  /** 발산형 막대 기준선 — 타자 전체 OPS / 투수 전체 평균자책(eraBasis 기준) */
  careerOps?: number | null;
  careerEra?: number | null;
  eraBasis?: number;
};

/**
 * 구장·시간대·이닝·투타 상성 스플릿 + 투수 인생 등판·스타일 칩 (해당 선수 샤드 1개 로드)
 * 2026-12-31 시안 반영: 통산 누적 구분 안내 배너(연도 필터 무관 설명)는 전부 걷어냈다(사용자 요청).
 * V3 E-06 1:1 규칙(2026-12-31): 요약 탭에 성장 리포트 카드가 들어온 만큼 스플릿은
 * AccordionSection(sm) 접힘 기본으로 내린다 — 블록 수는 그대로, 펼치면 기존 내용 그대로.
 */
export function ProfileSplitsBlock({
  selectedPlayer,
  playerSplit,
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

  // 투수 타자 상성 기준선 = 상대 타자 전체 OPS (vs 우타/좌타 타석 가중 평균)
  const vsBats = entry?.p?.vsBats;
  const vsRows = [vsBats?.R, vsBats?.L].filter((r) => r && r.PA > 0);
  const vsPa = vsRows.reduce((acc, r) => acc + (r!.PA || 0), 0);

  const opponentOpsBaseline =
    vsRows.length > 0 && vsPa > 0 ? vsRows.reduce((acc, r) => acc + (r!.OPS || 0) * (r!.PA || 0), 0) / vsPa : null;

  return hasBatterSplits ? (
    <AccordionSection
      size="sm"
      testId="profile-splits-accordion"
      title="구장 · 시간대 · 이닝 · 투타 상성 스플릿"
      summary="구장 · 시간대 · 이닝 · 상성별 OPS"
      icon={<Footprints className="w-3.5 h-3.5 text-brand" aria-hidden="true" />}
    >
      <BatterSplitsSection
        splits={entry!.b!}
        onOpenPlayer={openPlayerProfile}
        baselineOps={careerOps ?? null}
      />
    </AccordionSection>
  ) : (
    <AccordionSection
      size="sm"
      testId="profile-splits-accordion"
      title="인생 등판 · 스타일 · 구장 · 투타 상성"
      summary="구장 · 시간대 · 상성별 ERA · 인생 등판"
      icon={<Award className="w-3.5 h-3.5 text-amber-400" aria-hidden="true" />}
    >
      <PitcherSplitsSection
        splits={entry!.p!}
        onOpenPlayer={openPlayerProfile}
        baselineEra={careerEra != null ? careerEra * (7 / eraBasis) : null}
        baselineOps={opponentOpsBaseline}
      />
    </AccordionSection>
  );
}
