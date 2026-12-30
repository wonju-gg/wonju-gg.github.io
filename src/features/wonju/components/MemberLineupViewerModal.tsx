import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { LINEUP_POSITION_LABELS, formatLineupDateTime } from '../adminLineup';
import { sameTeam } from '../myTeams';
import {
  OFFICER_SESSION_EVENT,
  buildKakaoLoginUrl,
  ensureFreshKakaoSession,
  loadKakaoSession
} from '../officerAuth';
import {
  describeMemberRoleLabel,
  fetchLineupById,
  fetchMyTeamMemberships,
  findMemberLineupRole,
  type TeamLineupRecord,
  type TeamMemberRecord
} from '../teamLineup';
import { useDialogA11y } from './Shared';
import { ACTION_LOADING_LABELS, ActionLoadingOverlay, useActionLoading } from './ActionLoadingOverlay';

// ============================================================================
// 팀원용 오더지 확인 모달 — 푸시 클릭(?lineup={id}) 또는 ★ 내 팀 카드에서 오픈
//   · 내 타순·포지션을 맨 위 큰 카드로 강조 + 1~9번 전체 타순 표시(내 줄 골드 하이라이트)
//   · RLS 보호: 해당 팀 등록 팀원 또는 승인 운영진만 열람 가능
// ============================================================================

export type MemberLineupViewerModalProps = {
  open: boolean;
  /** 이미 로드된 오더지 객체 (★ 내 팀 카드 클릭 시) */
  lineup?: TeamLineupRecord | null;
  /** 푸시 딥링크(?lineup={uuid}) 로 열렸을 때 ID */
  lineupId?: string | null;
  onClose: () => void;
};

export default function MemberLineupViewerModal({
  open,
  lineup: initialLineup,
  lineupId,
  onClose
}: MemberLineupViewerModalProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const visible = Boolean(open && (initialLineup || lineupId));
  useDialogA11y(visible, onClose, panelRef);

  const [lineup, setLineup] = useState<TeamLineupRecord | null>(initialLineup ?? null);
  const [member, setMember] = useState<TeamMemberRecord | null>(null);
  const [loading, setLoading] = useState(false);
  const [needLogin, setNeedLogin] = useState(false);
  const [notFound, setNotFound] = useState(false);
  // 카카오 OAuth 이동 — 누르는 즉시 W 스피너 오버레이(pageshow · visibilitychange · 10초 안전 해제)
  const kakaoLoading = useActionLoading({ autoRelease: true });

  useEffect(() => {
    if (!visible) return;
    let alive = true;

    const load = async () => {
      setNeedLogin(false);
      setNotFound(false);
      setLineup(initialLineup ?? null);
      setLoading(true);

      const fresh = await ensureFreshKakaoSession(loadKakaoSession());
      if (!alive) return;
      if (!fresh) {
        if (!initialLineup) setNeedLogin(true);
        setLoading(false);
        return;
      }

      const [resolvedLineup, memberships] = await Promise.all([
        initialLineup ? Promise.resolve(initialLineup) : lineupId ? fetchLineupById(fresh, lineupId) : Promise.resolve(null),
        fetchMyTeamMemberships(fresh)
      ]);
      if (!alive) return;

      if (!resolvedLineup) {
        setNotFound(true);
        setLoading(false);
        return;
      }
      setLineup(resolvedLineup);
      const matched =
        memberships.find((m) =>
          sameTeam({ name: m.teamName, clubId: m.teamId }, { name: resolvedLineup.teamName, clubId: resolvedLineup.teamId })
        ) ?? null;
      setMember(matched);
      setLoading(false);
    };

    void load();
    // 카카오 OAuth 콜백이 비동기로 세션을 저장하면 새로고침 없이 바로 오더지를 다시 불러온다
    const onSessionChanged = () => {
      void load();
    };
    window.addEventListener(OFFICER_SESSION_EVENT, onSessionChanged);
    window.addEventListener('storage', onSessionChanged);
    return () => {
      alive = false;
      window.removeEventListener(OFFICER_SESSION_EVENT, onSessionChanged);
      window.removeEventListener('storage', onSessionChanged);
    };
  }, [visible, initialLineup, lineupId]);

  const myRole = useMemo(() => {
    if (!lineup || !member) return null;
    return findMemberLineupRole(lineup, member);
  }, [lineup, member]);

  if (!visible) return null;

  const loginUrl =
    typeof window !== 'undefined' && lineupId
      ? buildKakaoLoginUrl({
          origin: window.location.origin,
          redirectTo: `${window.location.origin}/?lineup=${encodeURIComponent(lineupId)}`
        })
      : '#';

  const content = (
    <div
      data-testid="member-lineup-viewer-modal"
      className="fixed inset-0 z-[130] flex items-end justify-center bg-black/80 p-0 wgg-fade-in sm:items-center sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="member-lineup-title"
        tabIndex={-1}
        className="flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-3xl border border-gold/35 bg-[#0B1120] shadow-2xl outline-none wgg-pop-in sm:max-w-[480px] sm:rounded-3xl"
      >
        {/* 헤더 */}
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-line px-4 pt-4 pb-3">
          <h2
            id="member-lineup-title"
            className="min-w-0 flex-1 truncate text-[19px] font-black text-white"
          >
            {lineup ? `${lineup.revised ? '[수정] ' : ''}⚾ ${lineup.teamName} 선발 오더지` : '⚾ 선발 오더지'}
          </h2>
          <button
            type="button"
            aria-label="닫기"
            onClick={onClose}
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-line bg-card-2 text-ink-2 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* 본문 */}
        <div className="min-h-0 flex-1 space-y-3.5 overflow-y-auto px-4 py-4">
          {loading ? (
            <div className="py-10 text-center text-[15px] font-bold text-ink-2">
              오더지를 불러오는 중...
            </div>
          ) : needLogin ? (
            <div className="space-y-4 py-4 text-center">
              <p className="text-[16px] font-black text-white">
                우리 팀 오더지는 카카오 로그인 후 확인할 수 있어요
              </p>
              <a
                href={loginUrl}
                onClick={() => kakaoLoading.show(ACTION_LOADING_LABELS.kakaoLogin)}
                className="flex min-h-[52px] w-full items-center justify-center rounded-xl bg-[#FEE500] text-[16px] font-black text-[#191919]"
              >
                카카오로 1초 로그인
              </a>
            </div>
          ) : notFound || !lineup ? (
            <div className="rounded-2xl border border-line bg-card-2 p-5 text-center">
              <p className="text-[15px] font-black text-white">오더지를 찾을 수 없어요</p>
              <p className="mt-1 text-[13px] text-ink-2">
                우리 팀에 등록된 팀원 계정으로 로그인했는지 확인해 주세요.
              </p>
            </div>
          ) : (
            <>
              {/* 내 자리 하이라이트 카드 */}
              {member && myRole && (
                <div
                  data-testid="member-lineup-my-role"
                  className="rounded-2xl border-2 border-gold/65 bg-gold/15 px-4 py-3 text-center"
                >
                  <p className="text-[12px] font-bold text-gold-soft">
                    {member.backNumber ? `#${member.backNumber} ` : ''}
                    {member.playerName}님의 오늘 자리
                  </p>
                  <p className="mt-0.5 text-[22px] font-black text-white">
                    {describeMemberRoleLabel(myRole)}
                  </p>
                </div>
              )}

              {/* 경기 메타 */}
              <div className="rounded-xl border border-line bg-card-2 px-3.5 py-2.5 text-[13.5px] font-bold text-slate-200">
                <p>
                  {formatLineupDateTime(lineup.gameDate, lineup.gameTime)} · {lineup.field}
                  {lineup.side ? ` · ${lineup.side}` : ''}
                </p>
                {lineup.opponent && (
                  <p className="mt-0.5 text-[12.5px] text-ink-2">상대: {lineup.opponent}</p>
                )}
                <p className="mt-1 text-[13px] font-black text-sky-300">
                  선발 투수(P): {lineup.pitcherName || '미정'}
                </p>
              </div>

              {/* 1~9번 전체 타순 */}
              <ol className="space-y-1.5">
                {lineup.slots.map((s, i) => {
                  const isMe =
                    myRole?.kind === 'starter' && myRole.order === i + 1;
                  return (
                    <li
                      key={i}
                      className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 ${
                        isMe
                          ? 'border-gold bg-gold/20 text-white'
                          : 'border-line bg-card-2 text-slate-200'
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span className="w-7 shrink-0 text-[14px] font-black text-gold tabular-nums">
                          {i + 1}번
                        </span>
                        <span className="truncate text-[15px] font-black">
                          {s.name || '미정'}
                          {s.backNumber ? ` #${s.backNumber}` : ''}
                          {isMe ? ' (나)' : ''}
                        </span>
                      </div>
                      <span className="shrink-0 rounded-md bg-white/[0.06] px-2 py-0.5 text-[12px] font-bold text-gold-soft">
                        {s.position ? LINEUP_POSITION_LABELS[s.position] : '포지션 미정'}
                      </span>
                    </li>
                  );
                })}
              </ol>
            </>
          )}
        </div>

        {/* 닫기 */}
        <div className="shrink-0 border-t border-line px-4 pt-3 pb-[calc(0.875rem+env(safe-area-inset-bottom))]">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[52px] w-full rounded-2xl bg-gold text-[17px] font-black text-[#17120a]"
          >
            닫기
          </button>
        </div>
      </div>
      <ActionLoadingOverlay label={kakaoLoading.label} />
    </div>
  );

  if (typeof document === 'undefined') return content;
  return createPortal(content, document.body);
}
