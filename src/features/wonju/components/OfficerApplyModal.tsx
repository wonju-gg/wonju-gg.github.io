import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, LogOut, ShieldCheck, X } from 'lucide-react';
import {
  OFFICER_APPLY_FORM_TITLE,
  OFFICER_APPLY_GUIDE,
  OFFICER_APPLY_LOGIN_NOTE,
  OFFICER_APPLY_SUBMIT_LABEL,
  OFFICER_APPLY_SUBMITTING_LABEL,
  OFFICER_APPLY_TITLE,
  OFFICER_INVALID_INPUT_MESSAGE,
  OFFICER_KAKAO_LOGIN_LABEL,
  OFFICER_LIST_ERROR_MESSAGE,
  OFFICER_LOGIN_EXPIRED_MESSAGE,
  OFFICER_LOGIN_REQUIRED_MESSAGE,
  OFFICER_LOGOUT_LABEL,
  OFFICER_NO_TEAMS_MESSAGE,
  OFFICER_OPEN_LINEUP_LABEL,
  OFFICER_OPEN_LINEUP_NOTE,
  OFFICER_ROLES,
  OFFICER_ROLE_LABELS,
  OFFICER_SESSION_EVENT,
  buildKakaoLoginUrl,
  clearKakaoSession,
  dispatchOfficerChanged,
  ensureFreshKakaoSession,
  fetchMyApplications,
  findApprovedOfficer,
  loadKakaoSession,
  officerBadgeText,
  officerStatusText,
  resolveOfficerTeamId,
  submitOfficerApplication,
  type KakaoSession,
  type OfficerApplication,
  type OfficerRole
} from '../officerAuth';
import { getEmblemManifest } from '../dataClient';
import { sortTeamsForSelect, type RosterTeam } from '../adminLineup';
import type { EmblemManifest } from '../schedule';
import { useDialogA11y } from './Shared';

// ============================================================================
// 감독·단장·총무 권한 신청 모달 — 카카오 로그인 + officer_applications 실연동
//   · 큰 글씨 모달(createPortal(document.body) · z-[130]): 50~60대 형님들 기준.
//   · 미로그인: 제목 + 쉬운 안내 1줄 + 노란 카카오 버튼 `카카오로 시작하기`
//     (#FEE500 · 글자 #191919 · min-h-[54px]) → Supabase 카카오 OAuth 로 이동.
//   · 로그인 완료: 내 신청 상태 목록(⏳ 승인 대기 중 / ✅ {팀} {직책} 승인됨 /
//     ❌ 반려됨 / 권한 해제됨) + 승인된 임원이면 `오더지 작성 열기` 안내 버튼 +
//     신규 신청 폼(팀 드롭다운 · 감독/단장/총무 3버튼 · 내 이름 · `신청하기`) + `로그아웃`.
//   · URL ?apply=officer 로 진입하면 App(wonju.tsx)이 이 모달을 자동으로 연다.
//     닫으면 App 이 ?apply= 를 주소에서 정리한다.
//   · 로그인 토큰(wgg_kakao_session_v1)은 이 기기 localStorage 에만 보관한다.
// ============================================================================

export const OFFICER_APPLY_TRUST_NOTE = '신청은 관리자가 확인한 뒤 승인해요';

export type OfficerApplyModalProps = {
  /** 열림 여부 */
  open: boolean;
  /** 최신 시즌 팀 목록 (팀 드롭다운 — 북원/영서) */
  teams?: RosterTeam[];
  onClose: () => void;
};

export default function OfficerApplyModal({ open, teams, onClose }: OfficerApplyModalProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  useDialogA11y(open, onClose, panelRef);

  const [session, setSession] = useState<KakaoSession | null>(() => loadKakaoSession());
  const [apps, setApps] = useState<OfficerApplication[]>([]);
  const [appsLoading, setAppsLoading] = useState(false);
  const [appsError, setAppsError] = useState<string | null>(null);

  const [teamName, setTeamName] = useState('');
  const [role, setRole] = useState<OfficerRole | ''>('');
  const [applicantName, setApplicantName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitMessage, setSubmitMessage] = useState<{
    kind: 'ok' | 'error' | 'info';
    text: string;
  } | null>(null);
  const [lineupNote, setLineupNote] = useState(false);
  const [manifest, setManifest] = useState<EmblemManifest | null>(null);

  const sortedTeams = useMemo(
    () => sortTeamsForSelect(Array.isArray(teams) ? teams : []),
    [teams]
  );
  const teamGroups = useMemo(() => {
    const groups: { league: string; teams: RosterTeam[] }[] = [];
    for (const team of sortedTeams) {
      const label = team.league || '';
      let g = groups.find((x) => x.league === label);
      if (!g) {
        g = { league: label, teams: [] };
        groups.push(g);
      }
      g.teams.push(team);
    }
    return groups;
  }, [sortedTeams]);

  const kakaoLoginUrl = useMemo(() => buildKakaoLoginUrl(), []);

  const approved = useMemo(() => findApprovedOfficer(apps), [apps]);

  const loadMyApplications = useCallback(async (current: KakaoSession | null) => {
    if (!current) {
      setApps([]);
      setAppsError(null);
      setAppsLoading(false);
      return;
    }
    setAppsLoading(true);
    setAppsError(null);
    try {
      const fresh = await ensureFreshKakaoSession(current);
      if (!fresh) {
        setApps([]);
        setAppsError(OFFICER_LOGIN_EXPIRED_MESSAGE);
        return;
      }
      const list = await fetchMyApplications(fresh);
      setApps(list);
    } catch (err) {
      setApps([]);
      setAppsError(err instanceof Error && err.message ? err.message : OFFICER_LIST_ERROR_MESSAGE);
    } finally {
      setAppsLoading(false);
    }
  }, []);

  // 열릴 때마다 폼을 비우고 저장된 카카오 세션을 다시 읽는다.
  useEffect(() => {
    if (!open) return;
    setTeamName('');
    setRole('');
    setApplicantName('');
    setSubmitMessage(null);
    setLineupNote(false);
    setAppsError(null);
  }, [open]);

  // 열려 있는 동안 세션을 동기화하고, 내 신청 목록을 불러온다(세션이 있을 때만 요청).
  useEffect(() => {
    if (!open) return;
    let alive = true;
    const sync = async () => {
      const stored = loadKakaoSession();
      if (!alive) return;
      setSession(stored);
      await loadMyApplications(stored);
    };
    void sync();
    const onChange = () => {
      void sync();
    };
    window.addEventListener(OFFICER_SESSION_EVENT, onChange);
    window.addEventListener('storage', onChange);
    return () => {
      alive = false;
      window.removeEventListener(OFFICER_SESSION_EVENT, onChange);
      window.removeEventListener('storage', onChange);
    };
  }, [open, loadMyApplications]);

  // 팀명 → team_id(게임원 club_id) 매핑용 — 엠블럼 매니페스트는 열릴 때 한 번만(실패해도 안전).
  useEffect(() => {
    if (!open) return;
    let alive = true;
    getEmblemManifest()
      .then((m) => {
        if (alive) setManifest(m);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [open]);

  const handleLogout = useCallback(() => {
    clearKakaoSession();
    setSession(null);
    setApps([]);
    setAppsError(null);
    setRole('');
    setApplicantName('');
    setSubmitMessage(null);
    setLineupNote(false);
  }, []);

  const handleSubmit = useCallback(async () => {
    if (submitting) return;
    if (!session) {
      setSubmitMessage({ kind: 'error', text: OFFICER_LOGIN_REQUIRED_MESSAGE });
      return;
    }
    const selectedTeam = sortedTeams.find((t) => t.name === teamName) ?? null;
    const teamId = resolveOfficerTeamId(teamName, manifest, selectedTeam?.clubId);
    if (!teamName || !teamId || !role || !applicantName.trim()) {
      setSubmitMessage({ kind: 'error', text: OFFICER_INVALID_INPUT_MESSAGE });
      return;
    }
    setSubmitting(true);
    setSubmitMessage(null);
    try {
      const fresh = await ensureFreshKakaoSession(session);
      const active = fresh ?? session;
      const res = await submitOfficerApplication(active, {
        teamId,
        teamName,
        role,
        applicantName
      });
      if (res.ok) {
        const created = res.application;
        if (created) {
          setApps((prev) => [created, ...prev.filter((a) => a.id !== created.id)]);
          setSubmitMessage({
            kind: 'ok',
            text: `${officerStatusText(created)} · 신청이 접수됐어요!`
          });
        } else {
          setSubmitMessage({ kind: 'ok', text: '신청이 접수됐어요! 관리자 승인을 기다려 주세요.' });
          void loadMyApplications(active);
        }
        dispatchOfficerChanged();
      } else {
        if (res.code === 'unauthorized') {
          clearKakaoSession();
          setSession(null);
        }
        setSubmitMessage({ kind: 'error', text: res.message });
      }
    } finally {
      setSubmitting(false);
    }
  }, [
    submitting,
    session,
    sortedTeams,
    teamName,
    manifest,
    role,
    applicantName,
    loadMyApplications
  ]);

  if (!open) return null;

  const nickname = session?.nickname || session?.email || '카카오';
  const canSubmit = Boolean(teamName && role && applicantName.trim()) && !submitting;

  const content = (
    <div
      data-testid="officer-apply-modal"
      className="fixed inset-0 z-[130] flex w-full items-end justify-center overflow-hidden bg-black/80 p-0 wgg-fade-in sm:items-center sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="officer-apply-title"
        tabIndex={-1}
        className="flex max-h-[94dvh] w-full min-w-0 flex-col overflow-hidden rounded-t-3xl border border-gold/30 bg-[#0B1120] shadow-2xl outline-none wgg-pop-in sm:max-w-[480px] sm:rounded-3xl"
      >
        {/* ── 헤더: 큰 제목 + 닫기(44×44) ── */}
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-line px-4 pt-4 pb-3">
          <h2
            id="officer-apply-title"
            data-testid="officer-apply-title"
            className="min-w-0 flex-1 text-[22px] leading-tight font-black text-white"
          >
            {OFFICER_APPLY_TITLE}
          </h2>
          <button
            type="button"
            data-testid="officer-apply-close"
            aria-label="닫기"
            onClick={onClose}
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-line bg-card-2 text-ink-2 transition-colors hover:text-white active:scale-[0.96] motion-reduce:active:scale-100"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {/* ── 본문(스크롤 1개) ── */}
        <div
          data-testid="officer-apply-body"
          className="min-h-0 flex-1 touch-pan-y space-y-4 overflow-y-auto overscroll-contain px-4 py-4"
          style={{ WebkitOverflowScrolling: 'touch' }}
        >
          {!session ? (
            /* ── 미로그인: 큰 안내 1줄 + 노란 카카오 버튼 ── */
            <div className="space-y-4">
              <p
                data-testid="officer-apply-guide"
                className="text-center text-[17px] leading-relaxed font-bold text-slate-100"
              >
                {OFFICER_APPLY_GUIDE}
              </p>

              <a
                data-testid="officer-kakao-login"
                href={kakaoLoginUrl}
                className="flex min-h-[54px] w-full items-center justify-center gap-2 rounded-xl bg-[#FEE500] px-3 text-[17px] font-black text-[#191919] transition-[filter] hover:brightness-95 active:scale-[0.99] motion-reduce:active:scale-100"
              >
                {OFFICER_KAKAO_LOGIN_LABEL}
              </a>

              <p
                data-testid="officer-apply-login-note"
                className="text-center text-[13px] leading-relaxed font-bold text-ink-3"
              >
                {OFFICER_APPLY_LOGIN_NOTE}
              </p>
            </div>
          ) : (
            /* ── 로그인 완료: 내 신청 상태 + 승인 안내 + 신규 신청 폼 ── */
            <>
              <div className="flex items-center justify-between gap-2 rounded-xl border border-line bg-card-2 px-3 py-2">
                <p
                  data-testid="officer-login-line"
                  className="min-w-0 flex-1 truncate text-[14px] leading-snug font-black text-white"
                >
                  {nickname}님 · 카카오 로그인 완료
                </p>
                <button
                  type="button"
                  data-testid="officer-logout"
                  onClick={handleLogout}
                  className="inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-lg border border-line bg-card px-2.5 text-[13px] font-bold text-ink-2 transition-colors hover:text-white active:scale-[0.98] motion-reduce:active:scale-100"
                >
                  <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                  {OFFICER_LOGOUT_LABEL}
                </button>
              </div>

              {/* 내 신청 상태 목록 */}
              {appsLoading && apps.length === 0 && (
                <p
                  data-testid="officer-my-apps-loading"
                  role="status"
                  className="rounded-xl border border-line bg-card-2 px-3 py-3 text-center text-[13px] font-bold text-ink-2"
                >
                  내 신청 상태를 불러오는 중...
                </p>
              )}
              {appsError && (
                <p
                  data-testid="officer-my-apps-error"
                  role="alert"
                  className="rounded-xl border border-amber-400/35 bg-amber-400/10 px-3 py-2.5 text-[13px] leading-relaxed font-bold text-amber-100"
                >
                  {appsError}
                </p>
              )}
              {apps.length > 0 && (
                <ul data-testid="officer-my-apps" className="space-y-2">
                  {apps.map((app) => (
                    <li
                      key={app.id}
                      data-testid={`officer-my-app-${app.id}`}
                      data-status={app.status}
                      className={`rounded-xl border px-3 py-2.5 ${
                        app.status === 'approved'
                          ? 'border-emerald-400/45 bg-emerald-400/10'
                          : app.status === 'pending'
                            ? 'border-amber-400/40 bg-amber-400/10'
                            : 'border-line bg-card-2'
                      }`}
                    >
                      <p
                        data-testid={`officer-my-app-status-${app.id}`}
                        className="text-[15px] leading-snug font-black text-white"
                      >
                        {officerStatusText(app)}
                      </p>
                      <p className="mt-0.5 text-[12.5px] leading-snug font-bold text-ink-2">
                        {app.teamName} · {OFFICER_ROLE_LABELS[app.role]} · {app.applicantName}
                      </p>
                    </li>
                  ))}
                </ul>
              )}

              {/* 승인된 임원 — 오더지 작성 열기 안내 버튼 */}
              {approved && (
                <div
                  data-testid="officer-approved-card"
                  className="space-y-2 rounded-2xl border-2 border-gold/60 bg-gold/10 p-3"
                >
                  <p
                    data-testid="officer-approved-badge"
                    className="text-center text-[16px] leading-snug font-black text-gold"
                  >
                    {officerBadgeText(approved)}
                  </p>
                  <button
                    type="button"
                    data-testid="officer-open-lineup"
                    onClick={() => setLineupNote(true)}
                    className="flex min-h-[54px] w-full items-center justify-center gap-1.5 rounded-xl bg-gold px-3 text-[17px] font-black text-[#17120a] transition-[filter] hover:brightness-110 active:scale-[0.99] motion-reduce:active:scale-100"
                  >
                    <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
                    {OFFICER_OPEN_LINEUP_LABEL}
                  </button>
                  {lineupNote && (
                    <p
                      data-testid="officer-open-lineup-note"
                      role="status"
                      className="text-center text-[13px] leading-relaxed font-bold text-gold-soft"
                    >
                      {OFFICER_OPEN_LINEUP_NOTE}
                    </p>
                  )}
                </div>
              )}

              {/* 신규 신청 폼 */}
              <form
                data-testid="officer-apply-form"
                className="space-y-3 border-t border-line pt-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleSubmit();
                }}
              >
                <h3 className="text-[17px] leading-tight font-black text-gold-soft">
                  {OFFICER_APPLY_FORM_TITLE}
                </h3>

                <label className="block space-y-1.5">
                  <span className="block text-[14px] font-black text-slate-100">팀</span>
                  <select
                    data-testid="officer-team-select"
                    aria-label="팀 선택"
                    value={teamName}
                    onChange={(e) => {
                      setTeamName(e.target.value);
                      setSubmitMessage(null);
                    }}
                    className="min-h-[54px] w-full min-w-0 rounded-xl border-2 border-line bg-card-2 px-3 text-[16px] font-bold text-white outline-none focus:border-gold/60"
                  >
                    <option value="">팀 선택</option>
                    {teamGroups.map((group) => (
                      <optgroup
                        key={group.league || '기타'}
                        label={group.league ? `${group.league}리그` : '기타'}
                      >
                        {group.teams.map((t) => (
                          <option key={t.name} value={t.name}>
                            {t.name}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                  {sortedTeams.length === 0 && (
                    <span
                      data-testid="officer-teams-empty"
                      className="block text-[12.5px] leading-snug text-ink-3"
                    >
                      {OFFICER_NO_TEAMS_MESSAGE}
                    </span>
                  )}
                </label>

                <div className="space-y-1.5">
                  <span id="officer-role-label" className="block text-[14px] font-black text-slate-100">
                    직책
                  </span>
                  <div
                    className="grid grid-cols-3 gap-2"
                    role="group"
                    aria-labelledby="officer-role-label"
                  >
                    {OFFICER_ROLES.map((r) => {
                      const active = role === r;
                      return (
                        <button
                          key={r}
                          type="button"
                          data-testid={`officer-role-${r}`}
                          aria-pressed={active}
                          onClick={() => {
                            setRole(r);
                            setSubmitMessage(null);
                          }}
                          className={`flex min-h-[52px] min-w-0 items-center justify-center gap-1 rounded-xl border-2 px-1 text-[16px] font-black transition-colors active:scale-[0.98] motion-reduce:active:scale-100 ${
                            active
                              ? 'border-gold bg-gold/20 text-gold'
                              : 'border-line bg-card-2 text-white hover:border-gold/40'
                          }`}
                        >
                          {active && <Check className="h-4 w-4 shrink-0" aria-hidden="true" />}
                          {OFFICER_ROLE_LABELS[r]}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <label htmlFor="officer-name-input" className="block space-y-1.5">
                  <span className="block text-[14px] font-black text-slate-100">내 이름</span>
                  <input
                    id="officer-name-input"
                    data-testid="officer-name-input"
                    type="text"
                    maxLength={40}
                    autoComplete="name"
                    value={applicantName}
                    onChange={(e) => {
                      setApplicantName(e.target.value);
                      setSubmitMessage(null);
                    }}
                    placeholder="이름"
                    className="min-h-[54px] w-full min-w-0 rounded-xl border-2 border-line bg-canvas/60 px-3 text-[17px] font-bold text-white outline-none placeholder:text-ink-3 focus:border-gold/60"
                  />
                </label>

                {submitMessage && (
                  <p
                    data-testid="officer-submit-message"
                    role="status"
                    className={`rounded-xl px-3 py-2.5 text-[13.5px] leading-relaxed font-bold ${
                      submitMessage.kind === 'ok'
                        ? 'border border-emerald-400/40 bg-emerald-400/10 text-emerald-200'
                        : 'border border-rose-400/40 bg-rose-500/10 text-rose-200'
                    }`}
                  >
                    {submitMessage.text}
                  </p>
                )}

                <button
                  type="submit"
                  data-testid="officer-submit"
                  disabled={!canSubmit}
                  className="min-h-[58px] w-full rounded-2xl bg-gold text-[19px] font-black text-[#17120a] transition-[filter] hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-35 active:scale-[0.99] motion-reduce:active:scale-100"
                >
                  {submitting ? OFFICER_APPLY_SUBMITTING_LABEL : OFFICER_APPLY_SUBMIT_LABEL}
                </button>
              </form>
            </>
          )}
        </div>

        {/* ── 하단 고정 바: 정직한 안내 1줄 ── */}
        <div className="shrink-0 border-t border-line bg-[#0B1120] px-4 pt-2.5 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
          <p
            data-testid="officer-apply-note"
            className="text-center text-[12px] leading-relaxed text-ink-3"
          >
            {OFFICER_APPLY_TRUST_NOTE}
          </p>
        </div>
      </div>
    </div>
  );

  // 모달 바깥(모달 안 모달·스크롤 상자)에 갇히지 않도록 document.body 로 포털
  // · SSR(테스트)에서는 document 가 없으므로 그대로 마크업을 돌려준다.
  if (typeof document === 'undefined') return content;
  return createPortal(content, document.body);
}
