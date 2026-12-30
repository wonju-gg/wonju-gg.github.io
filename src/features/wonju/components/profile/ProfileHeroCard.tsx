import { useState } from "react";
import { Award, ChevronDown, ChevronUp, Swords, Trophy } from "lucide-react";
import {
  TIER_META,
  computeArchetype,
  type TierGrade,
  formatRate,
} from "../../domain";
import { HelpTip, TeamBadge, TierBadge } from "../Shared";
import { TierChangeBadge } from "../TierChangeBadge";
import type { TierChange } from "../../tierSnapshot";
import {
  crownBadgeText,
  type GymChallengeBadge,
  type GymCrownBadge,
} from "../../gymLeaders";

/** 프로필 라이벌 자동 추천 정보 (useWonjuPage.profileRivalInfo) */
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
  showAllBadges: boolean;
  setShowAllBadges: (v: boolean) => void;
  openTeamView: (team: string, year?: string) => void;
  eraBasis: number;
  /** 라이벌 자동 추천 (같은 리그·포지션·최신 시즌 기본 정렬 기준) */
  rivalInfo?: ProfileRivalInfo | null;
  /** 라이벌 원탭 1:1 비교 이동 */
  onOpenRival?: (rivalId: string) => void;
  /** 직전 티어 스냅샷 대비 변동 (변동 없으면 null → 배지 미표시) */
  tierChange?: TierChange | null;
};

const Dot = () => <span className="text-ink-3/80 select-none">·</span>;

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
 * 히어로 도감 카드(다이어트 버전)
 * - 헤더 2줄 고정: 등번호 + 이름 + 티어 배지 / 티어 점수 · 스카우팅
 * - 핵심 메타는 `·` 구분 텍스트로 압축
 * - 소속 이력 · 타이틀 · 도감 업적은 기본 1줄 접힘 → 탭하면 전체 펼침(데이터 손실 0)
 * - 4개 핵심 수치 타일은 항상 노출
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
  rivalInfo = null,
  onOpenRival,
  tierChange = null,
}: ProfileHeroCardProps) {
  const [teamsOpen, setTeamsOpen] = useState(false);
  const [titlesOpen, setTitlesOpen] = useState(false);
  const [badgesOpen, setBadgesOpen] = useState(false);

  const tr = traitsMap?.players?.[selectedPlayer.id];
  const teams: string[] = profileData.uniqueTeams || [];
  // 선택 기간(시즌)의 주 소속 기록이 있으면 그 시즌의 소속팀·리그를 먼저 보여준다.
  // (이적·복수 리그 선수가 과거 시즌을 볼 때 최신 시즌 팀이 표시되지 않도록)
  const primaryRecord = periodRecord || selectedPlayer.seasons?.[0] || null;
  const primaryTeam = String(primaryRecord?.team || teams[0] || "");
  const otherTeams = teams.filter((t) => t !== primaryTeam);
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
  const posLine = [mainPosShort, subPosShort].filter(Boolean).join("·");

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
  // 랭킹 홈의 '공식' 표기(예: 2026 북원 공식)는 히어로 칸에서 짧게 '2026 북원'으로,
  // 합산 범위(예: 2026 북원+영서 합산)는 어느 리그를 합친 것인지 그대로 보여 준다.
  const basisShort = rawBasis.includes("합산") ? rawBasis : rawBasis.replace(" 공식", "");
  const scoreTip = `${tierDesc} · 티어 점수(W-Score) ${profileData.tierScore}점 · 스카우팅 ${profileData.scout2080}/80 · 표본 반영률(신뢰도) ${profileData.reliability}% · 티어 기준 ${tierBasisLabel}`;

  // PC(lg+) 히어로 우측 핵심 요약 미니 3칸 — 이미 계산된 값만 그대로 출력한다 (계산식 변경 0).
  // 2026-12-26: 아래 4타일(OPS · 타율 · 홈런/타점/총루타 · 출루율/볼삼비)과 왼쪽 '티어 N' 칩에
  // 이미 보이는 지표는 겹치지 않게 빼고, 히어로 어디에도 없는 핵심 값만 고른다.
  // · 타자: 티어 점수 / 장타율(SLG) / 안타  · 투수: 티어 점수 / 수비무관 자책(FIP7) / 9이닝 삼진(K/9)
  // 2026-12-27: 우측 3칸 안에서 티어 점수(주 소속 리그 공식)와 장타율·안타(북원+영서 합산)의
  // 집계 범위가 섞여 보이지 않도록 타일마다 기준 라벨을 붙인다 (좌측 4타일의 기준 라벨과 같은 방식).
  const isBatterHero = selectedPlayer.type === 'BATTER';
  const heroStats = profileData.activeStats || {};
  const ranked = profileData.tier !== 'UNRANKED';
  const tierScope = tierBasisLabel || '';
  const statScope = profileBasisLabel || '';
  const heroSummary: { label: string; value: string; sub: string; basis: string; tone?: string }[] = isBatterHero
    ? [
        {
          label: '티어 점수',
          value: ranked ? String(profileData.tierScore) : '—',
          sub: 'W-Score · 50이 평균',
          basis: tierScope,
          tone: 'text-gold-soft'
        },
        {
          label: '장타율 (SLG)',
          value: heroStats.slg != null ? formatRate(Number(heroStats.slg)) : '—',
          sub: '총루타 ÷ 타수 · 장타력',
          basis: statScope,
          tone: 'text-white'
        },
        {
          label: '안타',
          value: heroStats.h != null ? String(heroStats.h) : '—',
          sub: '1루타~홈런 모두 합친 안타 수',
          basis: statScope,
          tone: 'text-white'
        }
      ]
    : [
        {
          label: '티어 점수',
          value: ranked ? String(profileData.tierScore) : '—',
          sub: 'W-Score · 50이 평균',
          basis: tierScope,
          tone: 'text-gold-soft'
        },
        {
          label: `FIP (${eraBasis}이닝)`,
          value: heroStats.fip != null ? Number(heroStats.fip).toFixed(2) : '—',
          sub: '수비무관 자책 · 낮을수록 좋아요',
          basis: statScope,
          tone: 'text-white'
        },
        {
          label: '9이닝 삼진',
          value: heroStats.k9Safe != null ? Number(heroStats.k9Safe).toFixed(1) : '—',
          sub: 'K/9 · 높을수록 좋아요',
          basis: statScope,
          tone: 'text-white'
        }
      ];

  return (
    <section
      className={`dex-card-${profileData.tier} border rounded-2xl px-3.5 py-2.5 sm:p-5`}
    >
      {/* 헤더: 등번호 + 이름 + 티어 배지 / 티어 점수 */}
      <div className="flex items-start gap-2.5 sm:gap-4 min-w-0">
        <div className="w-12 h-12 sm:w-16 sm:h-16 rounded-xl bg-card-2/80 border border-line flex flex-col items-center justify-center shrink-0">
          <span className="text-lg sm:text-2xl font-black text-white leading-none">
            {selectedPlayer.backNumber != null
              ? selectedPlayer.backNumber
              : '—'}
          </span>
          <span className="text-[10px] sm:text-[11px] font-extrabold text-brand-soft mt-0.5 leading-none">
            {selectedPlayer.type === "BATTER" ? "타자" : "투수"}
          </span>
        </div>

        <div className="min-w-0 flex-1">
          {/* 이름 · 팀 · 티어가 프로필에서 가장 먼저 보인다 */}
          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
            <h1 className="text-2xl sm:text-3xl font-bold text-white tracking-tight leading-none">
              {selectedPlayer.name}
            </h1>
            <TierBadge tier={profileData.tier} size="lg" type={selectedPlayer.type === "PITCHER" ? "PITCHER" : "BATTER"} />
            <TierChangeBadge change={tierChange} />
            {primaryTeam && (
              <button
                type="button"
                onClick={() => openTeamView(primaryTeam)}
                className="inline-flex items-center min-w-0 hover:opacity-85 transition-opacity"
                title={`${primaryTeam} 팀 전력·로스터 보기`}
              >
                <TeamBadge team={primaryTeam} />
              </button>
            )}
          </div>

          {profileData.tier !== "UNRANKED" && (
            <div className="mt-1 sm:mt-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-1">
              <span
                className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs font-mono font-semibold text-gold-soft bg-card-2/80 px-2.5 py-1 rounded-lg sm:rounded-full border border-gold/25"
                title={scoreTip}
              >
                <span className="whitespace-nowrap">
                  티어 {profileData.tierScore}
                </span>
                <span className="text-ink-3">·</span>
                <span className="text-brand-soft whitespace-nowrap">
                  스카우팅 {profileData.scout2080}/80
                </span>
              </span>
              <HelpTip
                text={`${scoreTip} · 티어 점수는 0~100점입니다.`}
                label="티어 점수 설명"
                align="left"
              />
            </div>
          )}

          {/* 라이벌 자동 추천 — 같은 리그·같은 포지션 최신 시즌 기본 정렬에서 바로 위(1위면 바로 아래) 선수 */}
          {rivalInfo?.rival && onOpenRival && (
            <div className="mt-1 sm:mt-2 flex flex-wrap items-center gap-x-2 gap-y-1">
              <button
                type="button"
                data-testid="profile-rival-button"
                onClick={() => onOpenRival(rivalInfo.rival!.id)}
                aria-label={`라이벌 비교: ${rivalInfo.rival.name} 선수와 1:1 비교 열기`}
                className="inline-flex items-center gap-1.5 min-h-[36px] sm:min-h-[40px] px-3 rounded-xl bg-gold/10 hover:bg-gold/20 border border-gold/35 text-xs sm:text-sm font-bold text-gold-soft transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold/70"
              >
                <Swords className="w-4 h-4 text-gold shrink-0" aria-hidden="true" />
                <span className="whitespace-nowrap">라이벌 비교: {rivalInfo.rival.name} →</span>
              </button>
              <span className="text-[11px] leading-snug text-ink-3 tabular-nums">
                {rivalInfo.season} {rivalInfo.league.replace(/리그$/, '')} {selectedPlayer.type === 'PITCHER' ? '투수' : '타자'}{' '}
                {rivalInfo.rank}위 {rivalInfo.metricLabel} {rivalInfo.myMetric} · {rivalInfo.rival.rank}위 {rivalInfo.rival.metric}
              </span>
            </div>
          )}
        </div>

        {/* PC(lg+) 히어로 우측 절반 — 핵심 요약 미니 3칸 (기존 값만 그대로 표시 · 모바일은 숨김)
            flex-1 + max-w 로 늘려 가운데 빈 공간을 줄이고, 카드 안은 justify-between 으로 위·가운데·아래를 균형 배치 */}
        <div
          data-testid="profile-hero-summary"
          className="hidden lg:grid lg:grid-cols-3 gap-2 xl:gap-3 lg:flex-1 lg:max-w-[min(660px,calc(100%_-_528px))] min-w-0 self-stretch"
        >
          {heroSummary.map((item) => (
            <div
              key={item.label}
              className="rounded-xl bg-card-2/70 border border-line/70 px-3 py-3 min-w-0 flex flex-col justify-between gap-1"
            >
              <div className="flex items-baseline justify-between gap-1 min-w-0">
                <p className="text-[11px] font-semibold text-ink-3 leading-none truncate">{item.label}</p>
                {item.basis && (
                  <span
                    className="text-[10px] font-extrabold text-brand-soft whitespace-nowrap shrink-0"
                    title={`집계 범위: ${item.basis}`}
                  >
                    {item.basis}
                  </span>
                )}
              </div>
              <p className={`text-[28px] font-bold font-mono leading-none tracking-tight tabular-nums truncate ${item.tone || 'text-white'}`}>
                {item.value}
              </p>
              <p className="text-[10px] text-ink-3 leading-tight truncate">{item.sub}</p>
            </div>
          ))}
        </div>
      </div>

      {/* 👑 1위 · 2위 배지 — 최신 시즌 16개 타이틀 기준 (과거 시즌 조회에서는 숨김 · 통산에서는 기준 시즌 라벨 표시) */}
      {gymStatus && (gymStatus.crowns.length > 0 || gymStatus.challenges.length > 0) && (
        <div className="mt-1.5 sm:mt-2.5 flex flex-wrap items-center gap-1 sm:gap-1.5">
          {gymScopeNote && (
            <span className="text-[10.5px] font-bold text-ink-3 whitespace-nowrap">{gymScopeNote}</span>
          )}
          {gymStatus.crowns.map((c) => (
            <span
              key={c.gymId}
              title={`${c.leagueName} ${c.title}${c.isTie ? " · 공동 1위" : ""} · ${c.historyLine}`}
              className="inline-flex max-w-full items-center gap-1 rounded-full bg-gradient-to-r from-[#F3DA96] via-[#E5B84B] to-[#C49637] px-2 py-0.5 sm:px-2.5 sm:py-1 text-[11px] sm:text-xs font-extrabold leading-tight text-slate-950 ring-1 ring-white/25 shadow-[0_0_16px_rgba(229,184,75,0.4)]"
            >
              <span aria-hidden className="shrink-0">
                👑
              </span>
              <span className="min-w-0">{crownBadgeText(c)}</span>
            </span>
          ))}
          {gymStatus.challenges.map((c) => (
            <span
              key={c.gymId}
              title={`${c.leagueName} ${c.title} 2위 · 격차 ${c.gapDisplay}`}
              className="inline-flex max-w-full items-center gap-1 rounded-full border border-line/80 bg-card-2/85 px-2 py-0.5 sm:px-2.5 sm:py-1 text-[11px] font-bold leading-tight text-slate-200"
            >
              <span className="min-w-0">
                {c.leagueName} {c.title} 2위
              </span>
              <span className="shrink-0 font-mono text-[10.5px] font-semibold text-ink-3">
                ({c.gapDisplay})
              </span>
            </span>
          ))}
        </div>
      )}

      {/* 핵심 메타(1줄 flex-wrap): 리그·손·겸업·활동 시즌 · 스타일·주포지션·타순·MVP */}
      <div className="mt-1 sm:mt-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] leading-tight text-ink-2">
        <span className="font-bold text-teal-300 whitespace-nowrap">
          {divisionLabel}
        </span>
        {tr?.hand && (
          <>
            <Dot />
            <span className="whitespace-nowrap">{tr.hand}</span>
          </>
        )}
        {boxMeta?.isTwoWay && (
          <>
            <Dot />
            <span className="whitespace-nowrap text-violet-200 font-semibold">
              투타 겸업
            </span>
          </>
        )}
        <Dot />
        <span className="text-slate-300 font-semibold whitespace-nowrap">
          활동 {years.length}시즌({years[years.length - 1]}–{years[0]})
        </span>
        <Dot />
        <span
          className={`font-bold whitespace-nowrap ${archTextCls}`}
          title="선수 스타일"
        >
          {arch.label}
        </span>
        {posLine && (
          <span
            className="whitespace-nowrap"
            title={`주포지션 ${boxMeta.mainPos}${boxMeta.subPos ? ` · ${boxMeta.subPos}` : ""}`}
          >
            <span className="text-ink-3">주포지션 </span>
            <span className="font-semibold text-emerald-300">{posLine}</span>
          </span>
        )}
        {boxMeta?.mainSlot && (
          <>
            <Dot />
            <span className="font-semibold text-sky-200 whitespace-nowrap">
              {boxMeta.mainSlot}
            </span>
          </>
        )}
        {boxMeta && boxMeta.mvpCount > 0 && (
          <>
            <Dot />
            <span
              className="font-semibold text-amber-200 whitespace-nowrap"
              title={`경기 MVP ${boxMeta.mvpCount}회`}
            >
              MVP {boxMeta.mvpCount}회
            </span>
          </>
        )}
      </div>

      {/* 4개 핵심 수치 타일 */}
      <div className="mt-1.5 sm:mt-4 grid grid-cols-2 lg:grid-cols-4 gap-1.5 sm:gap-3">
        {selectedPlayer.type === "BATTER" ? (
          <>
            <div className="bg-card-2/70 border border-line/70 rounded-xl px-2.5 py-1.5 sm:p-4 min-w-0">
              <div className="flex flex-wrap items-baseline justify-between gap-x-1">
                <p className="text-xs font-medium text-ink-3 leading-tight">
                  출루+장타{" "}
                  <span className="text-ink-3/70 font-mono">OPS</span>
                </p>
                <span className="sm:hidden text-[11px] font-extrabold text-brand-soft whitespace-nowrap">
                  {basisShort}
                </span>
                <span className="hidden sm:inline text-[10px] font-extrabold text-brand-soft whitespace-nowrap">
                  {profileBasisLabel}
                </span>
              </div>
              <p className="text-2xl sm:text-[26px] font-bold font-mono text-white mt-0.5 sm:mt-1 tabular-nums leading-none">
                {profileData.activeStats.ops.toFixed(3)}
              </p>
            </div>
            <div className="bg-card-2/70 border border-line/70 rounded-xl px-2.5 py-1.5 sm:p-4 min-w-0">
              <div className="flex flex-wrap items-baseline justify-between gap-x-1">
                <p className="text-xs font-medium text-ink-3 leading-tight">
                  타율 (안타 확률)
                </p>
                <span className="sm:hidden text-[11px] font-extrabold text-brand-soft whitespace-nowrap">
                  {basisShort}
                </span>
                <span className="hidden sm:inline text-[10px] font-extrabold text-brand-soft whitespace-nowrap">
                  {profileBasisLabel}
                </span>
              </div>
              <p className="text-2xl sm:text-[26px] font-bold font-mono text-white mt-0.5 sm:mt-1 tabular-nums leading-none">
                {formatRate(profileData.activeStats.avg)}
              </p>
            </div>
            <div className="bg-card-2/70 border border-line/70 rounded-xl px-2.5 py-1.5 sm:p-4 min-w-0">
              <div className="flex flex-wrap items-baseline justify-between gap-x-1">
                <p className="text-xs font-medium text-ink-3 leading-tight">
                  홈런 / 타점 / 총루타
                </p>
                <span className="sm:hidden text-[11px] font-extrabold text-brand-soft whitespace-nowrap">
                  {basisShort}
                </span>
                <span className="hidden sm:inline text-[10px] font-extrabold text-brand-soft whitespace-nowrap">
                  {profileBasisLabel}
                </span>
              </div>
              <p className="text-2xl sm:text-[26px] font-bold font-mono text-white mt-0.5 sm:mt-1 tabular-nums flex flex-wrap items-baseline gap-x-1 leading-none">
                <span className="whitespace-nowrap">
                  {profileData.activeStats.hr}
                  <span className="text-xs text-ink-3 font-normal mx-0.5">
                    /
                  </span>
                  {profileData.activeStats.rbi}
                </span>
                <span className="text-[10.5px] sm:text-xs text-sky-300 font-semibold whitespace-nowrap">
                  ({profileData.activeStats.tb}루타)
                </span>
              </p>
              {(profileData.activeStats.hrOtf != null ||
                profileData.activeStats.hrG != null) &&
                profileData.activeStats.hr > 0 && (
                  <p className="text-[10px] sm:text-[11px] font-mono text-ink-3 mt-0.5 leading-tight">
                    <span className="text-rose-300 font-semibold">
                      장외 {profileData.activeStats.hrOtf ?? 0}
                    </span>
                    {" · "}
                    <span className="text-teal-300 font-semibold">
                      G홈 {profileData.activeStats.hrG ?? 0}
                    </span>
                    {profileData.activeStats.hrUnclassified > 0 && (
                      <span>
                        {" "}
                        · 미분류 {profileData.activeStats.hrUnclassified}
                      </span>
                    )}
                  </p>
                )}
            </div>
            <div className="bg-card-2/70 border border-line/70 rounded-xl px-2.5 py-1.5 sm:p-4 min-w-0">
              <div className="flex flex-wrap items-baseline justify-between gap-x-1">
                <p className="text-xs font-medium text-ink-3 leading-tight">
                  출루율 / 볼삼비
                </p>
                <span className="sm:hidden text-[11px] font-extrabold text-brand-soft whitespace-nowrap">
                  {basisShort}
                </span>
                <span className="hidden sm:inline text-[10px] font-extrabold text-brand-soft whitespace-nowrap">
                  {profileBasisLabel}
                </span>
              </div>
              <p className="text-2xl sm:text-[26px] font-bold font-mono text-white mt-0.5 sm:mt-1 tabular-nums flex flex-wrap items-baseline gap-x-1 leading-none">
                <span>{formatRate(profileData.activeStats.obp)}</span>
                <span className="text-[10.5px] sm:text-xs text-ink-2 font-normal whitespace-nowrap">
                  ({profileData.activeStats.bbk.toFixed(2)})
                </span>
              </p>
            </div>
          </>
        ) : (
          <>
            <div className="bg-card-2/70 border border-line/70 rounded-xl px-2.5 py-1.5 sm:p-4 min-w-0">
              <div className="flex flex-wrap items-baseline justify-between gap-x-1">
                <p className="text-xs font-medium text-ink-3 leading-tight">
                  평균자책 ({eraBasis}이닝)
                </p>
                <span className="sm:hidden text-[11px] font-extrabold text-brand-soft whitespace-nowrap">
                  {basisShort}
                </span>
                <span className="hidden sm:inline text-[10px] font-extrabold text-brand-soft whitespace-nowrap">
                  {profileBasisLabel}
                </span>
              </div>
              <p className="text-2xl sm:text-[26px] font-bold font-mono text-white mt-0.5 sm:mt-1 tabular-nums leading-none">
                {profileData.activeStats.eraSafe != null
                  ? profileData.activeStats.eraSafe.toFixed(2)
                  : "—"}
              </p>
            </div>
            <div className="bg-card-2/70 border border-line/70 rounded-xl px-2.5 py-1.5 sm:p-4 min-w-0">
              <div className="flex flex-wrap items-baseline justify-between gap-x-1">
                <p className="text-xs font-medium text-ink-3 leading-tight">
                  이닝당 주자{" "}
                  <span className="text-ink-3/70 font-mono">WHIP</span>
                </p>
                <span className="sm:hidden text-[11px] font-extrabold text-brand-soft whitespace-nowrap">
                  {basisShort}
                </span>
                <span className="hidden sm:inline text-[10px] font-extrabold text-brand-soft whitespace-nowrap">
                  {profileBasisLabel}
                </span>
              </div>
              <p className="text-2xl sm:text-[26px] font-bold font-mono text-white mt-0.5 sm:mt-1 tabular-nums leading-none">
                {profileData.activeStats.whipSafe != null
                  ? profileData.activeStats.whipSafe.toFixed(2)
                  : "—"}
              </p>
            </div>
            <div className="bg-card-2/70 border border-line/70 rounded-xl px-2.5 py-1.5 sm:p-4 min-w-0">
              <div className="flex flex-wrap items-baseline justify-between gap-x-1">
                <p className="text-xs font-medium text-ink-3 leading-tight">
                  승 - 패 - 세이브
                </p>
                <span className="sm:hidden text-[11px] font-extrabold text-brand-soft whitespace-nowrap">
                  {basisShort}
                </span>
                <span className="hidden sm:inline text-[10px] font-extrabold text-brand-soft whitespace-nowrap">
                  {profileBasisLabel}
                </span>
              </div>
              <p className="text-2xl sm:text-[26px] font-bold font-mono text-white mt-0.5 sm:mt-1 tabular-nums whitespace-nowrap leading-none">
                {profileData.activeStats.w}-{profileData.activeStats.l}-
                {profileData.activeStats.sv}
              </p>
            </div>
            <div className="bg-card-2/70 border border-line/70 rounded-xl px-2.5 py-1.5 sm:p-4 min-w-0">
              <div className="flex flex-wrap items-baseline justify-between gap-x-1">
                <p className="text-xs font-medium text-ink-3 leading-tight">
                  소화 이닝 / 탈삼진
                </p>
                <span className="sm:hidden text-[11px] font-extrabold text-brand-soft whitespace-nowrap">
                  {basisShort}
                </span>
                <span className="hidden sm:inline text-[10px] font-extrabold text-brand-soft whitespace-nowrap">
                  {profileBasisLabel}
                </span>
              </div>
              <p className="text-2xl sm:text-[26px] font-bold font-mono text-white mt-0.5 sm:mt-1 tabular-nums flex flex-wrap items-baseline gap-x-1 leading-none">
                <span>{profileData.activeStats.ipDisplay}</span>
                <span className="text-[10.5px] sm:text-xs text-ink-2 font-normal whitespace-nowrap">
                  ({profileData.activeStats.so}삼진)
                </span>
              </p>
            </div>
          </>
        )}
      </div>

      {/* 접이식 3종 — 기본은 한 줄(작은 화면에선 자연 줄바꿈), 탭하면 전체 펼침 (데이터 손실 0) */}
      <div className="mt-1 sm:mt-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[11px]">
        {/* 1) 소속 이력 */}
        <span className="inline-flex flex-wrap items-center gap-1 min-w-0 max-w-full">
          <span className="sr-only">소속 이력</span>
          {otherTeams.length > 0 && (
            <button
              type="button"
              onClick={() => setTeamsOpen((v) => !v)}
              aria-expanded={teamsOpen}
              className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-card-2 border border-line text-[10.5px] font-bold text-ink-2 hover:text-white"
            >
              이전 {otherTeams.length}팀
              {teamsOpen ? (
                <ChevronUp className="w-3 h-3" />
              ) : (
                <ChevronDown className="w-3 h-3" />
              )}
            </button>
          )}
          {teamsOpen &&
            otherTeams.map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => openTeamView(t)}
                className="inline-flex items-center gap-1 max-w-full hover:opacity-85 transition-opacity"
                title={`${t} 팀 전력·로스터 보기`}
              >
                <TeamBadge team={t} />
              </button>
            ))}
        </span>

        {/* 2) 타이틀 */}
        {titleAwards.length > 0 && (
          <span className="inline-flex flex-wrap items-center gap-1 min-w-0 max-w-full">
            <button
              type="button"
              onClick={() => setTitlesOpen((v) => !v)}
              aria-expanded={titlesOpen}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-amber-400/15 border border-amber-400/35 text-[11px] font-bold text-amber-200 leading-snug"
            >
              <Trophy className="w-3 h-3 shrink-0" />
              <span>타이틀 {titleAwards.length}개</span>
              {titlesOpen ? (
                <ChevronUp className="w-3 h-3" />
              ) : (
                <ChevronDown className="w-3 h-3" />
              )}
            </button>
            {titlesOpen &&
              titleAwards.map((aw, idx) => (
                <span
                  key={`${aw.year}-${aw.competition}-${aw.label}-${idx}`}
                  className="inline-flex flex-wrap items-center gap-x-1 px-2 py-0.5 rounded-lg sm:rounded-full bg-amber-400/15 border border-amber-400/35 text-[11px] font-bold text-amber-200 leading-snug"
                >
                  <span>
                    {aw.year} {aw.competition}
                  </span>
                  <span className="whitespace-nowrap">{aw.label} 1위</span>
                </span>
              ))}
          </span>
        )}

        {/* 3) 도감 업적 */}
        {playerBadges.length > 0 && (
          <span className="inline-flex flex-wrap items-center gap-1 min-w-0 max-w-full">
            <span className="text-sky-300 font-bold inline-flex items-center gap-1 shrink-0">
              <Award className="w-3 h-3" /> 업적
            </span>
            {(badgesOpen ? playerBadges : playerBadges.slice(0, 2)).map((b) => (
              <span
                key={b.id}
                title={b.desc}
                className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-bold whitespace-nowrap leading-snug ${badgeTone(b.tone)}`}
              >
                {b.label}
              </span>
            ))}
            {playerBadges.length > 2 && (
              <button
                type="button"
                onClick={() => setBadgesOpen((v) => !v)}
                aria-expanded={badgesOpen}
                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-card-2 border border-line text-[10.5px] font-bold text-sky-200"
              >
                {badgesOpen ? "접기" : `+${playerBadges.length - 2}`}
                {badgesOpen ? (
                  <ChevronUp className="w-3 h-3" />
                ) : (
                  <ChevronDown className="w-3 h-3" />
                )}
              </button>
            )}
          </span>
        )}
      </div>
    </section>
  );
}
