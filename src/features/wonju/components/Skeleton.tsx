import type { ReactNode } from 'react';

/** 다크 네이비 쉬머 스켈레톤 기본 블록 (prefers-reduced-motion 존중은 style.css 에서 처리) */
export function Skeleton({ className = '' }: { className?: string }) {
  return <div aria-hidden="true" className={`skeleton-shimmer rounded-lg ${className}`} />;
}

function SkeletonStatus({ text }: { text: string }) {
  return (
    <span role="status" className="sr-only">
      {text}
    </span>
  );
}

/** 표 로딩 스켈레톤 — 헤더 + rows×cols 쉬머 행 */
export function TableSkeleton({
  rows = 8,
  cols = 5,
  showHeader = true,
  className = ''
}: {
  rows?: number;
  cols?: number;
  showHeader?: boolean;
  className?: string;
}) {
  const colClass = (c: number) =>
    c === 0 ? 'w-10 shrink-0' : c === cols - 1 ? 'flex-1 min-w-0 max-w-[120px]' : 'flex-1 min-w-0';
  return (
    <div
      aria-hidden="true"
      className={`rounded-xl border border-line/70 bg-card overflow-hidden ${className}`}
    >
      {showHeader && (
        <div className="flex items-center gap-3 px-3 sm:px-4 py-3 border-b border-line/70 bg-card-2/70">
          {Array.from({ length: cols }).map((_, i) => (
            <Skeleton key={i} className={`h-3.5 ${colClass(i)}`} />
          ))}
        </div>
      )}
      <div className="divide-y divide-line/50">
        {Array.from({ length: rows }).map((_, r) => (
          <div key={r} className="flex items-center gap-3 px-3 sm:px-4 py-3">
            {Array.from({ length: cols }).map((_, c) => (
              <Skeleton
                key={c}
                className={`${c === 0 ? 'h-4' : 'h-3.5'} ${colClass(c)}`}
              />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

/** 카드 그리드 로딩 스켈레톤 */
export function CardGridSkeleton({
  count = 3,
  className = ''
}: {
  count?: number;
  className?: string;
}) {
  return (
    <div
      aria-hidden="true"
      className={`grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 ${className}`}
    >
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="rounded-xl border border-line/70 bg-card p-4 space-y-3">
          <div className="flex items-center gap-2">
            <Skeleton className="w-9 h-9 rounded-xl" />
            <div className="flex-1 space-y-1.5">
              <Skeleton className="h-4 w-1/2" />
              <Skeleton className="h-3 w-1/3" />
            </div>
          </div>
          <Skeleton className="h-7 w-2/3" />
          <Skeleton className="h-3 w-full" />
          <Skeleton className="h-3 w-4/5" />
        </div>
      ))}
    </div>
  );
}

/** 스탯 타일 그리드 (2~6칸) */
export function StatTilesSkeleton({ count = 6, className = '' }: { count?: number; className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={`grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 ${className}`}
    >
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="rounded-lg border border-line/60 bg-card-2/60 p-2.5 space-y-2">
          <Skeleton className="h-3 w-1/2" />
          <Skeleton className="h-5 w-2/3" />
        </div>
      ))}
    </div>
  );
}

/** 프로필(선수 도감) 로딩 스켈레톤 */
export function ProfileSkeleton({ label = '선수 시즌 기록 불러오는 중...' }: { label?: string }) {
  return (
    <div className="space-y-4" aria-busy="true" data-testid="profile-skeleton">
      <SkeletonStatus text={label} />
      <div className="rounded-xl border border-line/70 bg-card p-4 sm:p-5 space-y-4">
        <div className="flex items-center gap-3">
          <Skeleton className="w-14 h-14 rounded-2xl shrink-0" />
          <div className="flex-1 min-w-0 space-y-2">
            <Skeleton className="h-5 w-40 max-w-[60%]" />
            <div className="flex gap-1.5">
              <Skeleton className="h-5 w-16 rounded-full" />
              <Skeleton className="h-5 w-20 rounded-full" />
              <Skeleton className="h-5 w-14 rounded-full" />
            </div>
          </div>
          <Skeleton className="w-16 h-10 rounded-xl shrink-0" />
        </div>
        <StatTilesSkeleton count={6} />
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Skeleton className="h-56 rounded-xl" />
        <Skeleton className="h-56 rounded-xl" />
      </div>
      <TableSkeleton rows={6} cols={5} />
    </div>
  );
}

/** 1:1 비교 로딩 스켈레톤 */
export function CompareSkeleton({ label = '선수 시즌 기록 불러오는 중...' }: { label?: string }) {
  return (
    <div className="space-y-4" aria-busy="true" data-testid="compare-skeleton">
      <SkeletonStatus text={label} />
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="rounded-xl border-2 border-brand/30 bg-card p-4 sm:p-5 space-y-3">
          <Skeleton className="h-3.5 w-16" />
          <Skeleton className="h-11 w-full rounded-xl" />
          <div className="flex gap-2">
            <Skeleton className="h-6 w-20 rounded-md" />
            <Skeleton className="h-6 w-16 rounded-md" />
          </div>
        </div>
        <div className="rounded-xl border-2 border-rose-500/30 bg-card p-4 sm:p-5 space-y-3">
          <Skeleton className="h-3.5 w-16" />
          <Skeleton className="h-11 w-full rounded-xl" />
          <div className="flex gap-2">
            <Skeleton className="h-6 w-20 rounded-md" />
            <Skeleton className="h-6 w-16 rounded-md" />
          </div>
        </div>
      </div>
      <Skeleton className="h-28 rounded-2xl" />
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Skeleton className="h-64 rounded-xl" />
        <Skeleton className="h-64 rounded-xl" />
      </div>
      <TableSkeleton rows={7} cols={5} />
    </div>
  );
}

/** 기록실 로딩 스켈레톤 */
export function RecordsSkeleton({ label = '역대 시즌 기록을 불러오는 중...' }: { label?: string }) {
  return (
    <section aria-busy="true" data-testid="records-skeleton" className="space-y-3">
      <SkeletonStatus text={label} />
      <div className="rounded-xl border border-line/70 bg-card p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div className="space-y-2">
          <p className="text-sm font-bold text-white">{label}</p>
          <p className="text-xs text-ink-2">시즌별 순위표를 준비하고 있습니다.</p>
        </div>
        <div className="flex gap-2">
          <Skeleton className="h-9 w-24 rounded-lg" />
          <Skeleton className="h-9 w-24 rounded-lg" />
        </div>
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <TableSkeleton rows={9} cols={5} />
        <TableSkeleton rows={9} cols={5} />
      </div>
    </section>
  );
}

/** 골든글러브 로딩 스켈레톤 */
export function GoldGloveSkeleton({
  label = '골든글러브 데이터를 불러오는 중...'
}: {
  label?: string;
}) {
  return (
    <div className="space-y-4" aria-busy="true" data-testid="goldglove-skeleton">
      <SkeletonStatus text={label} />
      <div className="flex flex-col sm:flex-row gap-2">
        <Skeleton className="h-12 w-full sm:w-[350px] rounded-xl" />
        <Skeleton className="h-12 w-full sm:w-[330px] sm:ml-auto rounded-xl" />
      </div>
      <Skeleton className="h-72 sm:h-96 rounded-2xl" />
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
        {Array.from({ length: 10 }).map((_, i) => (
          <div key={i} className="rounded-xl border border-line/70 bg-card p-3 space-y-2">
            <Skeleton className="h-3 w-1/2" />
            <Skeleton className="h-4 w-4/5" />
            <Skeleton className="h-3 w-2/3" />
          </div>
        ))}
      </div>
      <TableSkeleton rows={6} cols={5} />
    </div>
  );
}

/** 팀 전력 로딩 스켈레톤 */
export function TeamSkeleton({ label = '팀 전력 데이터를 불러오는 중...' }: { label?: string }) {
  return (
    <div className="space-y-4" aria-busy="true" data-testid="team-skeleton">
      <SkeletonStatus text={label} />
      <div className="rounded-xl border border-line/70 bg-card p-3 flex flex-wrap gap-2">
        <Skeleton className="h-10 w-28 rounded-lg" />
        <Skeleton className="h-10 w-24 rounded-lg" />
        <Skeleton className="h-10 w-full sm:w-[230px] rounded-lg" />
      </div>
      <Skeleton className="h-64 sm:h-80 rounded-2xl" />
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <Skeleton className="h-32 rounded-xl" />
        <Skeleton className="h-32 rounded-xl" />
        <Skeleton className="h-32 rounded-xl" />
      </div>
      <TableSkeleton rows={8} cols={5} />
    </div>
  );
}

/** 탭 전환(lazy chunk) 공통 뷰 스켈레톤 — 상단·하단 네비는 유지되고 본문만 쉬머로 채운다 */
export function ViewSkeleton({ variant }: { variant?: string }) {
  let body: ReactNode;
  if (variant === 'records') {
    body = <RecordsSkeleton />;
  } else if (variant === 'goldglove') {
    body = <GoldGloveSkeleton />;
  } else if (variant === 'team') {
    body = <TeamSkeleton />;
  } else if (variant === 'profile') {
    body = <ProfileSkeleton />;
  } else if (variant === 'compare') {
    body = <CompareSkeleton />;
  } else {
    body = (
      <>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <Skeleton className="h-28 rounded-xl" />
          <Skeleton className="h-28 rounded-xl" />
          <Skeleton className="h-28 rounded-xl" />
        </div>
        <TableSkeleton rows={10} cols={6} />
      </>
    );
  }
  return (
    <main
      className="flex-1 max-w-[1240px] w-full mx-auto px-3 py-4 sm:px-4 sm:py-6"
      aria-busy="true"
      data-testid="view-skeleton"
    >
      <SkeletonStatus text="화면을 불러오는 중..." />
      <div className="space-y-4">
        <Skeleton className="h-16 sm:h-20 rounded-2xl" />
        <div className="flex flex-wrap gap-2">
          <Skeleton className="h-9 w-24 rounded-lg" />
          <Skeleton className="h-9 w-20 rounded-lg" />
          <Skeleton className="h-9 w-16 rounded-lg" />
        </div>
        {body}
      </div>
    </main>
  );
}
