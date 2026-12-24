import { useMemo } from 'react';
import { ArrowUpRight } from 'lucide-react';
import {
  GG_POSITIONS,
  POSITION_META,
  playerTypeForPosition,
  type CareerWin,
  type GoldGloveSeason
} from '../goldGlove';
import { HelpTip, rowActivateProps } from './Shared';

// ============================================================================
// 골든글러브 그라운드 — 나이트 스타디움 다이아몬드 위에
//   각 포지션(CF·LF·RF·3B·SS·2B·1B·P·C) + DH 수상자 1명만 배치한다.
//   (FieldLineupBoard 의 좌표 패턴을 참고한 골든글러브 전용 컴포넌트 — 기존 보드 무변경)
// ============================================================================

const FIELD_SLOTS: { pos: string; xPct: number; yPct: number }[] = [
  { pos: 'CF', xPct: 50, yPct: 15 },
  { pos: 'LF', xPct: 12, yPct: 31 },
  { pos: 'RF', xPct: 88, yPct: 31 },
  { pos: 'SS', xPct: 35, yPct: 38 },
  { pos: '2B', xPct: 65, yPct: 38 },
  { pos: '3B', xPct: 12, yPct: 60 },
  { pos: '1B', xPct: 88, yPct: 60 },
  { pos: 'P', xPct: 50, yPct: 60 },
  { pos: 'C', xPct: 50, yPct: 80 },
  { pos: 'DH', xPct: 76, yPct: 89 }
];

type Props = {
  seasonData: GoldGloveSeason;
  careerById: Record<string, CareerWin>;
  selectedPos: string | null;
  mvpPos: string | null;
  onSelectPos: (pos: string) => void;
  onOpenPlayer?: (id: string, type?: 'BATTER' | 'PITCHER') => void;
};

export default function GoldGloveField({ seasonData, careerById, selectedPos, mvpPos, onSelectPos, onOpenPlayer }: Props) {
  // 시즌 10개 포지션 중 최고 GG-Score (MVP) — 0명/자격 없음 포지션은 제외
  const mvp = useMemo(() => {
    let best: { pos: string; gg: number; name: string; id: string } | null = null;
    for (const pos of GG_POSITIONS) {
      const w = seasonData.pos[pos]?.[0];
      if (!w) continue;
      if (!best || w.gg > best.gg) best = { pos, gg: w.gg, name: w.n, id: w.id };
    }
    return best;
  }, [seasonData]);

  return (
    <section data-testid="gg-field" className="space-y-2">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-300/10 border border-amber-300/30 text-[10px] font-black tracking-[0.18em] text-amber-200 whitespace-nowrap">
            FIELD VIEW
          </span>
          <span className="text-[11px] text-slate-400 leading-snug">수상자 칩을 누르면 아래에 상세 카드가 열려요</span>
        </div>
        {mvp && (
          <button
            type="button"
            data-testid="gg-mvp-ribbon"
            disabled={!onOpenPlayer}
            onClick={() => onOpenPlayer?.(mvp.id, playerTypeForPosition(mvp.pos))}
            title={`해당 시즌 10개 포지션 수상자 중 최고 GG-Score · ${mvp.name} 선수 도감 보기`}
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-gradient-to-r from-amber-200/95 via-amber-300/95 to-amber-400/95 text-slate-950 text-[10.5px] font-black whitespace-nowrap shadow-[0_0_16px_rgba(251,191,36,0.32)] ${
              onOpenPlayer ? 'cursor-pointer hover:brightness-110 transition' : ''
            }`}
          >
            👑 시즌 최고점 · {mvp.name} ({mvp.pos}·{mvp.gg.toFixed(1)})
            {onOpenPlayer && <ArrowUpRight className="w-3 h-3 shrink-0" />}
          </button>
        )}
      </div>

      <div className="relative w-full aspect-[10/11] sm:aspect-[16/10] max-w-[1040px] mx-auto rounded-2xl overflow-hidden border border-amber-300/25 bg-[#04100b] select-none shadow-[inset_0_0_60px_rgba(0,0,0,0.55)]">
        {/* 나이트 스타디움 SVG — 딥 에메랄드 잔디 + 웜 클레이 흙 + 화이트 초크 라인 */}
        <svg viewBox="0 0 400 360" preserveAspectRatio="none" className="absolute inset-0 w-full h-full">
          <defs>
            <radialGradient id="ggNightSky" cx="50%" cy="0%" r="105%">
              <stop offset="0%" stopColor="#133627" />
              <stop offset="52%" stopColor="#0a1d15" />
              <stop offset="100%" stopColor="#030b08" />
            </radialGradient>
            <radialGradient id="ggGrass" cx="50%" cy="80%" r="78%">
              <stop offset="0%" stopColor="#1e6b3b" />
              <stop offset="55%" stopColor="#124e2b" />
              <stop offset="100%" stopColor="#082318" />
            </radialGradient>
            <radialGradient id="ggSpotlight" cx="50%" cy="6%" r="72%">
              <stop offset="0%" stopColor="#fde68a" stopOpacity="0.22" />
              <stop offset="42%" stopColor="#fbbf24" stopOpacity="0.07" />
              <stop offset="100%" stopColor="#000000" stopOpacity="0" />
            </radialGradient>
            <linearGradient id="ggDirt" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#c2703a" stopOpacity="0.88" />
              <stop offset="100%" stopColor="#7c3a12" stopOpacity="0.94" />
            </linearGradient>
            <linearGradient id="ggDiamondGrass" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#2c8350" />
              <stop offset="100%" stopColor="#195a37" />
            </linearGradient>
          </defs>

          <rect width="400" height="360" fill="url(#ggNightSky)" />

          {/* 스타디움 조명 빔 */}
          <polygon points="14,-12 104,-12 248,232 -34,232" fill="#fef3c7" opacity="0.05" />
          <polygon points="296,-12 386,-12 434,232 152,232" fill="#fef3c7" opacity="0.05" />

          {/* 잔디 필드 */}
          <path d="M 200 302 L 22 112 Q 200 -62 378 112 Z" fill="url(#ggGrass)" />

          {/* 잔디 줄무늬 (아주 은은하게) */}
          <g opacity="0.06" fill="#ffffff">
            <path d="M 200 302 L 92 174 Q 145 116 200 96 Z" />
            <path d="M 200 302 L 308 174 Q 255 116 200 96 Z" />
          </g>

          {/* 워닝 트랙(클레이) + 아웃필드 펜스 라인 */}
          <path
            d="M 22 112 Q 200 -62 378 112"
            fill="none"
            stroke="rgba(180, 83, 9, 0.55)"
            strokeWidth="11"
            strokeLinecap="round"
          />
          <path
            d="M 26 114 Q 200 -52 374 114"
            fill="none"
            stroke="rgba(255, 255, 255, 0.28)"
            strokeWidth="1.4"
          />

          {/* 파울 라인 (화이트 초크) */}
          <line x1="200" y1="302" x2="22" y2="112" stroke="rgba(255,255,255,0.55)" strokeWidth="1.6" />
          <line x1="200" y1="302" x2="378" y2="112" stroke="rgba(255,255,255,0.55)" strokeWidth="1.6" />
          <line x1="200" y1="302" x2="14" y2="118" stroke="rgba(255,255,255,0.14)" strokeWidth="1" />
          <line x1="200" y1="302" x2="386" y2="118" stroke="rgba(255,255,255,0.14)" strokeWidth="1" />

          {/* 내야 흙 */}
          <path
            d="M 92 226 Q 200 122 308 226 Q 200 330 92 226 Z"
            fill="url(#ggDirt)"
            stroke="rgba(255,255,255,0.22)"
            strokeWidth="1"
          />
          {/* 내야 잔디 다이아몬드 */}
          <polygon
            points="200,160 288,224 200,294 112,224"
            fill="url(#ggDiamondGrass)"
            stroke="rgba(255,255,255,0.5)"
            strokeWidth="1.5"
          />
          {/* 베이스 */}
          <rect x="283" y="219" width="10" height="10" fill="#f8fafc" transform="rotate(45 288 224)" />
          <rect x="195" y="155" width="10" height="10" fill="#f8fafc" transform="rotate(45 200 160)" />
          <rect x="107" y="219" width="10" height="10" fill="#f8fafc" transform="rotate(45 112 224)" />
          {/* 홈 플레이트 */}
          <polygon points="200,300 193,293 193,287 207,287 207,293" fill="#f8fafc" />
          {/* 마운드 */}
          <circle cx="200" cy="230" r="13" fill="#9a4a14" stroke="rgba(255,255,255,0.35)" strokeWidth="1" />
          <circle cx="200" cy="230" r="3" fill="rgba(255,255,255,0.5)" />

          {/* 스포트라이트 오버레이 */}
          <rect width="400" height="360" fill="url(#ggSpotlight)" />

          {/* 골드 스파클 */}
          <g fill="#fde68a">
            <circle cx="46" cy="34" r="1.2" opacity="0.5" />
            <circle cx="352" cy="28" r="1" opacity="0.45" />
            <circle cx="120" cy="18" r="0.9" opacity="0.35" />
            <circle cx="286" cy="48" r="1.1" opacity="0.4" />
            <circle cx="330" cy="86" r="0.8" opacity="0.3" />
            <circle cx="64" cy="76" r="0.9" opacity="0.3" />
          </g>
        </svg>

        {/* 포지션별 수상자 칩 (10개) */}
        {FIELD_SLOTS.map(({ pos, xPct, yPct }) => {
          const w = seasonData.pos[pos]?.[0];
          const meta = POSITION_META[pos];
          const isSelected = selectedPos === pos;
          const isMvp = Boolean(w) && mvpPos === pos;
          const win = w ? careerById[w.id] : undefined;

          if (!w) {
            return (
              <div
                key={pos}
                data-testid={`gg-field-chip-${pos}`}
                style={{ left: `${xPct}%`, top: `${yPct}%`, transform: 'translate(-50%, -50%)' }}
                className="absolute z-10 w-[82px] sm:w-[118px] md:w-[128px] rounded-xl px-1.5 py-1 border border-dashed border-slate-500/50 bg-slate-950/60 text-slate-400 backdrop-blur-md"
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="px-1 py-[1px] rounded bg-slate-700/60 text-[9px] font-black font-mono leading-none">
                    {meta?.label || pos}
                  </span>
                </div>
                <div className="mt-0.5 text-[10px] font-bold leading-tight">자격 없음</div>
              </div>
            );
          }

          const winCount = win?.count ?? 1;
          // 3회 이상 수상자: 은은한 앰버 광택 테두리 (명예 다관왕)
          const multiChamp = winCount >= 3;

          return (
            <div
              key={pos}
              data-testid={`gg-field-chip-${pos}`}
              {...rowActivateProps(
                () => onSelectPos(pos),
                `${meta?.full || pos} 수상자 ${w.n} · GG-Score ${w.gg.toFixed(1)} 상세 보기`
              )}
              aria-pressed={isSelected}
              style={{ left: `${xPct}%`, top: `${yPct}%`, transform: 'translate(-50%, -50%)' }}
              className={`absolute z-10 w-[72px] sm:w-[118px] md:w-[128px] rounded-xl px-1.5 py-1 sm:px-2 sm:py-1.5 text-left backdrop-blur-md border transition-all duration-150 cursor-pointer ${
                isSelected
                  ? 'z-20 border-amber-200 bg-gradient-to-b from-amber-300/30 via-slate-950/90 to-slate-950/95 ring-2 ring-amber-300/70 scale-[1.05] shadow-[0_0_26px_rgba(251,191,36,0.42)]'
                  : isMvp
                  ? 'border-amber-200/70 bg-gradient-to-b from-slate-900/95 to-slate-950/95 shadow-[0_0_20px_rgba(251,191,36,0.30)] hover:border-amber-100'
                  : multiChamp
                  ? 'border-amber-300/55 bg-gradient-to-b from-slate-900/92 to-slate-950/95 shadow-[0_0_14px_rgba(251,191,36,0.16)] hover:border-amber-200/80'
                  : 'border-amber-300/30 bg-gradient-to-b from-slate-900/90 to-slate-950/95 shadow-[0_4px_14px_rgba(0,0,0,0.5)] hover:border-amber-200/70'
              }`}
            >
              <div className="flex items-center justify-between gap-1">
                <span className="px-1 py-[1px] rounded bg-amber-300/20 border border-amber-300/30 text-amber-200 text-[9px] sm:text-[10px] font-black font-mono leading-none shrink-0">
                  {meta?.label || pos}
                </span>
                <span className="font-mono font-black text-[12px] sm:text-[15px] leading-none tabular-nums text-amber-100 whitespace-nowrap">
                  {w.gg.toFixed(1)}
                </span>
              </div>
              <div className="mt-0.5 flex items-center gap-0.5 min-w-0">
                {onOpenPlayer ? (
                  <button
                    type="button"
                    data-testid={`gg-field-player-${pos}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenPlayer(w.id, playerTypeForPosition(pos));
                    }}
                    title={`${w.n} 선수 도감 보기`}
                    className="inline-flex items-center gap-0.5 min-w-0 text-[11px] sm:text-[13px] font-black text-white hover:text-amber-200 hover:underline cursor-pointer truncate leading-tight"
                  >
                    <span className="truncate">{w.n}</span>
                    <ArrowUpRight className="hidden sm:block w-2.5 h-2.5 sm:w-3 sm:h-3 shrink-0 text-slate-400" />
                  </button>
                ) : (
                  <span className="text-[11px] sm:text-[13px] font-black text-white truncate leading-tight">{w.n}</span>
                )}
                {isMvp && (
                  <span className="text-[10px] sm:text-[11px] leading-none shrink-0" title="시즌 최고 GG-Score 👑">
                    👑
                  </span>
                )}
              </div>
              <div className="mt-[2px] flex items-center gap-1 min-w-0">
                {winCount >= 2 ? (
                  <span
                    className="inline-flex items-center px-1 py-[1px] rounded bg-amber-300/15 border border-amber-300/40 text-amber-200 text-[8.5px] sm:text-[9.5px] font-extrabold leading-none whitespace-nowrap"
                    title={`통산 ${winCount}회 수상`}
                  >
                    🥇 {winCount}회
                  </span>
                ) : (
                  <span
                    className="inline-flex items-center px-1 py-[1px] rounded bg-emerald-400/15 border border-emerald-300/40 text-emerald-200 text-[8.5px] sm:text-[9.5px] font-extrabold leading-none whitespace-nowrap"
                    title="첫 수상"
                  >
                    NEW
                  </span>
                )}
                {multiChamp && (
                  <span className="hidden sm:inline text-[9.5px] font-bold text-amber-200/80 whitespace-nowrap" title="명예 다관왕 (통산 3회 이상)">
                    다관왕
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-slate-400 px-0.5 max-w-[1040px] mx-auto">
        <span className="inline-flex items-center gap-1">
          GG = 골든글러브 종합 점수(공격·수비 100점 만점)
          <HelpTip
            text="GG-Score(골든글러브 점수)는 공격(투수는 투구) 점수와 수비 점수(EDRS)를 포지션별 가중치로 합친 0~100점 종합 점수입니다. 높을수록 좋습니다."
            label="GG-Score 설명"
            align="left"
          />
        </span>
        <span>👑 시즌 10포지션 최고 GG-Score</span>
        <span>🥇 N회 = 해당 리그 통산 N회 수상</span>
        <span>NEW = 첫 수상</span>
        <span>앰버 광택 테두리 = 명예 다관왕(3회 이상)</span>
      </div>
    </section>
  );
}
