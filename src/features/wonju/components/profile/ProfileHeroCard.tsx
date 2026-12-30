import { useState } from "react";
import { Award, ChevronDown, ChevronUp, Trophy } from "lucide-react";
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
  // 색은 네이비·웜화이트·골드만 — 업적 칩은 테두리만, 대표 업적(amber)만 골드 아웃라인
  return tone === "amber"
    ? "border-gold/60 text-gold-soft"
    : "border-line text-ink-2";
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
  const [badgesOpen, setBadgesOpen] = useState(false);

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
  const posLine = [mainPosShort, subPosShort].filter(Boolean).join("·");

  const years = profileData.uniqueYears || [];
  const arch = computeArchetype(selectedPlayer.type, profileData.activeStats);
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
  const stats = profileData.activeStats || {};
  const hasRankBanner =
    Boolean(rivalInfo?.rival) ||
    Boolean(gymStatus && (gymStatus.crowns.length > 0 || gymStatus.challenges.length > 0));
  const achievementChips = [
    ...titleAwards.map((aw, idx) => ({
      key: `title-${aw.year}-${aw.competition}-${aw.label}-${idx}`,
      label: `${aw.year} ${aw.competition} ${aw.label} 1위`,
      tone: "amber",
      desc: undefined as string | undefined,
    })),
    ...playerBadges.map((b) => ({ key: b.id, label: b.label, tone: b.tone, desc: b.desc })),
  ];
  const visibleChips = badgesOpen ? achievementChips : achievementChips.slice(0, 4);

  return (
    <section className={`dex-card-${profileData.tier} border rounded-2xl p-5`}>
      {/* ① 정체성 한 덩어리 — 오버라인(팀·번호·역할) / 이름 / 메타 2줄, 티어는 우측 고정 */}
      <div className="flex items-start gap-4 min-w-0">
        <div className="min-w-0 flex-1">
          <p className="text-xs font-extrabold tracking-wide text-gold-soft truncate">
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
            {selectedPlayer.backNumber != null ? `${selectedPlayer.backNumber}번 ` : ""}
            {selectedPlayer.type === "BATTER" ? "타자" : "투수"}
          </p>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
            <h1 className="text-[32px] font-extrabold text-white tracking-tight leading-none">
              {selectedPlayer.name}
            </h1>
            <TierChangeBadge change={tierChange} />
          </div>
          <p className="mt-2 text-[13px] leading-snug text-ink-2 [word-break:keep-all]">
            {divisionLabel}
            {posLine && (
              <>
                {" · "}
                <span title={`주포지션 ${boxMeta.mainPos}${boxMeta.subPos ? ` · ${boxMeta.subPos}` : ""}`}>
                  {posLine}
                </span>
              </>
            )}
            {boxMeta?.mainSlot && <> · <span className="whitespace-nowrap">{boxMeta.mainSlot}</span></>}
            {tr?.hand && <> · {tr.hand}</>}
            {boxMeta?.isTwoWay && <> · 투타 겸업</>}
          </p>
          <p className="mt-0.5 text-[13px] leading-snug text-ink-3 [word-break:keep-all]">
            <span className="whitespace-nowrap">활동 {years.length}시즌({years[years.length - 1]}–{years[0]})</span> · <span className="whitespace-nowrap">{arch.label}</span>
            {boxMeta && boxMeta.mvpCount > 0 && (
              <span title={`경기 MVP ${boxMeta.mvpCount}회`}> · MVP {boxMeta.mvpCount}회</span>
            )}
          </p>
        </div>

        {/* 티어 배지 우측 고정 + 점수 + 스카우팅 */}
        <div className="shrink-0 flex flex-col items-end gap-1 text-right">
          <span className="inline-flex w-14 h-10 items-center justify-center [&>*]:w-full [&>*]:h-full [&>*]:justify-center">
            <TierBadge
              tier={profileData.tier}
              size="lg"
              type={selectedPlayer.type === "PITCHER" ? "PITCHER" : "BATTER"}
            />
          </span>
          {ranked && (
            <>
              <span
                className="text-xl font-bold font-mono text-gold-soft tabular-nums leading-none"
                title={scoreTip}
              >
                {profileData.tierScore}
              </span>
              <span className="inline-flex items-center gap-1 text-[11px] text-ink-3 tabular-nums whitespace-nowrap">
                티어 · 스카우팅 {profileData.scout2080}/80
                <HelpTip
                  text={`${scoreTip} · 티어 점수는 0~100점입니다.`}
                  label="티어 점수 설명"
                  align="right"
                />
              </span>
            </>
          )}
        </div>
      </div>

      {/* ② 핵심 스탯 스트립 — 범위 표기는 맨 위 1줄만 */}
      <div className="mt-4 border-t border-line/70 pt-4">
        <p className="text-xs font-bold text-ink-3" title={`집계 범위: ${profileBasisLabel}`}>
          {basisShort}
        </p>
        {isBatterHero ? (
          <>
            <div className="mt-2 grid grid-cols-[1.35fr_1fr_1fr] gap-2 tabular-nums">
              <div className="min-w-0">
                <p className="text-xs text-ink-3">OPS</p>
                <p className="text-[34px] sm:text-4xl font-bold font-mono text-gold-soft leading-none mt-1 whitespace-nowrap">
                  {stats.ops != null ? Number(stats.ops).toFixed(3) : "—"}
                </p>
              </div>
              <div className="min-w-0">
                <p className="text-xs text-ink-3">타율</p>
                <p className="text-2xl font-bold font-mono text-white leading-none mt-2.5 whitespace-nowrap">
                  {stats.avg != null ? formatRate(Number(stats.avg)) : "—"}
                </p>
              </div>
              <div className="min-w-0">
                <p className="text-xs text-ink-3">출루율</p>
                <p className="text-2xl font-bold font-mono text-white leading-none mt-2.5 whitespace-nowrap">
                  {stats.obp != null ? formatRate(Number(stats.obp)) : "—"}
                </p>
              </div>
            </div>
            <p className="mt-3 text-[15px] font-semibold text-white tabular-nums">
              홈런 {stats.hr ?? "—"} · 타점 {stats.rbi ?? "—"} · 총루타 {stats.tb ?? "—"} ·
              볼삼비 {stats.bbk != null ? Number(stats.bbk).toFixed(2) : "—"}
              {stats.slg != null && <> · 장타율 {formatRate(Number(stats.slg))}</>}
              {stats.h != null && <> · 안타 {stats.h}</>}
            </p>
            {(stats.hrOtf != null || stats.hrG != null) && stats.hr > 0 && (
              <p className="mt-1 text-[13px] text-ink-3 tabular-nums">
                장외 {stats.hrOtf ?? 0} · G홈 {stats.hrG ?? 0}
                {stats.hrUnclassified > 0 && <> · 미분류 {stats.hrUnclassified}</>}
              </p>
            )}
          </>
        ) : (
          <>
            <div className="mt-2 grid grid-cols-[1.35fr_1fr_1fr] gap-2 tabular-nums">
              <div className="min-w-0">
                <p className="text-xs text-ink-3">평균자책 ({eraBasis}이닝)</p>
                <p className="text-[34px] sm:text-4xl font-bold font-mono text-gold-soft leading-none mt-1 whitespace-nowrap">
                  {stats.eraSafe != null ? Number(stats.eraSafe).toFixed(2) : "—"}
                </p>
              </div>
              <div className="min-w-0">
                <p className="text-xs text-ink-3">WHIP</p>
                <p className="text-2xl font-bold font-mono text-white leading-none mt-2.5 whitespace-nowrap">
                  {stats.whipSafe != null ? Number(stats.whipSafe).toFixed(2) : "—"}
                </p>
              </div>
              <div className="min-w-0">
                <p className="text-xs text-ink-3">소화 이닝</p>
                <p className="text-2xl font-bold font-mono text-white leading-none mt-2.5 whitespace-nowrap">
                  {stats.ipDisplay ?? "—"}
                </p>
              </div>
            </div>
            <p className="mt-3 text-[15px] font-semibold text-white tabular-nums">
              {stats.w ?? "—"}승 {stats.l ?? "—"}패 {stats.sv ?? "—"}세이브 · 탈삼진{" "}
              {stats.so ?? "—"}
              {stats.fip != null && (
                <>
                  {" "}
                  · FIP({eraBasis}이닝) {Number(stats.fip).toFixed(2)}
                </>
              )}
              {stats.k9Safe != null && <> · K/9 {Number(stats.k9Safe).toFixed(1)}</>}
            </p>
          </>
        )}
      </div>

      {/* ③ 순위 배너 — 순위·타이틀을 골드 틴트 한 덩어리로 */}
      {hasRankBanner && (
        <div className="mt-4 rounded-2xl bg-gold/10 border border-gold/25 px-4 py-3">
          {rivalInfo?.rival && (
            <p className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 tabular-nums">
              <span className="text-[15px] font-extrabold text-gold-soft">
                {rivalInfo.season} {rivalInfo.league.replace(/리그$/, "")}{" "}
                {selectedPlayer.type === "PITCHER" ? "투수" : "타자"} {rivalInfo.rank}위 ·{" "}
                {rivalInfo.metricLabel} {rivalInfo.myMetric}
              </span>
              <span className="text-[13px] text-ink-2">
                {rivalInfo.rival.rank}위 {rivalInfo.rival.name} {rivalInfo.rival.metric}
              </span>
            </p>
          )}
          {gymStatus && (gymStatus.crowns.length > 0 || gymStatus.challenges.length > 0) && (
            <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] leading-snug text-ink-2">
              {gymScopeNote && <span className="font-bold text-ink-3">{gymScopeNote}</span>}
              {gymStatus.crowns.map((c) => (
                <span
                  key={c.gymId}
                  title={`${c.leagueName} ${c.title}${c.isTie ? " · 공동 1위" : ""} · ${c.historyLine}`}
                  className="font-extrabold text-gold-soft"
                >
                  👑 {crownBadgeText(c)}
                </span>
              ))}
              {gymStatus.challenges.map((c) => (
                <span
                  key={c.gymId}
                  title={`${c.leagueName} ${c.title} 2위 · 격차 ${c.gapDisplay}`}
                >
                  {c.leagueName} {c.title} 2위{" "}
                  <span className="font-mono text-ink-3 tabular-nums">({c.gapDisplay})</span>
                </span>
              ))}
            </p>
          )}
        </div>
      )}

      {/* ④ 업적 — 라벨 + 칩 가로 스크롤 1줄 (이전 팀은 더보기 메뉴로 이동) */}
      {achievementChips.length > 0 && (
        <div className="mt-4">
          <p className="inline-flex items-center gap-1 text-xs font-bold text-ink-3">
            <Award className="w-3.5 h-3.5" aria-hidden="true" /> 업적
            {titleAwards.length > 0 && (
              <span className="inline-flex items-center gap-0.5 font-semibold">
                · <Trophy className="w-3.5 h-3.5" aria-hidden="true" /> 타이틀{" "}
                {titleAwards.length}개
              </span>
            )}
          </p>
          <div className="mt-2 flex items-center gap-1.5 overflow-x-auto pb-1 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {visibleChips.map((chip) => (
              <span
                key={chip.key}
                title={chip.desc}
                className={`inline-flex shrink-0 items-center px-2.5 py-1 rounded-full border text-[11px] font-bold whitespace-nowrap leading-snug ${badgeTone(chip.tone)}`}
              >
                {chip.label}
              </span>
            ))}
            {achievementChips.length > 4 && (
              <button
                type="button"
                onClick={() => setBadgesOpen((v) => !v)}
                aria-expanded={badgesOpen}
                className="inline-flex shrink-0 items-center gap-0.5 px-2 py-1 rounded-full border border-line text-[11px] font-bold text-ink-2 hover:text-white"
              >
                {badgesOpen ? "접기" : `+${achievementChips.length - 4}`}
                {badgesOpen ? (
                  <ChevronUp className="w-3 h-3" />
                ) : (
                  <ChevronDown className="w-3 h-3" />
                )}
              </button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
