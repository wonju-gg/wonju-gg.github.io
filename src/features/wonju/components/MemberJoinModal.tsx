import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ExternalLink, X } from 'lucide-react';
import {
  LINEUP_INVITE_CODE_PATTERN,
  matchTeamByInviteCode,
  saveMemberJoin,
  sortTeamsForSelect,
  type RosterTeam
} from '../adminLineup';
import { buildKakaoExternalUrl, isKakaoTalkInApp } from '../kakaoInApp';
import { useDialogA11y } from './Shared';

// ============================================================================
// 팀원 등록 모달 — 감독 전용 초대 링크(?join=WLV-4821)로 들어온 팀원용 큰 글씨 화면
//   · URL 에 유효한 ?join=코드가 있을 때만 App(wonju.tsx)이 이 모달을 렌더한다.
//     → 일반 방문자(?join= 없음)에게는 0% 노출(App 이 아예 렌더하지 않음).
//   · 관리자 오더지(테스트)의 「팀원 화면 미리보기」는 teamName 을 미리 지정해 같은 모달을
//     바로 연다(닫아도 주소창은 그대로 — preview).
//   · 한 화면에 딱 한 가지 행동: 아래에서 내 이름 누르기 → 등록 완료.
//   · 50~60대 형님들 기준 큰 글씨(15~24px) · 큰 버튼(min-h 48px+) · 2열 이름 그리드.
//   · 저장은 브라우저 localStorage(wgg_member_join_v1)에만 — DB·네트워크 없음.
// ============================================================================

/** 정직한 작은 안내 1줄 — 완료 화면·하단에 그대로 노출 */
export const MEMBER_JOIN_NOTE =
  '※ 테스트 단계 — 정식 오픈 후 오더지·내 타순 알림이 이 기기로 바로 옵니다';

/** 큰 안내 1줄 */
export const MEMBER_JOIN_GUIDE = '아래에서 내 이름을 눌러 주세요';

/** 내 이름이 로스터에 없을 때 폴백 버튼 */
export const MEMBER_JOIN_MANUAL_LABEL = '내 이름이 없어요 (직접 쓰기)';

export type MemberJoinModalProps = {
  /** 열림 여부 */
  open: boolean;
  /** 초대 코드 (예: WLV-4821 · WLV-0032) — 형식이 틀리면 아무것도 렌더하지 않는다 */
  code?: string | null;
  /** 관리자 미리보기처럼 팀을 미리 지정할 때 (없으면 코드 접두사로 자동 매칭) */
  teamName?: string;
  /** 최신 시즌 팀별 로스터 — 이름 버튼 목록 */
  rosters?: RosterTeam[];
  /** 관리자 「팀원 화면 미리보기」 — 닫아도 주소창(?join=)을 건드리지 않는다(안내용) */
  preview?: boolean;
  onClose: () => void;
};

export default function MemberJoinModal({
  open,
  code,
  teamName,
  rosters,
  preview = false,
  onClose
}: MemberJoinModalProps) {
  const panelRef = useRef<HTMLDivElement>(null);

  const normalizedCode = String(code ?? '')
    .trim()
    .toUpperCase();
  const validCode = LINEUP_INVITE_CODE_PATTERN.test(normalizedCode) ? normalizedCode : null;
  const visible = Boolean(open && validCode);

  useDialogA11y(visible, onClose, panelRef);

  const teams = useMemo(() => sortTeamsForSelect(Array.isArray(rosters) ? rosters : []), [rosters]);

  // 미리 지정한 팀이 있으면 그 팀, 없으면 코드 접두사로 자동 매칭
  // (한글 팀 공용 WGG 등 불명확하면 빈 문자열 → 팀 선택 드롭다운 1개를 크게 보여준다)
  const initialTeamName = useMemo(() => {
    const forced = String(teamName ?? '').trim();
    if (forced) return forced;
    const byCode = matchTeamByInviteCode(teams, validCode);
    return byCode ? byCode.name : '';
  }, [teamName, teams, validCode]);

  const [selectedTeamName, setSelectedTeamName] = useState(initialTeamName);
  const [selectedName, setSelectedName] = useState('');
  const [manualOpen, setManualOpen] = useState(false);
  const [manualName, setManualName] = useState('');
  const [completed, setCompleted] = useState<{
    playerName: string;
    teamName: string;
  } | null>(null);
  const [kakaoHref, setKakaoHref] = useState<string | null>(null);

  // 열릴 때마다 초기화 — 팀은 코드 접두사로 자동 매칭(또는 미리 지정한 팀)
  useEffect(() => {
    if (!visible || !validCode) return;
    setCompleted(null);
    setSelectedName('');
    setManualOpen(false);
    setManualName('');
    setSelectedTeamName(initialTeamName);
  }, [visible, validCode, initialTeamName]);

  // 카톡 인앱 브라우저 감지 — 그때만 노란 안내 카드 + 크롬으로 열기 버튼
  useEffect(() => {
    if (!visible) {
      setKakaoHref(null);
      return;
    }
    if (typeof navigator === 'undefined' || typeof window === 'undefined') return;
    setKakaoHref(
      isKakaoTalkInApp(navigator.userAgent) ? buildKakaoExternalUrl(window.location.href) : null
    );
  }, [visible]);

  const team = useMemo(
    () => teams.find((t) => t.name === selectedTeamName) ?? null,
    [teams, selectedTeamName]
  );
  const players = team?.players ?? [];

  const activeName = (manualOpen ? manualName : selectedName).trim().slice(0, 30);

  const handleSelectPlayer = useCallback((name: string) => {
    setSelectedName(name);
    setManualOpen(false);
    setManualName('');
  }, []);

  const handleOpenManual = useCallback(() => {
    setManualOpen(true);
    setSelectedName('');
  }, []);

  const handleCloseManual = useCallback(() => {
    setManualOpen(false);
    setManualName('');
  }, []);

  const handleSubmit = useCallback(() => {
    if (!validCode || !team || !activeName) return;
    const playerName = activeName.slice(0, 30);
    saveMemberJoin({
      code: validCode,
      teamName: team.name,
      playerName,
      joinedAt: new Date().toISOString()
    });
    setCompleted({ playerName, teamName: team.name });
  }, [validCode, team, activeName]);

  if (!visible || !validCode) return null;

  const titleTeam = team?.name || String(teamName ?? '').trim();
  const title = titleTeam ? `⚾ ${titleTeam} 팀원 등록` : '⚾ 팀원 등록';

  const content = (
    <div
      data-testid="member-join-modal"
      data-preview={preview ? 'true' : 'false'}
      className="fixed inset-0 z-[130] flex items-end justify-center bg-black/80 p-0 wgg-fade-in sm:items-center sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="member-join-title"
        tabIndex={-1}
        className="flex max-h-[94dvh] w-full flex-col overflow-hidden rounded-t-3xl border border-gold/30 bg-[#0B1120] shadow-2xl outline-none wgg-pop-in sm:max-w-[480px] sm:rounded-3xl"
      >
        {/* ── 헤더: 큰 제목 + 닫기(44×44) ── */}
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-line px-4 pt-4 pb-3">
          <h2
            id="member-join-title"
            data-testid="member-join-title"
            className="min-w-0 flex-1 text-[22px] leading-tight font-black text-white"
          >
            {title}
          </h2>
          <button
            type="button"
            data-testid="member-join-close"
            aria-label="닫기"
            onClick={onClose}
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-line bg-card-2 text-ink-2 transition-colors hover:text-white active:scale-[0.96] motion-reduce:active:scale-100"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {/* ── 본문(스크롤 1개) ── */}
        <div
          data-testid="member-join-body"
          className="min-h-0 flex-1 touch-pan-y space-y-4 overflow-y-auto overscroll-contain px-4 py-4"
          style={{ WebkitOverflowScrolling: 'touch' }}
        >
          {completed ? (
            <div
              data-testid="member-join-complete"
              className="flex flex-col items-center gap-3 py-6 text-center"
            >
              <span aria-hidden="true" className="text-[56px] leading-none">
                ✅
              </span>
              <p
                data-testid="member-join-complete-title"
                className="text-[24px] leading-snug font-black text-white"
              >
                {completed.playerName}님 등록됐어요!
              </p>
              <p className="text-[16px] font-bold text-gold-soft">
                {completed.teamName} · 팀원 등록 완료
              </p>
            </div>
          ) : (
            <>
              {/* 카톡 인앱 브라우저 안내 — 이름 고르기는 카톡 안에서도 그대로 가능 */}
              {kakaoHref && (
                <section
                  data-testid="member-join-kakao-card"
                  className="space-y-2 rounded-2xl border-2 border-[#FEE500] bg-[#FEE500] p-3 text-[#3C1E1E]"
                >
                  <p className="text-[15px] leading-snug font-black">
                    카톡 안에서는 알림 받기가 막혀요.
                    <br />
                    크롬으로 열면 알림을 받을 수 있어요!
                  </p>
                  <a
                    data-testid="member-join-kakao-open"
                    href={kakaoHref}
                    className="flex min-h-[52px] w-full items-center justify-center gap-1.5 rounded-xl bg-[#3C1E1E] px-3 text-[16px] font-black text-[#FEE500] transition-[filter] hover:brightness-110 active:scale-[0.99] motion-reduce:active:scale-100"
                  >
                    <ExternalLink className="h-4 w-4 shrink-0" aria-hidden="true" />
                    크롬으로 열기 (알림 받기)
                  </a>
                  <p className="text-center text-[12px] leading-snug font-bold">
                    이름 고르기는 카톡 안에서도 그대로 돼요
                  </p>
                </section>
              )}

              {/* 팀이 불명확할 때만 — 큰 팀 선택 드롭다운 1개 */}
              {!team && (
                <label className="block space-y-1.5">
                  <span className="block text-[17px] font-black text-gold-soft">
                    팀을 먼저 골라 주세요
                  </span>
                  <select
                    data-testid="member-join-team-select"
                    value={selectedTeamName}
                    onChange={(e) => {
                      setSelectedTeamName(e.target.value);
                      setSelectedName('');
                      setManualOpen(false);
                      setManualName('');
                    }}
                    className="min-h-[54px] w-full min-w-0 rounded-xl border-2 border-line bg-card-2 px-3 text-[17px] font-bold text-white outline-none focus:border-gold/60"
                  >
                    <option value="">팀 선택</option>
                    {teams.map((t) => (
                      <option key={t.name} value={t.name}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                  <span className="block text-[13px] leading-snug text-ink-3">
                    팀을 고르면 우리 팀 이름 목록이 나와요
                  </span>
                </label>
              )}

              {team && (
                <>
                  <p
                    data-testid="member-join-guide"
                    className="text-center text-[19px] leading-snug font-black text-gold-soft"
                  >
                    {MEMBER_JOIN_GUIDE}
                  </p>

                  {players.length > 0 ? (
                    <div
                      className="grid grid-cols-2 gap-2"
                      role="group"
                      aria-label="팀원 이름"
                      data-testid="member-join-player-grid"
                    >
                      {players.map((p) => {
                        const active = !manualOpen && selectedName === p.name;
                        return (
                          <button
                            key={p.name}
                            type="button"
                            data-testid={`member-join-player-${p.name}`}
                            aria-pressed={active}
                            onClick={() => handleSelectPlayer(p.name)}
                            className={`flex min-h-[54px] items-center justify-between gap-1 rounded-xl border-2 px-3 py-2 text-left text-[16px] transition-colors active:scale-[0.98] motion-reduce:active:scale-100 ${
                              active
                                ? 'border-gold bg-gold/20 text-gold'
                                : 'border-line bg-card-2 text-white hover:border-gold/40'
                            }`}
                          >
                            <span className="min-w-0 truncate text-[16px] leading-tight font-black">
                              {p.name}
                            </span>
                            {active ? (
                              <Check className="h-4 w-4 shrink-0" aria-hidden="true" />
                            ) : p.backNumber ? (
                              <span className="shrink-0 text-[13px] font-bold text-ink-3 tabular-nums">
                                #{p.backNumber}
                              </span>
                            ) : null}
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <p
                      data-testid="member-join-no-roster"
                      className="rounded-xl border border-line bg-card-2 px-3 py-3 text-center text-[14px] leading-relaxed text-ink-2"
                    >
                      이 팀 이름 목록을 불러오지 못했어요.
                      <br />
                      아래에서 이름을 직접 써 주세요.
                    </p>
                  )}

                  {/* 내 이름이 없을 때 1줄 폴백 */}
                  <div className="border-t border-line pt-3">
                    {!manualOpen ? (
                      <button
                        type="button"
                        data-testid="member-join-manual-toggle"
                        onClick={handleOpenManual}
                        className="min-h-[48px] w-full rounded-xl border border-line bg-card px-3 text-[15px] font-bold text-ink-2 transition-colors hover:text-white active:scale-[0.99] motion-reduce:active:scale-100"
                      >
                        {MEMBER_JOIN_MANUAL_LABEL}
                      </button>
                    ) : (
                      <div className="space-y-2">
                        <label htmlFor="member-join-manual-input" className="block space-y-1">
                          <span className="block text-[15px] font-bold text-ink-2">
                            내 이름을 그대로 써 주세요
                          </span>
                          <input
                            id="member-join-manual-input"
                            data-testid="member-join-manual-input"
                            type="text"
                            maxLength={30}
                            value={manualName}
                            onChange={(e) => setManualName(e.target.value)}
                            placeholder="이름"
                            className="min-h-[52px] w-full min-w-0 rounded-xl border-2 border-line bg-canvas/60 px-3 text-[17px] font-bold text-white outline-none placeholder:text-ink-3 focus:border-gold/60"
                          />
                        </label>
                        <button
                          type="button"
                          data-testid="member-join-manual-cancel"
                          onClick={handleCloseManual}
                          className="min-h-[44px] w-full rounded-xl border border-line bg-card px-3 text-[14px] font-bold text-ink-2 transition-colors hover:text-white"
                        >
                          목록에서 고르기
                        </button>
                      </div>
                    )}
                  </div>
                </>
              )}
            </>
          )}
        </div>

        {/* ── 하단 고정 바: 정직한 안내 1줄 + 큰 버튼 ── */}
        <div
          data-testid="member-join-footer"
          className="shrink-0 space-y-2 border-t border-line bg-[#0B1120] px-4 pt-3 pb-[calc(0.875rem+env(safe-area-inset-bottom))]"
        >
          <p
            data-testid="member-join-note"
            className="text-center text-[12px] leading-relaxed text-ink-3"
          >
            {MEMBER_JOIN_NOTE}
          </p>
          {completed ? (
            <button
              type="button"
              data-testid="member-join-done-close"
              onClick={onClose}
              className="min-h-[58px] w-full rounded-2xl bg-gold text-[19px] font-black text-[#17120a] transition-[filter] hover:brightness-110 active:scale-[0.99] motion-reduce:active:scale-100"
            >
              닫기
            </button>
          ) : (
            <button
              type="button"
              data-testid="member-join-submit"
              onClick={handleSubmit}
              disabled={!team || !activeName}
              className="min-h-[58px] w-full rounded-2xl bg-gold text-[19px] font-black text-[#17120a] transition-[filter] hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-35 active:scale-[0.99] motion-reduce:active:scale-100"
            >
              등록 완료
            </button>
          )}
        </div>
      </div>
    </div>
  );

  // 모달 바깥(모달 안 모달·스크롤 상자)에 갇히지 않도록 document.body 로 포털
  // · SSR(테스트)에서는 document 가 없으므로 그대로 마크업을 돌려준다.
  if (typeof document === 'undefined') return content;
  return createPortal(content, document.body);
}
