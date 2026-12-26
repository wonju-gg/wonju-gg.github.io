import { useEffect, useState } from 'react';
import {
  loadTierSnapshot,
  tierChangeBadgeText,
  type TierChange,
  type TierSnapshotFile
} from '../tierSnapshot';

/** 직전 티어 스냅샷 로드 훅 (실패/미존재 시 null → 배지 없음) */
export function useTierSnapshot(): TierSnapshotFile | null {
  const [snapshot, setSnapshot] = useState<TierSnapshotFile | null>(null);
  useEffect(() => {
    let alive = true;
    loadTierSnapshot().then((d) => {
      if (alive && d) setSnapshot(d);
    });
    return () => {
      alive = false;
    };
  }, []);
  return snapshot;
}

/**
 * 티어 변동 배지 — 직전 스냅샷(tier_snapshot_prev.json)과 비교해 실제 변동이 있을 때만 표시.
 * 변동 0이거나 이전 스냅샷과 같으면 아무것도 렌더하지 않는다(깔끔함 유지).
 */
export function TierChangeBadge({
  change,
  className = ''
}: {
  change: TierChange | null | undefined;
  className?: string;
}) {
  const text = tierChangeBadgeText(change);
  if (!change || !text) return null;
  const up = change.tierDir === 'up' || (change.tierDir == null && (change.rankDelta ?? 0) > 0);
  const rankHint =
    change.rankDelta == null
      ? ''
      : change.rankDelta > 0
        ? ` · 순위 ▲${change.rankDelta}`
        : change.rankDelta < 0
          ? ` · 순위 ▼${Math.abs(change.rankDelta)}`
          : '';
  return (
    <span
      data-testid="tier-change-badge"
      title={`직전 스냅샷 대비 변동 · 이전 티어 ${change.prevTier}${rankHint}`}
      className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[10px] font-extrabold leading-none whitespace-nowrap tabular-nums ${
        up ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-300' : 'border-rose-400/40 bg-rose-500/15 text-rose-300'
      } ${className}`}
    >
      {text}
    </span>
  );
}

export default TierChangeBadge;
