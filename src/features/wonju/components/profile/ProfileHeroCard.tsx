import { useState, type ReactNode } from "react";
import { Award, ChevronDown, MoreHorizontal, Trophy } from "lucide-react";
import {
  TIER_META,
  computeArchetype,
  type TierGrade,
  formatRate,
} from "../../domain";
import { HelpTip, TierBadge } from "../Shared";
import { TierChangeBadge } from "../TierChangeBadge";
import type { TierChange } from "../../tierSnapshot";
import {
  crownBadgeText,
  type GymChallengeBadge,
  type GymCrownBadge,
} from "../../gymLeaders";
import {
  formatTopPercent,
  profileRankBarPct,
  profileRankPositionText,
  profileRankProgressText,
  type ProfileRankInfo
} from "../../profileRank";

/** 프로필 라이벌 자동 추천 정보 (useWonjuPage.profileRivalInfo) — 티어 변동 배지 계산에 쓴다 */
export type ProfileRivalInfo = {
  rank: number;
  total: number;
  season: string;
  league: string;
  metricLabel: string;
  myMetric: string;
  rival: {
    id: string;
    name: string;
    team: string;
    rank: number;
    metric: string;
    tier: string;
  } | null;
};

export type ProfileHeroCardProps = {
  selectedPlayer: any;
  profileData: any;
  tierBasisLabel: string;
  profileBasisLabel: string;
  boxMeta: any;
  traitsMap: any;
  titleAwards: { year: string | number; competition: string; label: string }[];
  playerBadges: { id: string; label: string; desc?: string; tone?: string }[];
  gymStatus?: { crowns: GymCrownBadge[]; challenges: GymChallengeBadge[] } | null;
  /** 시즌 타이틀 배지의 기준 시즌 라벨 (예: '2026 시즌 기준') — 통산(ALL) 조회에서만 표시 */
  gymScopeNote?: string;
  /** 선택 기간(시즌)의 주 소속 기록 — 과거 시즌 조회 시 소속팀·리그 표시를 그 시즌 기준으로 맞춘다 */
  periodRecord?: { team?: string; league?: string; leagueGroupCode?: string | number } | null;
  showAllBadges?: boolean;
  setShowAllBadges?: (v: boolean) => void;
  openTeamView: (team: string, year?: string) => void;
  eraBasis: number;
  /** OPS(타자)·ERA(투수) 현재 순위와 다음 순위까지 거리 — null 이면 숨김 (통산·규정 미달) */
  rankInfo?: ProfileRankInfo | null;
  /** 시간대별 태장3구장 하늘 배경 위에 뜬 히어로인지 — 반투명 배경 클래스 적용 */
  skyBackdrop?: boolean;
  /** 직전 티어 스냅샷 대비 변동 (변동 없으면 null → 배지 미표시) */
  tierChange?: TierChange | null;
  /** 우상단 `···` 더보기 메뉴 열림 상태 */
  moreOpen?: boolean;
  /** 우상단 `···` 더보기 토글 */
  onToggleMore?: () => void;
  /** `···` 더보기 메뉴 내용 (ProfileToolbar 패널) */
  moreMenu?: ReactNode;
};

const Dot = () => <span className="text-ink-3/80 select-none">·</span>;

/** 업적·타이틀 칩 색 — 기존 WONJU.GG 컬러(로즈·에메랄드·앰버·바이올렛·시안·스카이)를 살린 저채도 톤 */
function badgeTone(tone?: string) {
  return tone === "rose"
    ? "bg-rose-500/15 border-rose-400/35 text-rose-200"
    : tone === "emerald"
      ? "bg-emerald-500/15 border-emerald-400/35 text-emerald-200"
      : tone === "amber"
        ? "bg-amber-400/15 border-amber-400/35 text-amber-200"
        : tone === "violet"
          ? "bg-violet-500/15 border-violet-400/35 text-violet-200"
          : tone === "cyan"
            ? "bg-cyan-500/15 border-cyan-400/35 text-cyan-200"
            : "bg-sky-500/15 border-sky-400/35 text-sky-200";
}

/**
 * 히어로 카드 (2026-12-31 1차 재배치 → 같은 날 시안 반영)
 * 순서: 정체성(오버라인·이름·메타 2줄·티어) → 핵심 스탯 스트립(범위 줄 + 타자 N위) → OPS/ERA 순위 프로그레스 바
 *       → 4열×2행 카운팅 그리드 + 보조 줄 → (시즌 타이틀 배지) → 업적 칩 1줄.
 * - 히어로 액션 버튼(rival/compare)은 없앴다(2026-12-31 피드백). 1:1 비교는 `···` 더보기 메뉴에 그대로 있다.
 * - 시간대별 태장3구장 하늘 배경(skyBackdrop) 위에서는 반투명 네이비로 비쳐 보인다.
 * - 카드 저장 버튼은 없다.
 */
export function ProfileHeroCard({
  selectedPlayer,
  profileData,
  tierBasisLabel,
  profileBasisLabel,
  boxMeta,
  traitsMap,
  titleAwards,
  playerBadges,
  gymStatus,
  gymScopeNote = "",
  periodRecord = null,
  openTeamView,
  eraBasis,
  rankInfo = null,
  skyBackdrop = false,
  tierChange = null,
  moreOpen = false,
  onToggleMore,
  moreMenu,
}: ProfileHeroCardProps) {
  const tr = traitsMap?.players?.[selectedPlayer.id];
  const teams: string[] = profileData.uniqueTeams || [];
  // 선택 기간(시즌)의 주 소속 기록이 있으면 그 시즌의 소속팀·리그를 먼저 보여준다.
  // (이적·복수 리그 선수가 과거 시즌을 볼 때 최신 시즌 팀이 표시되지 않도록)
  const primaryRecord = periodRecord || selectedPlayer.seasons?.[0] || null;
  const primaryTeam = String(primaryRecord?.team || teams[0] || "");
  const firstLeague = primaryRecord?.league || selectedPlayer.seasons?.[0]?.league || "원주 리그";
  const firstGroup = primaryRecord?.leagueGroupCode ?? selectedPlayer.seasons?.[0]?.leagueGroupCode;
  const isBukwon = firstLeague.includes("북원") || firstGroup === "37";
  const isYeongseo = firstLeague.includes("영서") || firstGroup === "38";
  const division =
    firstGroup === "37"
      ? "2부"
      : firstGroup === "38"
        ? "3부"
        : isBukwon
          ? "2부"
          : isYeongseo
            ? "3부"
            : "";
  const divisionLabel = `${firstLeague.replace(/리그$/, "").trim()}${division ? ` ${division}` : ""}`;

  const mainPosShort = boxMeta?.mainPos
    ? String(boxMeta.mainPos)
        .replace(/\s*\(.*\)\s*$/, "")
        .trim()
    : "";
  const subPosShort = boxMeta?.subPos
    ? String(boxMeta.subPos)
        .replace(/\s*\(.*\)\s*$/, "")
        .trim()
    : "";
  const posLine = [mainPosShort, subPosShort].filter(Boolean).join("/");

  const years = profileData.uniqueYears || [];
  const arch = computeArchetype(selectedPlayer.type, profileData.activeStats);
  const archTextCls =
    arch.cls.split(" ").find((c) => c.startsWith("text-")) || "text-ink-2";
  const tierMeta = TIER_META[profileData.tier as TierGrade];
  // 티어 설명은 현재 포지션(타자/투수) 문구로 고른다 — 투수 프로필에 '거포' 같은 타자 문구가 뜨지 않게.
  const tierDesc =
    (selectedPlayer.type === "PITCHER"
      ? tierMeta?.descPitcher ?? tierMeta?.desc
      : tierMeta?.descBatter ?? tierMeta?.desc) || "";
  const rawBasis = String(profileBasisLabel || "");
  // 랭킹 홈의 '공식' 표기(예: 2026 북원 공식)는 히어로에서 짧게 '2026 북원'으로,
  // 합산 범위(예: 2026 북원+영서 합산)는 어느 리그를 합친 것인지 그대로 보여 준다.
  const basisShort = rawBasis.includes("합산") ? rawBasis : rawBasis.replace(" 공식", "");
  // 티어 점수·백분위는 랭킹 홈과 같은 단일 척도(W-Score 0~100)를 쓴다. 20~80 스카우팅 환산 표기는
  // 80 에서 잘리는 천장 때문에 '누구나 만점'처럼 보여 2026-12-31 에 걷어(히어로·랭킹·공유 카드·도움말 전수).
  const topPercentText = formatTopPercent(rankInfo?.topPercent);
  const scorePoolText = rankInfo?.wScorePool
    ? `${rankInfo.wScorePool.season} ${rankInfo.wScorePool.league} 규정 ${
        selectedPlayer.type === "PITCHER" ? "투수" : "타자"
      } ${rankInfo.wScorePool.total}명 중 ${rankInfo.wScorePool.rank}위`
    : "";
  const scoreTip = [
    tierDesc,
    `W-Score(티어 점수) ${profileData.tierScore} / 100`,
    topPercentText ? `${topPercentText}${scorePoolText ? ` (${scorePoolText})` : ""}` : "",
    `표본 반영률(신뢰도) ${profileData.reliability}%`,
    `티어 기준 ${tierBasisLabel}`
  ]
    .filter(Boolean)
    .join(" · ");
  const scoreHelp = `${scoreTip} · W-Score는 0~100점이고 50점이 규정 풀 평균입니다.`;

  // 업적 배지 접힘/펼침 — 기본은 1줄(가로 스크롤 + 우측 페이드)로 첫 화면 높이를 지키고,
  // `더보기`를 누르면 flex-wrap 으로 전부 펼쳐 타이틀·업적을 한눈에 확인한다.
  const [achvExpanded, setAchvExpanded] = useState(false);
  const isBatter = selectedPlayer.type === "BATTER";
  const ranked = profileData.tier !== "UNRANKED";
  const stats = profileData.activeStats || {};
  const roleLabel = isBatter ? "타자" : "투수";
  const hasGymBadges = Boolean(
    gymStatus && (gymStatus.crowns.length > 0 || gymStatus.challenges.length > 0)
  );
  const rankProgress = rankInfo ? (
    <div data-testid="profile-rank-progress" className="mt-1">
      <p
        data-testid="profile-rank-progress-text"
        className="text-[12.5px] sm:text-sm font-semibold text-slate-200 tabular-nums leading-none"
      >
        {profileRankProgressText(rankInfo)}
      </p>
      <div
        data-testid="profile-rank-bar"
        role="img"
        aria-label={`${rankInfo.season} ${rankInfo.leagueFilter} 규정 ${roleLabel} ${rankInfo.total}명 중 ${rankInfo.rank}위`}
        className="mt-1 h-1.5 w-full rounded-full bg-slate-200/85 overflow-hidden"
      >
        <div
          data-testid="profile-rank-bar-fill"
          className="h-full rounded-full bg-gradient-to-r from-gold-deep via-gold to-gold-soft"
          style={{ width: `${profileRankBarPct(rankInfo.rank, rankInfo.total)}%` }}
        />
      </div>
    </div>
  ) : null;
  const rankPoolLabel = rankInfo
    ? `${rankInfo.season} ${rankInfo.leagueFilter === "전체 리그" ? "전체 리그" : rankInfo.leagueFilter}`
    : "";
  const rankTitle = rankInfo
    ? `${rankPoolLabel} 규정 ${roleLabel} ${rankInfo.total}명 중 ${rankInfo.rank}위 · ${roleLabel === "타자" ? "OPS" : "ERA"} 기준`
    : undefined;

  const achievementChips = [
    ...titleAwards.map((aw, idx) => ({
      key: `title-${aw.year}-${aw.competition}-${aw.label}-${idx}`,
      label: `${aw.year} ${aw.competition} ${aw.label} 1위`,
      tone: "amber",
      desc: undefined as string | undefined,
    })),
    ...playerBadges.map((b) => ({ key: b.id, label: b.label, tone: b.tone, desc: b.desc })),
  ];

  return (
    <section
      data-testid="profile-hero-card"
      className={`dex-card-${profileData.tier}${skyBackdrop ? " profile-hero-sky sky-header-text-shadow" : ""} border rounded-2xl px-4 py-2.5 sm:p-5`}
    >
      {/* ① 정체성 — 오버라인 / 이름 / 메타 2줄 · 우측 고정: [티어 배지 + 더보기] / [티어 점수 · /100 · 상위 X%] */}
      <div className="flex items-start gap-2 min-w-0">
        <div className="min-w-0 flex-1">
          <p className="text-xs font-extrabold tracking-wide text-gold-soft leading-snug break-keep">
            {primaryTeam ? (
              <button
                type="button"
                onClick={() => openTeamView(primaryTeam)}
                className="hover:underline underline-offset-2"
                title={`${primaryTeam} 팀 전력·로스터 보기`}
              >
                {primaryTeam}
              </button>
            ) : (
              "소속 미상"
            )}
            {" · "}
            <span className="whitespace-nowrap">
              {selectedPlayer.backNumber != null ? `${selectedPlayer.backNumber}번 ` : ""}
              {roleLabel}
            </span>
          </p>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
            <h1 className="text-[28px] sm:text-[32px] font-extrabold text-white tracking-tight leading-none break-keep">
              {selectedPlayer.name}
            </h1>
            <TierChangeBadge change={tierChange} />
          </div>
        </div>

        {/* 우상단 고정 — [티어 배지 + `···` 더보기] 한 줄, 아래 [W-Score · /100 · 상위 X%] 한 줄 (세로 높이 절반) */}
        <div className="shrink-0 flex flex-col items-end gap-1 text-right">
          <div className="flex items-center gap-1.5">
            <TierBadge
              tier={profileData.tier}
              size="lg"
              type={selectedPlayer.type === "PITCHER" ? "PITCHER" : "BATTER"}
            />
            {onToggleMore && (
              <button
                type="button"
                data-testid="profile-toolbar-more-toggle"
                aria-expanded={moreOpen}
                aria-controls="profile-toolbar-more"
                aria-label="더보기"
                title="더보기"
                onClick={onToggleMore}
                className="-mr-1 inline-flex items-center justify-center w-8 h-8 rounded-xl bg-white/[0.04] hover:bg-white/[0.09] border border-line/80 text-ink-2 hover:text-white transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/70"
              >
                <MoreHorizontal className="w-5 h-5" aria-hidden="true" />
              </button>
            )}
          </div>
          {ranked && (
            <div className="flex items-baseline justify-end gap-1 tabular-nums leading-none">
              <span
                className="text-lg font-extrabold font-mono text-gold-soft tabular-nums leading-none"
                title={scoreTip}
              >
                {profileData.tierScore}
              </span>
              {/* 단일 척도 — W-Score / 100 (+ 같은 시즌·리그 규정 풀 백분위가 있을 때만 상위 X%) */}
              <span
                data-testid="profile-wscore-scale"
                className="inline-flex items-center gap-0.5 text-[10.5px] text-ink-3 tabular-nums whitespace-nowrap leading-none"
              >
                <span>/ 100</span>
                {topPercentText && (
                  <>
                    <Dot />
                    <span className="font-bold text-gold-soft" data-testid="profile-top-percent">
                      {topPercentText}
                    </span>
                  </>
                )}
                <HelpTip text={scoreHelp} label="티어 점수 설명" align="right" />
              </span>
            </div>
          )}
        </div>
      </div>

      {/* 메타 2줄 — 카드 전체 폭을 써서 360px에서도 단어가 잘리지 않고 한 줄에 놓인다 */}
        <p className="mt-1 text-[12.5px] sm:text-[13px] leading-snug text-ink-2 break-keep">
          <span className="font-bold text-teal-300 whitespace-nowrap">{divisionLabel}</span>
          {posLine && (
            <>
              <Dot />{" "}
              <span
                className="font-semibold text-emerald-300 whitespace-nowrap"
                title={`주포지션 ${boxMeta.mainPos}${boxMeta.subPos ? ` · ${boxMeta.subPos}` : ""}`}
              >
                {posLine}
              </span>
            </>
          )}
          {boxMeta?.mainSlot && (
            <>
              <Dot /> <span className="font-semibold text-sky-200 whitespace-nowrap">{boxMeta.mainSlot}</span>
            </>
          )}
          {tr?.hand && (
            <>
              <Dot /> <span className="whitespace-nowrap">{tr.hand}</span>
            </>
          )}
          {boxMeta?.isTwoWay && (
            <>
              <Dot /> <span className="font-semibold text-violet-200 whitespace-nowrap">투타 겸업</span>
            </>
          )}
        </p>
        <p className="mt-0.5 text-[12.5px] sm:text-[13px] leading-snug text-ink-3 break-keep">
          <span className="whitespace-nowrap">
            활동 {years.length}시즌({years[years.length - 1]}–{years[0]})
          </span>
          <Dot /> <span className={`font-bold whitespace-nowrap ${archTextCls}`} title="선수 스타일">{arch.label}</span>
          {boxMeta && boxMeta.mvpCount > 0 && (
            <>
              <Dot />{" "}
              <span className="font-semibold text-amber-200 whitespace-nowrap" title={`경기 MVP ${boxMeta.mvpCount}회`}>
                MVP {boxMeta.mvpCount}회
              </span>
            </>
          )}
        </p>

      {/* `···` 더보기 메뉴 — 이전 팀 · 1:1 비교 · 랭킹 목록 · 검색 · 타자/투수 전환 · 결산 · 링크 복사 */}
      {moreOpen && moreMenu}

      {/* ② 핵심 스탯 스트립 — 범위 표기(왼쪽) + 현재 순위(오른쪽) 1줄 */}
      <div className="mt-2.5 border-t border-line/70 pt-2.5">
        <div className="flex items-center justify-between gap-2">
          <p
            data-testid="profile-stat-scope"
            className="text-xs font-bold text-ink-3 tabular-nums whitespace-nowrap"
            title={`집계 범위: ${profileBasisLabel}`}
          >
            {basisShort}
          </p>
          {rankInfo && (
            <span
              data-testid="profile-rank-pos"
              className="text-[13px] sm:text-sm font-extrabold text-gold-soft tabular-nums whitespace-nowrap leading-none"
              title={rankTitle}
            >
              {profileRankPositionText(rankInfo)}
            </span>
          )}
        </div>
        {isBatter ? (
          <>
            {/* 핵심 3타일 — OPS(골드 보더·가장 강조) | 타율 | 출루율 */}
            <div className="mt-1 grid grid-cols-3 gap-2 tabular-nums">
              <div
                data-testid="profile-tile-primary"
                className="rounded-xl border border-gold/50 bg-gradient-to-b from-gold/[0.14] to-gold/[0.05] px-2 py-1.5 text-center min-w-0 shadow-[0_0_18px_rgba(229,184,75,0.12)]"
              >
                <p className="text-[11px] sm:text-xs font-bold text-gold-soft/90 leading-none">OPS</p>
                <p
                  data-testid="profile-hero-ops"
                  className="mt-1 text-[26px] sm:text-[32px] font-black font-mono text-gold-soft leading-none whitespace-nowrap"
                >
                  {stats.ops != null ? Number(stats.ops).toFixed(3) : "—"}
                </p>
              </div>
              <div className="rounded-xl border border-line/70 bg-card-2/60 px-2 py-1.5 text-center min-w-0">
                <p className="text-[11px] sm:text-xs font-semibold text-ink-2 leading-none">타율</p>
                <p className="mt-1 text-[24px] sm:text-[30px] font-extrabold font-mono text-white leading-none whitespace-nowrap">
                  {stats.avg != null ? formatRate(Number(stats.avg)) : "—"}
                </p>
              </div>
              <div className="rounded-xl border border-line/70 bg-card-2/60 px-2 py-1.5 text-center min-w-0">
                <p className="text-[11px] sm:text-xs font-semibold text-ink-2 leading-none">출루율</p>
                <p className="mt-1 text-[24px] sm:text-[30px] font-extrabold font-mono text-white leading-none whitespace-nowrap">
                  {stats.obp != null ? formatRate(Number(stats.obp)) : "—"}
                </p>
              </div>
            </div>

            {/* OPS 순위 프로그레스 바 — 바로 위 순위까지 거리 (1위면 2위와 차이) */}
            {rankProgress}

            {/* 4열×2행 카운팅 그리드 — 안타 | 타점 | 홈런 | 도루 / 득점 | 볼넷 | 삼진 | 볼삼비 */}
            <div
              data-testid="profile-count-grid"
              className="mt-1 grid grid-cols-4 gap-px rounded-xl border border-line/70 bg-line/60 overflow-hidden tabular-nums"
            >
              {[
                ["안타", stats.h],
                ["타점", stats.rbi],
                ["홈런", stats.hr],
                ["도루", stats.sb],
                ["득점", stats.r],
                ["볼넷", stats.bb],
                ["삼진", stats.so],
                ["볼삼비", stats.bbk != null ? Number(stats.bbk).toFixed(2) : null]
              ].map(([label, value]) => (
                <div
                  key={String(label)}
                  data-testid={`profile-count-${label}`}
                  className="bg-card-2/60 min-w-0 px-1 py-1 text-center"
                >
                  <p className="text-[11px] sm:text-xs font-semibold text-ink-3 leading-none whitespace-nowrap text-center">{label}</p>
                  <p className="mt-1 text-[16px] sm:text-xl font-extrabold font-mono text-white leading-none whitespace-nowrap text-center">
                    {value ?? "—"}
                  </p>
                </div>
              ))}
            </div>

            {/* 보조 줄 — 타석 · 타수 · 총루타 · 장타율 (+ 홈런이 있을 때만 장외홈런 · G홈런) */}
            <p className="mt-1 text-[11.5px] sm:text-[13px] text-ink-3 tabular-nums flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
              <span className="whitespace-nowrap">
                타석 <span className="font-bold text-ink-2">{stats.pa}</span>
              </span>
              <Dot />
              <span className="whitespace-nowrap">
                타수 <span className="font-bold text-ink-2">{stats.ab}</span>
              </span>
              <Dot />
              <span className="whitespace-nowrap">
                총루타 <span className="font-bold text-ink-2">{stats.tb}</span>
              </span>
              {stats.slg != null && (
                <>
                  <Dot />
                  <span className="whitespace-nowrap">
                    장타율 <span className="font-bold text-ink-2">{formatRate(Number(stats.slg))}</span>
                  </span>
                </>
              )}
              {(stats.hrOtf != null || stats.hrG != null) && stats.hr > 0 && (
                <>
                  <Dot />
                  <span className="whitespace-nowrap">
                    <span className="text-rose-300 font-bold">장외홈런</span>{" "}
                    <span className="font-extrabold text-rose-100">{stats.hrOtf ?? 0}</span>
                  </span>
                  <Dot />
                  <span className="whitespace-nowrap">
                    <span className="text-teal-300 font-bold">G홈런</span>{" "}
                    <span className="font-extrabold text-teal-100">{stats.hrG ?? 0}</span>
                  </span>
                  {stats.hrUnclassified > 0 && (
                    <>
                      <Dot />
                      <span className="whitespace-nowrap">
                        미분류 <span className="font-bold text-ink-2">{stats.hrUnclassified}</span>
                      </span>
                    </>
                  )}
                </>
              )}
            </p>
          </>
        ) : (
          <>
            {/* 핵심 3타일 — ERA(골드 보더·가장 강조) | WHIP | 이닝 */}
            <div className="mt-1 grid grid-cols-3 gap-2 tabular-nums">
              <div
                data-testid="profile-tile-primary"
                className="rounded-xl border border-gold/50 bg-gradient-to-b from-gold/[0.14] to-gold/[0.05] px-2 py-1.5 text-center min-w-0 shadow-[0_0_18px_rgba(229,184,75,0.12)]"
              >
                <p className="text-[11px] sm:text-xs font-bold text-gold-soft/90 leading-none whitespace-nowrap">
                  ERA <span className="font-medium text-gold-soft/70">({eraBasis}이닝)</span>
                </p>
                <p
                  data-testid="profile-hero-era"
                  className="mt-1 text-[26px] sm:text-[32px] font-black font-mono text-gold-soft leading-none whitespace-nowrap"
                >
                  {stats.eraSafe != null ? Number(stats.eraSafe).toFixed(2) : "—"}
                </p>
              </div>
              <div className="rounded-xl border border-line/70 bg-card-2/60 px-2 py-1.5 text-center min-w-0">
                <p className="text-[11px] sm:text-xs font-semibold text-ink-2 leading-none whitespace-nowrap">WHIP</p>
                <p className="mt-1 text-[24px] sm:text-[30px] font-extrabold font-mono text-white leading-none whitespace-nowrap">
                  {stats.whipSafe != null ? Number(stats.whipSafe).toFixed(2) : "—"}
                </p>
              </div>
              <div className="rounded-xl border border-line/70 bg-card-2/60 px-2 py-1.5 text-center min-w-0">
                <p className="text-[11px] sm:text-xs font-semibold text-ink-2 leading-none whitespace-nowrap">이닝</p>
                <p className="mt-1 text-[24px] sm:text-[30px] font-extrabold font-mono text-white leading-none whitespace-nowrap">
                  {stats.ipDisplay ?? "—"}
                </p>
              </div>
            </div>

            {/* ERA 순위 프로그레스 바 — 낮을수록 상위, 바로 위 순위까지 거리 */}
            {rankProgress}

            {/* 4열×2행 카운팅 그리드 — 승 | 패 | 세이브 | 탈삼진 / 피안타 | 피홈런 | 볼넷 | 홀드 */}
            <div
              data-testid="profile-count-grid"
              className="mt-1 grid grid-cols-4 gap-px rounded-xl border border-line/70 bg-line/60 overflow-hidden tabular-nums"
            >
              {[
                ["승", stats.w],
                ["패", stats.l],
                ["세이브", stats.sv],
                ["탈삼진", stats.so],
                ["피안타", stats.h],
                ["피홈런", stats.hr],
                ["볼넷", stats.bb],
                ["홀드", stats.hld]
              ].map(([label, value]) => (
                <div
                  key={String(label)}
                  data-testid={`profile-count-${label}`}
                  className="bg-card-2/60 min-w-0 px-1 py-1 text-center"
                >
                  <p className="text-[11px] sm:text-xs font-semibold text-ink-3 leading-none whitespace-nowrap text-center">{label}</p>
                  <p className="mt-1 text-[16px] sm:text-xl font-extrabold font-mono text-white leading-none whitespace-nowrap text-center">
                    {value ?? "—"}
                  </p>
                </div>
              ))}
            </div>

            {/* 보조 줄 — K/9 · K/BB · FIP */}
            <p className="mt-1 text-[11.5px] sm:text-[13px] text-ink-3 tabular-nums flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
              <span className="whitespace-nowrap">
                K/9 <span className="font-bold text-ink-2">{stats.k9Safe != null ? Number(stats.k9Safe).toFixed(1) : "—"}</span>
              </span>
              <Dot />
              <span className="whitespace-nowrap">
                K/BB <span className="font-bold text-ink-2">{stats.kbbSafe != null ? Number(stats.kbbSafe).toFixed(2) : "—"}</span>
              </span>
              {stats.fip != null && (
                <>
                  <Dot />
                  <span className="whitespace-nowrap">
                    FIP({eraBasis}이닝) <span className="font-bold text-ink-2">{Number(stats.fip).toFixed(2)}</span>
                  </span>
                </>
              )}
            </p>
          </>
        )}
      </div>

      {/* ③ 순위 배지 — 시즌 타이틀(왕/2위)이 있을 때만. 항목마다 독립 배지(pill)로 분리해
          빗나란 글자가 하나의 긴 막대처럼 붙어 보이지 않게 한다 (gap-1.5). */}
      {hasGymBadges && gymStatus && (
        <div
          data-testid="profile-rank-banner"
          className="mt-2 rounded-xl bg-gold/[0.08] border border-gold/25 px-2.5 py-1.5"
        >
          <div className="flex flex-wrap items-center gap-1.5 tabular-nums">
            {gymScopeNote && (
              <span className="text-[11px] font-bold text-ink-3 whitespace-nowrap">{gymScopeNote}</span>
            )}
            {gymStatus.crowns.map((c) => (
              <span
                key={c.gymId}
                data-testid="profile-crown-badge"
                title={`${c.leagueName} ${c.title}${c.isTie ? " · 공동 1위" : ""} · ${c.historyLine}`}
                className="inline-flex items-center px-2 py-0.5 rounded-full bg-gold/15 border border-gold/40 text-[11px] sm:text-xs font-extrabold text-gold-soft whitespace-nowrap leading-snug"
              >
                👑 {crownBadgeText(c)}
              </span>
            ))}
            {gymStatus.challenges.map((c) => (
              <span
                key={c.gymId}
                data-testid="profile-challenge-badge"
                title={`${c.leagueName} ${c.title} 2위 · 격차 ${c.gapDisplay}`}
                className="inline-flex items-center px-2 py-0.5 rounded-full bg-card-2/80 border border-line text-[11px] sm:text-xs font-semibold text-slate-200 whitespace-nowrap leading-snug"
              >
                {c.leagueName} {c.title} 2위{" "}
                <span className="font-mono text-ink-3">({c.gapDisplay})</span>
              </span>
            ))}
          </div>
        </div>
      )}

      {/* ④ 업적 — 라벨 + 기존 컬러감을 살린 칩 1줄(기본 접힘) · `더보기`를 누르면 flex-wrap 으로 모두 펼침 */}
      {achievementChips.length > 0 && (
        <div className="mt-2">
          <div className="flex items-center justify-between gap-2">
            <p className="flex items-center gap-1 text-[11px] sm:text-xs font-bold text-ink-3 whitespace-nowrap">
              <Award className="w-3.5 h-3.5 text-sky-300" aria-hidden="true" /> 업적
              {titleAwards.length > 0 && (
                <span className="inline-flex items-center gap-1 font-semibold text-amber-200/90">
                  · <Trophy className="w-3 h-3" aria-hidden="true" /> 타이틀 {titleAwards.length}개
                </span>
              )}
            </p>
            {achievementChips.length > 3 && (
              <button
                type="button"
                data-testid="profile-achievement-toggle"
                aria-expanded={achvExpanded}
                onClick={() => setAchvExpanded((v) => !v)}
                className="inline-flex items-center gap-0.5 h-6 px-2 rounded-full bg-card-2/80 border border-line text-[11px] font-bold text-slate-200 hover:text-white whitespace-nowrap shrink-0 transition-colors"
              >
                {achvExpanded ? '접기' : `전체 ${achievementChips.length}개 보기`}
                <ChevronDown
                  className={`w-3 h-3 transition-transform ${achvExpanded ? 'rotate-180' : ''}`}
                  aria-hidden="true"
                />
              </button>
            )}
          </div>
          <div className="relative mt-1">
            <div
              data-testid="profile-achievement-strip"
              data-expanded={achvExpanded ? 'true' : 'false'}
              className={`flex items-center gap-1.5 sm:gap-2 ${
                achvExpanded
                  ? 'flex-wrap'
                  : 'overflow-x-auto pb-0.5 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden'
              }`}
              style={
                !achvExpanded && achievementChips.length > 3
                  ? { maskImage: 'linear-gradient(to right, black 86%, transparent 100%)', WebkitMaskImage: 'linear-gradient(to right, black 86%, transparent 100%)' }
                  : undefined
              }
            >
              {achievementChips.map((chip) => (
                <span
                  key={chip.key}
                  data-testid="profile-achievement-chip"
                  title={chip.desc}
                  className={`inline-flex shrink-0 items-center px-2.5 py-0.5 rounded-full border text-[11.5px] font-bold whitespace-nowrap leading-snug ${badgeTone(chip.tone)}`}
                >
                  {chip.label}
                </span>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ⑤ (히어로 액션 버튼은 2026-12-31 시안 반영으로 제거 — 1:1 비교는 `···` 더보기 메뉴에 있다) */}
    </section>
  );
}
