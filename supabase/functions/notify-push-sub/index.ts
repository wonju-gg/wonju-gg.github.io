// ============================================================================
// Supabase Edge Function — notify-push-sub
//   Database Webhook(public.push_subscriptions · INSERT / UPDATE / DELETE) →
//   관리자 텔레그램으로 "내 팀 알림 구독 변동" 알림 1통을 보낸다.
//
//   예)
//     ⭐ [WONJU.GG] 내 팀 알림 구독 변동!
//     - 구분: 신규 등록
//     - 팀: WOLVES(ON) > #17 원영식, 라인업(LINE-UP)(OFF) > 미선택
//
//   · 팀 목록 = all_team_ids(★ 내 팀 전체 ON+OFF · 최대 2팀) — 없으면 team_ids 로 폴백
//   · (ON)/(OFF) = team_ids(알림 ON 팀)에 포함되는지
//   · `> #17 원영식` = player_labels[teamId] — 없으면 `미선택`
//   · 구분 = INSERT 신규 등록 · UPDATE 팀 변경 / 내 이름 변경 · DELETE 구독 해제
//   · 개인정보 0건: endpoint · p256dh · auth 는 절대 텔레그램으로 보내지 않는다.
//   · 보안: Telegram 평문(parse_mode 미사용) · 사용자 입력(선수 이름)은 개행/제어문자/방향 제어문자 제거 ·
//     연속 공백 1칸 · 40자 제한 · 팀 키는 등록된 팀(all_team_ids)만 인정 → 메시지 줄 바꿈 인젝션 차단.
//   · Secrets: TELEGRAM_BOT_TOKEN · TELEGRAM_CHAT_ID (기존 그대로)
//   · 배포: Supabase 대시보드 Edge Functions → notify-push-sub → 아래 전체 붙여넣기 → Deploy
//           → Details → Verify JWT: OFF (Database Webhook 은 JWT 없이 호출)
// ============================================================================
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";

const SITE_BASE = "https://wonju-gg.github.io";
const MAX_TEAMS = 2;
const MAX_TEAM_NAME_LEN = 40;
const MAX_LABEL_LEN = 40;

/** 텔레그램 한 줄 안전 문자열 — 개행 · 제어문자 · 방향 제어문자 → 공백 · 연속 공백 1칸 · 앞뒤 공백 제거 · 길이 제한 */
function sanitizeLine(raw: unknown, maxLen: number): string {
  let s = String(raw ?? "");
  s = s.replace(
    /[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u2028\u2029\u202A-\u202E\u2066-\u2069\uFEFF]+/g,
    " "
  );
  s = s.replace(/\s+/g, " ").trim();
  if (s.length > maxLen) s = s.slice(0, maxLen).trim();
  return s;
}

/** 팀 ID 배열 → 앞뒤 공백 정리 · 빈 값 버림 · 중복 제거 · 최대 2팀 */
function toTeamIds(raw: unknown): string[] {
  const out: string[] = [];
  if (!Array.isArray(raw)) return out;
  for (const v of raw) {
    if (out.length >= MAX_TEAMS) break;
    const id = sanitizeLine(v, MAX_TEAM_NAME_LEN);
    if (id && !out.includes(id)) out.push(id);
  }
  return out;
}

/** player_labels(jsonb) → { [teamId]: '#17 원영식' } · 객체가 아니면 {} · 등록된 팀 키만 · 문자열 값만 · 40자 */
function parsePlayerLabels(raw: unknown, allowedTeamIds: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (Object.keys(out).length >= MAX_TEAMS) break;
    const key = sanitizeLine(k, MAX_TEAM_NAME_LEN);
    if (!key || Object.prototype.hasOwnProperty.call(out, key)) continue;
    if (!allowedTeamIds.includes(key)) continue; // 등록된 팀(★ 내 팀)의 라벨만 인정
    if (typeof v !== "string") continue;
    const label = sanitizeLine(v, MAX_LABEL_LEN);
    if (label) out[key] = label;
  }
  return out;
}

interface SubSnapshot {
  /** 알림 ON 팀(푸시 발송 대상 — send_web_push.py 가 읽는 team_ids) */
  teamIds: string[];
  /** ★ 내 팀 전체(ON+OFF) — all_team_ids 가 없으면 team_ids 로 폴백 · ON 팀은 항상 포함 */
  allTeamIds: string[];
  /** 팀 ID → 내 이름 라벨(`#17 원영식`) */
  playerLabels: Record<string, string>;
}

function snapshot(row: unknown): SubSnapshot {
  const r = (row && typeof row === "object" ? row : {}) as Record<string, unknown>;
  const teamIds = toTeamIds(r.team_ids);
  const rawAll = toTeamIds(r.all_team_ids);
  const allTeamIds: string[] = [];
  for (const id of [...rawAll, ...teamIds]) {
    if (allTeamIds.length >= MAX_TEAMS) break;
    if (id && !allTeamIds.includes(id)) allTeamIds.push(id);
  }
  const playerLabels = parsePlayerLabels(r.player_labels, allTeamIds);
  return { teamIds, allTeamIds, playerLabels };
}

function sameIds(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const x = [...a].sort();
  const y = [...b].sort();
  return x.every((v, i) => v === y[i]);
}

function sameLabels(a: Record<string, string>, b: Record<string, string>): boolean {
  const ka = Object.keys(a).sort();
  const kb = Object.keys(b).sort();
  if (ka.length !== kb.length) return false;
  return ka.every((k, i) => k === kb[i] && a[k] === b[k]);
}

/** 팀 표기: `WOLVES(ON) > #17 원영식, 라인업(LINE-UP)(OFF) > 미선택` */
function formatTeams(snap: SubSnapshot, nameMap: Record<string, string>): string {
  if (snap.allTeamIds.length === 0) return "(없음)";
  return snap.allTeamIds
    .map((id) => {
      const name =
        sanitizeLine(nameMap[id] ?? "", MAX_TEAM_NAME_LEN) || sanitizeLine(id, MAX_TEAM_NAME_LEN) || "내 팀";
      const state = snap.teamIds.includes(id) ? "ON" : "OFF";
      const label = snap.playerLabels[id] || "미선택";
      return `${name}(${state}) > ${label}`;
    })
    .join(", ");
}

/** 구분 라벨 — INSERT 신규 등록 · DELETE 구독 해제 · UPDATE 팀 변경 / 내 이름 변경 */
function changeLabel(type: string, next: SubSnapshot, prev: SubSnapshot): string {
  if (type === "INSERT") return "신규 등록";
  if (type === "DELETE") return "구독 해제";
  const teamsChanged = !sameIds(next.teamIds, prev.teamIds) || !sameIds(next.allTeamIds, prev.allTeamIds);
  if (teamsChanged) return "팀 변경";
  if (!sameLabels(next.playerLabels, prev.playerLabels)) return "내 이름 변경";
  return "변경";
}

async function loadTeamNames(): Promise<Record<string, string>> {
  const map: Record<string, string> = {};
  // 1순위: 최신 시즌 공식 팀명 (WOLVES, 라인업(LINE-UP) 등) — team_rankings_official.json
  try {
    const res = await fetch(`${SITE_BASE}/data/team_rankings_official.json`, {
      signal: AbortSignal.timeout(3000)
    });
    if (res.ok) {
      const data = await res.json();
      const latestSeason: Record<string, number> = {};
      for (const key of ["offense", "defense"]) {
        const rows = Array.isArray(data?.[key]) ? data[key] : [];
        for (const r of rows) {
          const id = sanitizeLine(r?.club_id ?? "", MAX_TEAM_NAME_LEN);
          const name = sanitizeLine(r?.team ?? "", MAX_TEAM_NAME_LEN);
          const season = Number(r?.season ?? 0);
          if (id && name && season >= (latestSeason[id] ?? 0)) {
            latestSeason[id] = season;
            map[id] = name;
          }
        }
      }
    }
  } catch {
    /* fallback below */
  }
  // 2순위: 보조 fallback (clubs.json)
  try {
    const res = await fetch(`${SITE_BASE}/data/games/clubs.json`, {
      signal: AbortSignal.timeout(2500)
    });
    if (res.ok) {
      const data = await res.json();
      for (const [k, c] of Object.entries(data ?? {}) as [string, Record<string, unknown>][]) {
        const id = sanitizeLine(c?.club_id ?? k, MAX_TEAM_NAME_LEN);
        if (id && !map[id]) {
          const names = Array.isArray(c?.names_seen) ? (c.names_seen as unknown[]) : [];
          const fallback = sanitizeLine(names[names.length - 1] ?? c?.latest_name ?? id, MAX_TEAM_NAME_LEN);
          map[id] = fallback || id;
        }
      }
    }
  } catch {
    /* ignore */
  }
  return map;
}

serve(async (req) => {
  let token = "";
  try {
    const body = await req.json().catch(() => null);
    const type = String(body?.type ?? "INSERT").toUpperCase();
    if (type !== "INSERT" && type !== "UPDATE" && type !== "DELETE") {
      return new Response("ignored type", { status: 200 });
    }

    const next = snapshot(body?.record);
    const prev = snapshot(body?.old_record);

    // UPDATE 인데 팀(ON/OFF · 전체)도 내 이름 라벨도 그대로면(단순 갱신) 무시
    if (type === "UPDATE") {
      const changed =
        !sameIds(next.teamIds, prev.teamIds) ||
        !sameIds(next.allTeamIds, prev.allTeamIds) ||
        !sameLabels(next.playerLabels, prev.playerLabels);
      if (!changed) return new Response("unchanged", { status: 200 });
    }

    token = (Deno.env.get("TELEGRAM_BOT_TOKEN") ?? "").trim();
    const chatId = (Deno.env.get("TELEGRAM_CHAT_ID") ?? "").trim();
    if (!token || !chatId) {
      return new Response("missing telegram secrets", { status: 500 });
    }

    const target = type === "DELETE" ? prev : next;
    const nameMap = await loadTeamNames();
    const text = [
      "⭐ [WONJU.GG] 내 팀 알림 구독 변동!",
      `- 구분: ${changeLabel(type, next, prev)}`,
      `- 팀: ${formatTeams(target, nameMap)}`
    ].join("\n");

    const tgRes = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true })
    });
    const tgText = await tgRes.text();
    return new Response(`tg_status=${tgRes.status} ok=${tgRes.ok} body=${tgText}`, {
      status: tgRes.ok ? 200 : 502
    });
  } catch (e) {
    // 오류 문자열에 봇 토큰이 섞여도 로그·응답에 노출되지 않게 마스킹
    const msg = String(e).split(token).join("***");
    return new Response(`error: ${msg}`, { status: 500 });
  }
});
