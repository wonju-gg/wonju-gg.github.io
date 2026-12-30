// ============================================================================
// Supabase Edge Function — send-lineup-push
//   · 승인된 팀 운영진(감독·총무·단장)이 작성한 오더지를 등록 팀원들에게
//     개인화 Web Push로 즉시 발송한다.
//   · 보안:
//     1) Authorization Bearer JWT 로 사용자 검증(auth.getUser)
//     2) officer_applications(status='approved') 팀 권한 검증 (+ 관리자 예외)
//     3) 팀당 60초 재발송 쿨다운(연타 스팸 방지)
//     4) https:// + 허용 Web Push 호스트 화이트리스트(SSRF 방어)
//     5) 404/410 만료 구독 자동 정리(push_subscription = null)
// ============================================================================

import { createClient } from 'npm:@supabase/supabase-js@2';
import webpush from 'npm:web-push@3.6.7';

const ALLOWED_ORIGINS = new Set([
  'https://wonju-gg.github.io',
  'http://localhost:5173',
  'http://127.0.0.1:5173'
]);

const EXACT_PUSH_HOSTS = new Set([
  'fcm.googleapis.com',
  'android.googleapis.com',
  'updates.push.services.mozilla.com',
  'push.services.mozilla.com'
]);

const SUFFIX_PUSH_HOSTS = [
  '.push.apple.com',
  '.notify.windows.com',
  '.push.services.mozilla.com',
  '.push.samsungosp.com'
];

const POSITION_LABELS: Record<string, string> = {
  P: '투수(P)',
  C: '포수(C)',
  '1B': '1루수(1B)',
  '2B': '2루수(2B)',
  '3B': '3루수(3B)',
  SS: '유격수(SS)',
  LF: '좌익수(LF)',
  CF: '중견수(CF)',
  RF: '우익수(RF)',
  DH: '지명타자(DH)'
};

const COOLDOWN_MS = 60_000;
const SITE_ORIGIN = 'https://wonju-gg.github.io';

type LineupSlot = {
  player_id?: string | null;
  name?: string;
  back_number?: string | null;
  position?: string;
};

type PushSubscriptionJson = {
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
};

function corsHeaders(origin: string | null): Record<string, string> {
  const allow = origin && ALLOWED_ORIGINS.has(origin) ? origin : SITE_ORIGIN;
  return {
    'Access-Control-Allow-Origin': allow,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin'
  };
}

function jsonResponse(
  body: Record<string, unknown>,
  status: number,
  origin: string | null
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders(origin),
      'Content-Type': 'application/json; charset=utf-8'
    }
  });
}

function isAllowedPushHost(endpoint: string): boolean {
  try {
    const u = new URL(endpoint);
    if (u.protocol !== 'https:' || u.username || u.password || u.port) return false;
    const host = u.hostname.toLowerCase();
    if (EXACT_PUSH_HOSTS.has(host)) return true;
    return SUFFIX_PUSH_HOSTS.some((suffix) => host.endsWith(suffix) && host.length > suffix.length);
  } catch {
    return false;
  }
}

function parseSubscription(raw: unknown): PushSubscriptionJson | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const endpoint = typeof r.endpoint === 'string' ? r.endpoint.trim() : '';
  const keys = r.keys && typeof r.keys === 'object' ? (r.keys as Record<string, unknown>) : null;
  const p256dh = typeof keys?.p256dh === 'string' ? keys.p256dh.trim() : '';
  const auth = typeof keys?.auth === 'string' ? keys.auth.trim() : '';
  if (!endpoint || !p256dh || !auth || !isAllowedPushHost(endpoint)) return null;
  return { endpoint, keys: { p256dh, auth } };
}

function formatDateShort(isoDate: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDate || '').trim());
  if (!m) return isoDate || '';
  const month = Number(m[2]);
  const day = Number(m[3]);
  const days = ['일', '월', '화', '수', '목', '금', '토'];
  const dt = new Date(`${isoDate}T00:00:00+09:00`);
  const dow = Number.isNaN(dt.getTime()) ? '' : `(${days[dt.getUTCDay()]})`;
  return `${month}/${day}${dow}`;
}

function buildPersonalRoleLine(
  member: { player_id: string | null; player_name: string },
  slots: LineupSlot[],
  pitcherId: string | null,
  pitcherName: string
): string {
  const mPid = (member.player_id || '').trim();
  const mName = (member.player_name || '').trim();

  // 1) 공식 선수 ID 일치 우선
  let idx = -1;
  if (mPid) {
    idx = slots.findIndex((s) => String(s?.player_id || '').trim() === mPid);
  }
  // 2) 신입(player_id 없음) 또는 슬롯에 ID 미기재 시 이름 폴백
  if (idx < 0 && mName) {
    idx = slots.findIndex((s) => {
      const sPid = String(s?.player_id || '').trim();
      if (mPid && sPid && mPid !== sPid) return false;
      return String(s?.name || '').trim() === mName;
    });
  }

  if (idx >= 0) {
    const pos = String(slots[idx]?.position || '').trim();
    const posLabel = pos && POSITION_LABELS[pos] ? POSITION_LABELS[pos] : '포지션 미정';
    return `내 자리: ${idx + 1}번 타자 · ${posLabel}`;
  }

  const pPid = (pitcherId || '').trim();
  const pName = (pitcherName || '').trim();
  const isPitcher =
    (mPid && pPid && mPid === pPid) ||
    (!mPid && mName && pName && mName === pName) ||
    (mPid && !pPid && mName && pName && mName === pName);

  if (isPitcher) {
    return '내 자리: 선발 투수(P)';
  }
  return '대기 명단 (터치해서 전체 오더 보기)';
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get('origin');
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders(origin) });
  }
  if (req.method !== 'POST') {
    return jsonResponse({ ok: false, error: 'METHOD_NOT_ALLOWED' }, 405, origin);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
  const vapidPublic = Deno.env.get('VAPID_PUBLIC_KEY') || '';
  const vapidPrivate = Deno.env.get('VAPID_PRIVATE_KEY') || '';
  const vapidSubject = Deno.env.get('VAPID_SUBJECT') || `${SITE_ORIGIN}/`;

  if (!supabaseUrl || !serviceKey || !vapidPublic || !vapidPrivate) {
    return jsonResponse({ ok: false, error: 'SERVER_MISCONFIGURED' }, 500, origin);
  }

  const authHeader = req.headers.get('authorization') || '';
  const jwt = authHeader.replace(/^Bearer\s+/i, '').trim();
  if (!jwt) {
    return jsonResponse({ ok: false, error: 'UNAUTHORIZED' }, 401, origin);
  }

  const body = await req.json().catch(() => null);
  const lineupId = typeof body?.lineup_id === 'string' ? body.lineup_id.trim() : '';
  const revisedFlag = body?.revised === true;
  if (!lineupId) {
    return jsonResponse({ ok: false, error: 'MISSING_LINEUP_ID' }, 400, origin);
  }

  const adminClient = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false }
  });

  // 1) JWT 사용자 확인
  const { data: userData, error: userErr } = await adminClient.auth.getUser(jwt);
  if (userErr || !userData?.user?.id) {
    return jsonResponse({ ok: false, error: 'UNAUTHORIZED' }, 401, origin);
  }
  const callerId = userData.user.id;

  // 2) 오더지 조회
  const { data: lineup, error: lineupErr } = await adminClient
    .from('team_lineups')
    .select('*')
    .eq('id', lineupId)
    .maybeSingle();

  if (lineupErr || !lineup) {
    return jsonResponse({ ok: false, error: 'LINEUP_NOT_FOUND' }, 404, origin);
  }

  // 3) 승인된 팀 운영진 권한 확인 (감독·총무·단장 동일 권한 + 관리자 예외)
  const { data: officerRow } = await adminClient
    .from('officer_applications')
    .select('id')
    .eq('user_id', callerId)
    .eq('team_id', lineup.team_id)
    .eq('status', 'approved')
    .limit(1)
    .maybeSingle();

  let isAdmin = false;
  if (!officerRow) {
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY') || serviceKey;
    const userClient = createClient(supabaseUrl, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${jwt}` } }
    });
    const { data: adminCheck } = await userClient.rpc('is_wonju_admin');
    isAdmin = adminCheck === true;
  }

  if (!officerRow && !isAdmin) {
    return jsonResponse({ ok: false, error: 'FORBIDDEN' }, 403, origin);
  }

  // 4) 팀당 60초 재발송 쿨다운 — 발송 전에 원자적으로 선점(동시 연타 TOCTOU 차단)
  const nowIso = new Date().toISOString();
  const { data: claimData, error: claimErr } = await adminClient.rpc('claim_team_push_cooldown', {
    p_team_id: lineup.team_id,
    p_cooldown_seconds: Math.round(COOLDOWN_MS / 1000)
  });
  if (!claimErr && claimData && typeof claimData === 'object') {
    const allowed = (claimData as Record<string, unknown>).allowed === true;
    if (!allowed) {
      const waitSec = Number((claimData as Record<string, unknown>).wait_seconds ?? 60);
      return jsonResponse(
        { ok: false, error: 'COOLDOWN', wait_seconds: Math.max(1, waitSec) },
        429,
        origin
      );
    }
  } else {
    // 1-2단계 SQL 미적용 환경 폴백: team_lineups.sent_at 검사 후 발송 전에 즉시 선점
    const { data: recentSent } = await adminClient
      .from('team_lineups')
      .select('sent_at')
      .eq('team_id', lineup.team_id)
      .eq('status', 'sent')
      .not('sent_at', 'is', null)
      .order('sent_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (recentSent?.sent_at) {
      const elapsed = Date.now() - Date.parse(recentSent.sent_at);
      if (Number.isFinite(elapsed) && elapsed >= 0 && elapsed < COOLDOWN_MS) {
        const waitSec = Math.ceil((COOLDOWN_MS - elapsed) / 1000);
        return jsonResponse(
          { ok: false, error: 'COOLDOWN', wait_seconds: waitSec },
          429,
          origin
        );
      }
    }
  }

  // 발송 전에 오더지 상태·sent_at 선점 기록 (동시 요청 레이스 최소화)
  const isRevised = revisedFlag || lineup.revised === true;
  await adminClient
    .from('team_lineups')
    .update({
      status: 'sent',
      revised: isRevised,
      sent_at: nowIso,
      sent_by: callerId,
      updated_by: callerId,
      updated_at: nowIso
    })
    .eq('id', lineup.id);

  // 5) 등록 팀원 조회 & 개인화 푸시 발송
  const { data: members, error: membersErr } = await adminClient
    .from('team_members')
    .select('id, player_id, player_name, push_subscription')
    .eq('team_id', lineup.team_id);

  if (membersErr) {
    return jsonResponse({ ok: false, error: 'MEMBERS_FETCH_FAILED' }, 500, origin);
  }

  webpush.setVapidDetails(vapidSubject, vapidPublic, vapidPrivate);

  const memberList = Array.isArray(members) ? members : [];
  const slots: LineupSlot[] = Array.isArray(lineup.slots) ? lineup.slots : [];
  const title = `${isRevised ? '[수정] ' : ''}⚾ ${lineup.team_name} 선발 오더지`;
  const whenLine = [
    formatDateShort(lineup.game_date),
    lineup.game_time || '',
    lineup.field || ''
  ]
    .filter(Boolean)
    .join(' ');
  const clickUrl = `${SITE_ORIGIN}/?lineup=${encodeURIComponent(lineup.id)}`;

  let pushReady = 0;
  let sent = 0;
  let failed = 0;
  const expiredMemberIds: string[] = [];
  const failedCodes: number[] = [];

  await Promise.all(
    memberList.map(async (m) => {
      const sub = parseSubscription(m.push_subscription);
      if (!sub) return;
      pushReady += 1;

      const roleLine = buildPersonalRoleLine(
        { player_id: m.player_id, player_name: m.player_name },
        slots,
        lineup.pitcher_id,
        lineup.pitcher_name
      );
      const payload = JSON.stringify({
        title,
        body: `${whenLine} · ${roleLine}`,
        url: clickUrl,
        tag: `wgg-lineup-${lineup.id}`
      });

      try {
        await webpush.sendNotification(sub, payload, {
          TTL: 60 * 60 * 12,
          urgency: 'high'
        });
        sent += 1;
      } catch (err: unknown) {
        const statusCode =
          typeof err === 'object' && err !== null && 'statusCode' in err
            ? Number((err as { statusCode?: number }).statusCode)
            : 0;
        const errMsg = err instanceof Error ? err.message : String(err ?? '');
        console.error('[send-lineup-push] push failed', { memberId: m.id, statusCode, errMsg });
        if (statusCode === 404 || statusCode === 410) {
          expiredMemberIds.push(m.id);
        }
        failedCodes.push(Number.isFinite(statusCode) ? statusCode : 0);
        failed += 1;
      }
    })
  );

  // 6) 만료 구독 정리
  if (expiredMemberIds.length > 0) {
    await adminClient
      .from('team_members')
      .update({ push_subscription: null, updated_at: new Date().toISOString() })
      .in('id', expiredMemberIds);
  }

  // 7) 오더지 발송 상태는 발송 전 단계에서 이미 선점 기록됨
  return jsonResponse(
    {
      ok: true,
      lineup_id: lineup.id,
      total_members: memberList.length,
      push_ready: pushReady,
      sent,
      failed,
      failed_codes: failedCodes,
      cleaned: expiredMemberIds.length,
      sent_at: nowIso
    },
    200,
    origin
  );
});
