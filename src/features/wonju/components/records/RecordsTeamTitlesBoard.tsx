import { useEffect, useState } from 'react';
import { ChevronDown, Loader2, Shield, Trophy } from 'lucide-react';
import type { RecordFamily } from '../../records';
import { rowActivateProps } from '../Shared';
import { AccordionSection } from '../AccordionSection';
import type { GameMlInsightsData } from '../../math/mathData';
import { FAMILY_META } from './recordsMeta';

export type RecordsTeamTitlesBoardProps = {
  gameMl: GameMlInsightsData | null;
  /** game_ml_insights.json 지연 로드 중 여부 */
  loading?: boolean;
  /** 보드를 펼칠 때 호출 — game_ml_insights.json 온디맨드 로드 트리거 */
  onRequestLoad?: () => void;
};

/** 구단 수비 · 팀워크 타이틀 보드: 시즌 5관왕 스포트라이트 + 다관왕 명예의 전당 + 연도 매트릭스 — 기본 접힘 요약 스트립 */
export function RecordsTeamTitlesBoard({ gameMl, loading = false, onRequestLoad }: RecordsTeamTitlesBoardProps) {
  const [titleFamily, setTitleFamily] = useState<RecordFamily>('북원');
  const [titleShowAll, setTitleShowAll] = useState(false);
  const [titleSeason, setTitleSeason] = useState<number | null>(null);
  const [titleFilterTeam, setTitleFilterTeam] = useState<string | null>(null);
  const [boardOpen, setBoardOpen] = useState(false);

  const hasTitles = Boolean(gameMl?.errorAnalytics?.teamTitlesHall && gameMl.errorAnalytics.teamTitlesHall.length > 0);

  // 보드를 펼치면 그때 game_ml_insights.json 을 받는다 (기록실 기본 진입 시 0KB)
  useEffect(() => {
    if (boardOpen && !hasTitles) onRequestLoad?.();
  }, [boardOpen, hasTitles, onRequestLoad]);

  if (!hasTitles) {
    return (
      <AccordionSection
        title="구단 수비 · 팀워크 타이틀 보드"
        icon={<Trophy className="w-4 h-4 text-amber-400" />}
        summary="5대 구단 타이틀 · 다관왕 명예의 전당 · 실책 승률 민감도"
        open={boardOpen}
        onOpenChange={(next) => {
          setBoardOpen(next);
          if (next && !hasTitles) onRequestLoad?.();
        }}
        ariaLabel="구단 수비 · 팀워크 타이틀 보드"
        testId="team-titles-board"
        bodyClassName="px-3.5 sm:px-5 pt-3.5 pb-5 sm:pb-5"
      >
        <div
          role="status"
          data-testid="team-titles-board-status"
          className="flex items-center justify-center gap-2 py-4 text-xs text-ink-2"
        >
          {loading || !onRequestLoad ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin text-amber-300" aria-hidden="true" />
              구단 수비 · 팀워크 타이틀 보드를 불러오는 중…
            </>
          ) : (
            '구단 수비 · 팀워크 타이틀 보드를 불러오지 못했습니다. 잠시 후 다시 펼쳐 주세요.'
          )}
        </div>
      </AccordionSection>
    );
  }

          const ea = gameMl!.errorAnalytics!;
          const divKey = titleFamily === '영서' ? '영서' : '북원';
          const divFiltered = ea.teamTitlesHall.filter((t) => t.div === divKey);
          const availableSeasons = Array.from(new Set(divFiltered.map((t) => t.season))).sort((a, b) => b - a);
          const activeSeason =
            titleSeason != null && availableSeasons.includes(titleSeason)
              ? titleSeason
              : (availableSeasons[0] ?? 2026);

          const TITLE_SLOTS = [
            {
              id: 'defense',
              match: (award: string) => award === '짠물 수비왕',
              short: '짠물 수비왕',
              sub: '경기당 최소 실책',
              desc: '경기당 실책이 가장 적은 구단 (시즌 5경기 이상·리그 절반 이상 출전)',
              emoji: '🛡️',
              cardCls: 'border-emerald-500/40 bg-emerald-500/[0.06]',
              metricCls: 'text-emerald-300',
              labelCls: 'text-emerald-300',
            },
            {
              id: 'zeroErr',
              match: (award: string) => award === '무실책 전승' || award === '무실책 필승',
              short: '무실책 승률',
              sub: '0실책 경기 승률',
              desc: '실책 0개 경기의 승률 1위 (0실책 4경기 이상·승률 75% 이상, 모두 이기면 "무실책 전승")',
              emoji: '🏆',
              cardCls: 'border-amber-500/40 bg-amber-500/[0.06]',
              metricCls: 'text-amber-300',
              labelCls: 'text-amber-300',
            },
            {
              id: 'pressure',
              match: (award: string) => award === '내야 압박 1위',
              short: '내야 압박 1위',
              sub: '상대 실책 유발/G',
              desc: '타자들이 상대 수비 실책을 유도해 출루(ROE)한 횟수가 경기당 가장 많은 구단',
              emoji: '⚡',
              cardCls: 'border-violet-500/40 bg-violet-500/[0.06]',
              metricCls: 'text-violet-300',
              labelCls: 'text-violet-300',
            },
            {
              id: 'dp',
              match: (award: string) => award === '병살타 명가',
              short: '병살타 명가',
              sub: '경기당 병살 수비',
              desc: '수비에서 경기당 병살(더블플레이)을 가장 많이 잡아낸 구단',
              emoji: '🔄',
              cardCls: 'border-sky-500/40 bg-sky-500/[0.06]',
              metricCls: 'text-sky-300',
              labelCls: 'text-sky-300',
            },
            {
              id: 'helper',
              match: (award: string) => award === '투수 도우미',
              short: '투수 도우미',
              sub: '실점 중 비자책 비중 최소',
              desc: '실점 중 비자책(실책으로 인한 실점) 비중이 가장 낮은 구단 — 수비 실책으로 내준 실점이 가장 적어 투수를 도와준 구단',
              emoji: '🧤',
              cardCls: 'border-cyan-500/40 bg-cyan-500/[0.06]',
              metricCls: 'text-cyan-300',
              labelCls: 'text-cyan-300',
            },
          ] as const;

          const bySeason = new Map<number, typeof divFiltered>();
          // C3: 개명 구단(club_id) 단위로 누적 다관왕을 병합한다 — 모라치기→명성 야구단(#1435) 등
          const teamTally = new Map<string, { key: string; team: string; count: number; latest: number; emojis: string[] }>();
          for (const item of divFiltered) {
            const arr = bySeason.get(item.season) || [];
            arr.push(item);
            bySeason.set(item.season, arr);

            const clubKey = (item as any).club ? String((item as any).club) : item.team;
            const cur = teamTally.get(clubKey) || { key: clubKey, team: item.team, count: 0, latest: item.season, emojis: [] };
            cur.count += 1;
            if (item.season >= cur.latest) {
              cur.latest = item.season;
              cur.team = item.team;
            }
            if (!cur.emojis.includes(item.emoji)) cur.emojis.push(item.emoji);
            teamTally.set(clubKey, cur);
          }

          const dynastyTop = Array.from(teamTally.values())
            .sort((a, b) => b.count - a.count || b.latest - a.latest || a.team.localeCompare(b.team, 'ko'))
            .slice(0, 6);

          const seasonItems = bySeason.get(activeSeason) || [];
          const activeFilterWins = titleFilterTeam ? divFiltered.filter((t) => ((t as any).club ? String((t as any).club) : t.team) === titleFilterTeam) : [];
          const curveZero = ea.leagueCurve?.[0];
          const curveThreePlus = ea.leagueCurve?.[3];
          const winGap =
            curveZero && curveThreePlus
              ? (curveZero.winPct - curveThreePlus.winPct).toFixed(1)
              : null;

          // 접힌 요약 스트립 (1줄 고정 — 높이 일관)
          //  · 모바일: "2026 수비왕 · 무실책 65.9% vs 3실책+ 34.6%"
          //  · PC(sm+): "2026 짠물 수비왕 명성 야구단 · 무실책 승률 65.9% vs 3실책+ 34.6%"
          const defenseChampion = seasonItems.find((item) => item.award === '짠물 수비왕');
          const curveText =
            curveZero && curveThreePlus
              ? `무실책 ${curveZero.winPct}% vs 3실책+ ${curveThreePlus.winPct}%`
              : null;
          const boardSummary = (
            <>
              <span className="sm:hidden">
                {[`${activeSeason} 수비왕`, curveText].filter(Boolean).join(' · ')}
              </span>
              <span className="hidden sm:inline">
                {[
                  defenseChampion
                    ? `${activeSeason} 짠물 수비왕 ${defenseChampion.team}`
                    : `${activeSeason} ${divKey} 5대 구단 타이틀`,
                  curveZero && curveThreePlus
                    ? `무실책 승률 ${curveZero.winPct}% vs 3실책+ ${curveThreePlus.winPct}%`
                    : null
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </>
          );

          const toggleTeamFilter = (teamName: string) => {
            setTitleFilterTeam((prev) => {
              const next = prev === teamName ? null : teamName;
              if (next) {
                const wins = divFiltered.filter((x) => ((x as any).club ? String((x as any).club) : x.team) === next);
                if (wins.length > 0 && !wins.some((x) => x.season === activeSeason)) {
                  setTitleSeason(wins[0].season);
                }
              }
              return next;
            });
          };

          return (
            <AccordionSection
              title="구단 수비 · 팀워크 타이틀 보드"
              icon={<Trophy className="w-4 h-4 text-amber-400" />}
              summary={boardSummary}
              open={boardOpen}
              onOpenChange={setBoardOpen}
              ariaLabel="구단 수비 · 팀워크 타이틀 보드"
              testId="team-titles-board"
              bodyClassName="px-3.5 sm:px-5 pt-3.5 pb-4 sm:pb-5 space-y-4"
            >
              {/* 리그 전환 + 실책 승률 민감도 */}
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <div
                    className="inline-flex items-center rounded-xl bg-card-2 p-1 border border-line/60"
                    role="tablist"
                    aria-label="타이틀 보드 리그 선택"
                  >
                    {(['북원', '영서'] as const).map((lg) => (
                      <button
                        key={lg}
                        type="button"
                        role="tab"
                        aria-selected={divKey === lg}
                        onClick={() => {
                          setTitleFamily(lg);
                          setTitleFilterTeam(null);
                          setTitleSeason(null);
                        }}
                        className={`min-h-[36px] px-3 rounded-lg text-xs font-bold transition-colors ${
                          divKey === lg
                            ? 'bg-slate-100 text-slate-900 shadow-sm'
                            : 'text-ink-3 hover:text-white'
                        }`}
                      >
                        {lg} ({FAMILY_META[lg].division})
                      </button>
                    ))}
                  </div>
                </div>

                {curveZero && curveThreePlus && winGap && (
                  <span className="text-[11px] text-ink-2 bg-card-2/70 border border-line/60 rounded-lg px-3 py-1.5">
                    무실책 승률이 3실책+보다 <strong className="text-emerald-300 font-mono">+{winGap}%p</strong> 높습니다
                  </span>
                )}
              </div>

              {/* 리그 전체 실책별 승률 곡선 — 이 화면에서만 전체 곡선으로 단일화 */}
              {ea.leagueCurve && ea.leagueCurve.length >= 2 && (() => {
                const curve = ea.leagueCurve;
                const vals = curve.map((c) => c.winPct);
                const yMin = Math.max(0, Math.floor(Math.min(...vals) / 10) * 10 - 4);
                const yMax = Math.min(100, Math.ceil(Math.max(...vals) / 10) * 10 + 4);
                // X축은 '한 경기 팀 실책 개수' 구간임을 오해 없게 표기
                const bucketLabel = (key: string, fallback: string) =>
                  key === '0' ? '0개(무실책)' : key === '1' ? '1개' : key === '2' ? '2개' : key === '3+' ? '3개 이상' : fallback;
                const cW = 440;
                const cH = 190;
                // Y축 라벨(74% 등)과 첫 데이터 라벨(65.9%)이 겹치지 않도록 왼쪽 여백을 넓히고,
                // 첫 점 라벨은 점의 오른쪽 위(start 정렬)로 붙여 Y축 텍스트와 x 영역을 완전히 분리한다.
                const cPadL = 56;
                const cPadR = 32;
                const cPadT = 28;
                const cPadB = 52;
                const pW = cW - cPadL - cPadR;
                const pH = cH - cPadT - cPadB;
                const xAt = (i: number) => cPadL + (i / Math.max(1, curve.length - 1)) * pW;
                const yAt = (v: number) => cPadT + pH - ((v - yMin) / Math.max(1, yMax - yMin)) * pH;
                const pts = curve.map((c, i) => `${xAt(i).toFixed(1)},${yAt(c.winPct).toFixed(1)}`).join(' ');
                const yMid = (yMin + yMax) / 2;
                const axisX = cPadL - 8;
                return (
                  <div className="bg-canvas/75 border border-line/70 rounded-xl p-3 sm:p-4 space-y-2">
                    <div className="flex flex-col gap-1 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-2">
                      <span className="flex flex-col gap-0.5">
                        <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-white">
                          <Shield className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                          <span className="whitespace-nowrap">원주 리그 실책별 승률 곡선</span>
                        </span>
                        <span className="pl-[22px] text-[11px] font-normal text-ink-3">
                          한 경기 팀 실책 개수별 승률 (몰수경기 제외)
                          <span className="block sm:inline sm:ml-1.5 text-ink-3/80">· 전체 리그 · 2008~2026 박스스코어 실측</span>
                        </span>
                      </span>
                      <span className="text-[11px] text-ink-3">
                        실책이 늘수록 승률이 어떻게 달라지는지 보여줍니다
                      </span>
                    </div>
                    <svg
                      viewBox={`0 0 ${cW} ${cH}`}
                      className="w-full h-40 sm:h-44 overflow-visible"
                      role="img"
                      aria-label={`원주 리그 실책별 승률 곡선: ${curve.map((c) => `${bucketLabel(c.key, c.label)} ${c.winPct}%`).join(', ')}`}
                    >
                      {[yMin, yMid, yMax].map((v) => (
                        <g key={v}>
                          <line x1={cPadL} y1={yAt(v)} x2={cW - cPadR} y2={yAt(v)} stroke="#2e2e3a" strokeDasharray="2 3" />
                          <text data-axis-label={Math.round(v)} x={axisX} y={yAt(v) + 4} textAnchor="end" fill="#a7a7bd" fontSize="11.5">
                            {Math.round(v)}%
                          </text>
                        </g>
                      ))}
                      <polyline fill="none" stroke="#34d399" strokeWidth="2.4" points={pts} />
                      {curve.map((c, i) => (
                        <g key={c.key}>
                          <circle
                            cx={xAt(i)}
                            cy={yAt(c.winPct)}
                            r="4.2"
                            fill={i === 0 ? '#34d399' : i === curve.length - 1 ? '#fb7185' : '#38bdf8'}
                            stroke="#131418"
                            strokeWidth="1.5"
                          />
                          <text
                            data-point-label={c.key}
                            x={i === 0 ? xAt(i) + 8 : xAt(i)}
                            y={yAt(c.winPct) - (i === 0 ? 8 : 11)}
                            textAnchor={i === 0 ? 'start' : 'middle'}
                            fill="#e2e8f0"
                            fontSize="12.5"
                            fontWeight="bold"
                          >
                            {c.winPct}%
                          </text>
                          <text x={xAt(i)} y={cH - 20} textAnchor="middle" fill="#a7a7bd" fontSize="12.5">
                            {bucketLabel(c.key, c.label)}
                          </text>
                          <text x={xAt(i)} y={cH - 5} textAnchor="middle" fill="#8b93a1" fontSize="11.5">
                            {c.g.toLocaleString()}경기
                          </text>
                        </g>
                      ))}
                    </svg>
                  </div>
                );
              })()}

              {/* 역대 다관왕 구단 명예의 전당 스트립 */}
              {dynastyTop.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                  <span className="text-[11px] font-bold text-ink-3 mr-1">
                    {divKey} 누적 다관왕
                  </span>
                  {dynastyTop.map((t, idx) => {
                    const active = titleFilterTeam === t.key;
                    const rankBadge = idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : `${idx + 1}`;
                    return (
                      <button
                        key={t.key}
                        type="button"
                        onClick={() => toggleTeamFilter(t.key)}
                        className={`inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-full text-xs font-bold border transition-all ${
                          active
                            ? 'bg-amber-400/20 border-amber-400 text-amber-200 ring-1 ring-amber-400/40'
                            : 'bg-card-2/80 border-line/60 text-ink-2 hover:border-white/30 hover:text-white'
                        }`}
                        title="클릭하여 이 구단의 수상 이력만 강조하기"
                      >
                        <span>{rankBadge}</span>
                        <span className="text-left leading-snug break-words">{t.team}</span>
                        <span className={`font-mono tabular-nums ${active ? 'text-amber-300' : 'text-brand-soft'}`}>
                          {t.count}회
                        </span>
                      </button>
                    );
                  })}
                  {titleFilterTeam && (
                    <button
                      type="button"
                      onClick={() => setTitleFilterTeam(null)}
                      className="inline-flex items-center gap-1 min-h-[36px] px-3 py-1.5 rounded-full text-xs font-semibold bg-white/10 text-ink-2 hover:text-white transition-colors"
                    >
                      선택 해제 × ({activeFilterWins.length}건)
                    </button>
                  )}
                </div>
              )}

              {/* 5대 수비 타이틀 뜻 — 접이식 안내 */}
              <details className="group rounded-lg border border-line/60 bg-card-2/50 px-3 py-2">
                <summary className="cursor-pointer list-none [&::-webkit-details-marker]:hidden flex items-center justify-between gap-2 min-h-[36px] text-xs font-bold text-ink-2">
                  <span>🛡️ 5대 수비 타이틀은 무슨 뜻일까요? — 기준 보기</span>
                  <ChevronDown className="w-3.5 h-3.5 text-ink-3 shrink-0 transition-transform group-open:rotate-180" />
                </summary>
                <ul className="mt-2 space-y-1 text-[11px] text-ink-3 leading-relaxed">
                  {TITLE_SLOTS.map((slot) => (
                    <li key={slot.id} className="flex gap-1.5">
                      <span className="shrink-0">{slot.emoji}</span>
                      <span>
                        <strong className={`font-bold ${slot.labelCls}`}>{slot.short}</strong>
                        <span className="text-ink-2"> — {slot.desc}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              </details>

              {/* 연도 선택 필 + 선택 시즌 5대 타이틀 스포트라이트 */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 max-w-full">
                    {availableSeasons.map((yr) => {
                      const isSel = yr === activeSeason;
                      const hasTeamWin =
                        titleFilterTeam != null &&
                        (bySeason.get(yr) || []).some((x) => ((x as any).club ? String((x as any).club) : x.team) === titleFilterTeam);
                      return (
                        <button
                          key={yr}
                          type="button"
                          onClick={() => setTitleSeason(yr)}
                          className={`relative inline-flex items-center justify-center min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-mono font-bold shrink-0 transition-colors ${
                            isSel
                              ? 'bg-slate-100 text-slate-900 shadow-sm'
                              : hasTeamWin
                                ? 'bg-amber-400/15 text-amber-200 border border-amber-400/40 hover:bg-amber-400/25'
                                : 'bg-card-2/70 text-ink-3 hover:text-white'
                          }`}
                        >
                          {yr}
                          {hasTeamWin && !isSel && (
                            <span className="ml-1 inline-block w-1.5 h-1.5 rounded-full bg-amber-400 align-middle" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                  <span className="text-[11px] text-ink-3 shrink-0">
                    {activeSeason}시즌 {divKey}리그 5대 구단 타이틀
                  </span>
                </div>

                {/* 5열 스포트라이트 (연도 혼재 완전 방지) */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
                  {TITLE_SLOTS.map((slot) => {
                    const hit = seasonItems.find((item) => slot.match(item.award));
                    const isMatchTeam = !titleFilterTeam || hit?.team === titleFilterTeam;
                    return (
                      <button
                        key={slot.id}
                        type="button"
                        disabled={!hit}
                        onClick={() => hit && toggleTeamFilter(hit.team)}
                        className={`text-left rounded-xl border p-3 transition-all flex flex-col justify-between gap-2 ${
                          hit ? slot.cardCls : 'border-line/40 bg-card-2/40 opacity-50'
                        } ${
                          hit && titleFilterTeam && isMatchTeam
                            ? 'ring-2 ring-amber-400/70'
                            : hit && titleFilterTeam && !isMatchTeam
                              ? 'opacity-40'
                              : 'hover:brightness-110'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-1.5">
                          <div className="min-w-0">
                            <div className={`text-xs font-extrabold flex items-center gap-1 ${slot.labelCls}`}>
                              <span>{hit?.emoji || slot.emoji}</span>
                              <span>{hit?.award || slot.short}</span>
                            </div>
                            <p className="text-[10px] text-ink-3 mt-0.5">{slot.sub}</p>
                          </div>
                        </div>

                        <div className="pt-1 border-t border-white/[0.06]">
                          <p className="text-sm font-black text-white break-words leading-snug">
                            {hit ? hit.team : '—'}
                          </p>
                          <p className={`text-xs font-mono font-bold tabular-nums mt-0.5 ${slot.metricCls}`}>
                            {hit ? hit.metric : '집계 부족'}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 역대 시즌 × 5대 부문 매트릭스 토글 및 본문 */}
              {availableSeasons.length > 1 && (
                <div className="space-y-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => setTitleShowAll((v) => !v)}
                    className="w-full h-11 rounded-lg bg-card-2 hover:bg-white/10 text-xs font-bold text-ink-2 hover:text-white inline-flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <ChevronDown className={`w-3.5 h-3.5 transition-transform ${titleShowAll ? 'rotate-180' : ''}`} />
                    {titleShowAll
                      ? '역대 시즌 매트릭스 접기'
                      : `역대 ${availableSeasons.length}개 시즌(${availableSeasons[availableSeasons.length - 1]}~${availableSeasons[0]}) ${divKey}리그 타이틀 매트릭스 한눈에 보기`}
                  </button>

                  {titleShowAll && (
                    <>
                      {/* 데스크톱: 연도(행) × 5대 타이틀(열) 12줄 매트릭스 */}
                      <div className="hidden md:block overflow-x-auto rounded-xl border border-line/60 bg-canvas/35">
                        <table className="w-full border-collapse text-xs tabular-nums">
                          <thead>
                            <tr className="bg-black/30 text-ink-3 border-b border-line/60">
                              <th className="py-2 px-3 text-left font-bold whitespace-nowrap">시즌</th>
                              {TITLE_SLOTS.map((slot) => (
                                <th key={slot.id} className="py-2 px-2.5 text-left font-bold whitespace-nowrap">
                                  <span className="mr-1">{slot.emoji}</span>
                                  {slot.short}
                                </th>
                              ))}
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-line/40">
                            {availableSeasons.map((yr) => {
                              const rowItems = bySeason.get(yr) || [];
                              const isActiveRow = yr === activeSeason;
                              return (
                                <tr
                                  key={yr}
                                  {...rowActivateProps(() => setTitleSeason(yr), `${yr}시즌 타이틀 보기`)}
                                  className={`cursor-pointer transition-colors ${
                                    isActiveRow ? 'bg-brand/10' : 'hover:bg-white/[0.03]'
                                  }`}
                                >
                                  <td className="py-2 px-3 font-mono font-black text-white whitespace-nowrap">
                                    {yr}
                                    {isActiveRow && (
                                      <span className="ml-1.5 text-[10px] font-sans font-bold text-coral">선택</span>
                                    )}
                                  </td>
                                  {TITLE_SLOTS.map((slot) => {
                                    const hit = rowItems.find((x) => slot.match(x.award));
                                    const isHighlighted = titleFilterTeam != null && hit?.team === titleFilterTeam;
                                    const isDimmed = titleFilterTeam != null && hit?.team !== titleFilterTeam;
                                    return (
                                      <td
                                        key={slot.id}
                                        className={`py-2 px-2.5 align-top transition-opacity ${
                                          isDimmed ? 'opacity-35' : ''
                                        }`}
                                      >
                                        {hit ? (
                                          <button
                                            type="button"
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              setTitleSeason(yr);
                                              toggleTeamFilter(hit.team);
                                            }}
                                            className={`text-left rounded-md px-1.5 py-0.5 -mx-1.5 transition-colors w-full ${
                                              isHighlighted
                                                ? 'bg-amber-400/20 ring-1 ring-amber-400/50'
                                                : 'hover:bg-white/[0.06]'
                                            }`}
                                          >
                                            <div className="font-bold text-white break-words leading-snug max-w-[190px]">
                                              {hit.team}
                                            </div>
                                            <div className={`text-[10px] font-mono tabular-nums ${slot.metricCls}`}>
                                              {hit.metric}
                                            </div>
                                          </button>
                                        ) : (
                                          <span className="text-ink-3">—</span>
                                        )}
                                      </td>
                                    );
                                  })}
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>

                      {/* 모바일: 연도별 그룹 컴팩트 카드 */}
                      <div className="md:hidden space-y-2.5">
                        {availableSeasons.map((yr) => {
                          const rowItems = bySeason.get(yr) || [];
                          return (
                            <div
                              key={yr}
                              className="rounded-xl border border-line/60 bg-card-2/60 p-3 space-y-2"
                            >
                              <div className="flex items-center justify-between">
                                <button
                                  type="button"
                                  onClick={() => setTitleSeason(yr)}
                                  className="text-xs font-mono font-black text-white flex items-center gap-1.5"
                                >
                                  <span>{yr} 시즌</span>
                                  <span className="text-[10px] font-sans text-brand-soft">{divKey}</span>
                                </button>
                                <span className="text-[10px] text-ink-3">{rowItems.length}종 타이틀</span>
                              </div>
                              <div className="divide-y divide-white/[0.05]">
                                {TITLE_SLOTS.map((slot) => {
                                  const hit = rowItems.find((x) => slot.match(x.award));
                                  if (!hit) return null;
                                  const isHighlighted = titleFilterTeam != null && hit.team === titleFilterTeam;
                                  const isDimmed = titleFilterTeam != null && hit.team !== titleFilterTeam;
                                  return (
                                    <button
                                      key={slot.id}
                                      type="button"
                                      onClick={() => toggleTeamFilter(hit.team)}
                                      className={`w-full py-2 flex flex-col gap-1 text-left transition-opacity ${
                                        isDimmed ? 'opacity-35' : ''
                                      } ${isHighlighted ? 'text-amber-200' : ''}`}
                                    >
                                      <span className="flex items-start justify-between gap-2">
                                        <span className="text-[11px] text-ink-2 shrink-0 whitespace-nowrap">
                                          {hit.emoji} {hit.award}
                                        </span>
                                        <span className="text-xs font-bold text-white text-right leading-snug break-words min-w-0">
                                          {hit.team}
                                        </span>
                                      </span>
                                      <span className={`text-[10px] font-mono tabular-nums text-right leading-snug ${slot.metricCls}`}>
                                        {hit.metric}
                                      </span>
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </>
                  )}
                </div>
              )}
            </AccordionSection>
          );
}
