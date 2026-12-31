import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// 2026-12-31 — ★ 내 팀 텔레그램 알림 `팀(ON/OFF) > #등번호 이름` 연동
//   · supabase/functions/notify-push-sub/index.ts (신규 — all_team_ids · player_labels 표시)
//   · docs/web-push-supabase-setup.md 1-2단계 통합 SQL (all_team_ids · player_labels · push_sub_upsert 6인자)
//   · 프런트(webPush · myTeamNotify · MyTeamsModal) 는 p_player_labels 를 RPC 로 전달
const EDGE = readFileSync('supabase/functions/notify-push-sub/index.ts', 'utf8');
// 주석을 뺀 실행 코드 — 개인정보 문자열이 코드에 등장하지 않는지 검사할 때 쓴다
const EDGE_CODE = EDGE.split('\n')
  .filter((line) => !/^\s*\/\//.test(line))
  .join('\n');
const DOC = readFileSync('docs/web-push-supabase-setup.md', 'utf8');
const WEB_PUSH = readFileSync('src/features/wonju/webPush.ts', 'utf8');
const MY_TEAM_NOTIFY = readFileSync('src/features/wonju/myTeamNotify.ts', 'utf8');
const MODAL = readFileSync('src/features/wonju/components/MyTeamsModal.tsx', 'utf8');

describe('notify-push-sub Edge Function — `WOLVES(ON) > #17 원영식, 라인업(OFF) > 미선택`', () => {
  it('헤더 — [WONJU.GG] 내 팀 알림 구독 변동 · 구분 · 팀 형식 그대로', () => {
    expect(EDGE).toContain('⭐ [WONJU.GG] 내 팀 알림 구독 변동!');
    expect(EDGE).toContain('`- 구분: ${changeLabel(type, next, prev)}`');
    expect(EDGE).toContain('`- 팀: ${formatTeams(target, nameMap)}`');
  });

  it('all_team_ids(★ 내 팀 전체) 우선 · 없으면 team_ids 폴백 · 최대 2팀 · ON 팀은 항상 전체에 포함', () => {
    expect(EDGE).toContain('toTeamIds(r.all_team_ids)');
    expect(EDGE).toContain('for (const id of [...rawAll, ...teamIds])');
    expect(EDGE).toContain('if (allTeamIds.length >= MAX_TEAMS) break;');
    expect(EDGE).toContain('const MAX_TEAMS = 2;');
  });

  it('ON/OFF 표시 = team_ids 포함 여부 · 내 이름 라벨 = player_labels[teamId] · 없으면 `미선택`', () => {
    expect(EDGE).toContain('const state = snap.teamIds.includes(id) ? "ON" : "OFF";');
    expect(EDGE).toContain('const label = snap.playerLabels[id] || "미선택";');
    expect(EDGE).toContain('return `${name}(${state}) > ${label}`;');
    expect(EDGE).toContain('.join(", ")');
  });

  it('구분 — INSERT 신규 등록 · UPDATE 팀 변경 / 내 이름 변경 · DELETE 구독 해제 · 변화 없으면 무시', () => {
    expect(EDGE).toContain('if (type === "INSERT") return "신규 등록";');
    expect(EDGE).toContain('if (type === "DELETE") return "구독 해제";');
    expect(EDGE).toContain('if (teamsChanged) return "팀 변경";');
    expect(EDGE).toContain('if (!sameLabels(next.playerLabels, prev.playerLabels)) return "내 이름 변경";');
    // UPDATE 인데 team_ids · all_team_ids · player_labels 셋 다 그대로면 unchanged
    expect(EDGE).toContain('!sameIds(next.teamIds, prev.teamIds) ||');
    expect(EDGE).toContain('!sameIds(next.allTeamIds, prev.allTeamIds) ||');
    expect(EDGE).toContain('!sameLabels(next.playerLabels, prev.playerLabels);');
    expect(EDGE).toContain('if (!changed) return new Response("unchanged", { status: 200 });');
  });

  it('팀명 매핑 — team_rankings_official.json 최신 시즌 1순위 · clubs.json 보조 · 없으면 team ID', () => {
    expect(EDGE).toContain('https://wonju-gg.github.io');
    expect(EDGE).toContain('/data/team_rankings_official.json');
    expect(EDGE).toContain('/data/games/clubs.json');
    expect(EDGE).toContain('for (const key of ["offense", "defense"])');
    expect(EDGE).toContain('sanitizeLine(id, MAX_TEAM_NAME_LEN) || "내 팀"');
  });

  it('보안 — 개행/제어문자 → 공백 · 40자 제한 · 등록 팀 키만 인정 · 개인정보(endpoint/키) 미전송 · 토큰 마스킹', () => {
    expect(EDGE).toContain('[\\u0000-\\u001F\\u007F-\\u009F\\u200B-\\u200F\\u2028\\u2029\\u202A-\\u202E\\u2066-\\u2069\\uFEFF]+');
    expect(EDGE).toContain('s = s.replace(/\\s+/g, " ").trim();');
    expect(EDGE).toContain('const MAX_LABEL_LEN = 40;');
    expect(EDGE).toContain('if (!allowedTeamIds.includes(key)) continue;');
    expect(EDGE).toContain('if (typeof v !== "string") continue;');
    // 기기 구독 정보는 이 함수의 실행 코드에 아예 등장하지 않는다(개인정보 0건)
    expect(EDGE_CODE).not.toContain('p256dh');
    expect(EDGE_CODE).not.toContain('endpoint');
    expect(EDGE_CODE).not.toContain('auth');
    // Telegram 평문 전송 · 토큰 마스킹
    expect(EDGE).toContain('body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true })');
    expect(EDGE).toContain('const msg = String(e).split(token).join("***");');
  });

  it('환경변수 — 기존 TELEGRAM_BOT_TOKEN · TELEGRAM_CHAT_ID 그대로 · Deno serve 형식', () => {
    expect(EDGE).toContain('Deno.env.get("TELEGRAM_BOT_TOKEN")');
    expect(EDGE).toContain('Deno.env.get("TELEGRAM_CHAT_ID")');
    expect(EDGE).toContain('import { serve } from "https://deno.land/std@0.168.0/http/server.ts";');
    expect(EDGE).toContain('body?.record');
    expect(EDGE).toContain('body?.old_record');
  });
});

describe('docs — 통합 SQL (all_team_ids · player_labels · push_sub_upsert 6인자)', () => {
  const sqlStart = DOC.indexOf('## 1-2단계 — `all_team_ids` · `player_labels`');
  const sqlEnd = DOC.indexOf('## 1-3단계 — Edge Function');
  const section = DOC.slice(sqlStart, sqlEnd);

  it('컬럼 2종 add column if not exists · idempotent', () => {
    expect(section).toContain('add column if not exists all_team_ids text[] not null default \'{}\'');
    expect(section).toContain('add column if not exists player_labels jsonb not null default \'{}\'::jsonb');
    expect(section).toContain('alter table public.push_subscriptions enable row level security;');
  });

  it('구버전 4인자 · 5인자 오버로드 drop → 6인자 SECURITY DEFINER 함수 하나만', () => {
    expect(section).toContain('drop function if exists public.push_sub_upsert(text, text, text, text[]);');
    expect(section).toContain('drop function if exists public.push_sub_upsert(text, text, text, text[], text[]);');
    expect(section).toContain('p_all_team_ids text[] default \'{}\'::text[],');
    expect(section).toContain('p_player_labels jsonb default \'{}\'::jsonb');
    expect(section).toContain('security definer');
    expect(section).toContain('set search_path = public, pg_temp');
  });

  it('player_labels 방어 — 객체만 · 등록 팀 키만 · 문자열만 · 제어문자 공백 · 40자 · 최대 2개', () => {
    expect(section).toContain("jsonb_typeof(p_player_labels) = 'object'");
    expect(section).toContain("jsonb_typeof(e.value) = 'string'");
    expect(section).toContain('and btrim(e.key) = any (v_all_teams)');
    expect(section).toContain("'[[:cntrl:]]'");
    expect(section).toContain("'\\s+', ' ', 'g'");
    expect(section).toContain('40');
    expect(section).toContain('limit 2');
  });

  it('권한 — push_sub_upsert 6인자만 anon·authenticated 실행 · 테이블은 anon/authenticated 직접 SELECT 불가 유지', () => {
    expect(section).toContain('revoke all on function public.push_sub_upsert(text, text, text, text[], text[], jsonb) from public;');
    expect(section).toContain(
      'grant execute on function public.push_sub_upsert(text, text, text, text[], text[], jsonb) to anon, authenticated, service_role;'
    );
    expect(section).toContain('revoke all on public.push_subscriptions from anon, authenticated;');
    expect(section).toContain('grant all on public.push_subscriptions to service_role;');
    expect(section).toContain('alter table public.push_subscriptions enable row level security;');
    expect(section).toContain("notify pgrst, 'reload schema';");
    // 발송 스크립트는 여전히 team_ids 만 읽는다
    const push = readFileSync('scripts/send_web_push.py', 'utf8');
    expect(push).not.toContain('player_labels');
    expect(push).not.toContain('all_team_ids');
  });
});

describe('프런트 연동 — p_player_labels 전송 배선', () => {
  it('webPush.ts — p_player_labels 정리(최대 2 · 40자 · 등록 팀 키만) · 6→5→4인자 폴백', () => {
    expect(WEB_PUSH).toContain('p_player_labels: PushPlayerLabels;');
    expect(WEB_PUSH).toContain('export const PUSH_PLAYER_LABEL_MAX_LEN = 40;');
    expect(WEB_PUSH).toContain('export const PUSH_PLAYER_LABEL_MAX_TEAMS = 2;');
    expect(WEB_PUSH).toContain('normalizePlayerLabels(playerLabels, p_all_team_ids)');
    expect(WEB_PUSH).toContain('const { p_player_labels: _omitLabels, ...fiveArgs } = payload;');
    expect(WEB_PUSH).toContain('const { p_all_team_ids: _omitAll, ...fourArgs } = fiveArgs;');
    expect(WEB_PUSH).toContain('export async function updatePushTeams(');
    expect(WEB_PUSH).toContain('playerLabels?: PushPlayerLabels');
  });

  it('myTeamNotify.ts — 로스터 내 이름 → teamAlertId 키 라벨 맵 → applyPushSync 세 번째 인자', () => {
    expect(MY_TEAM_NOTIFY).toContain('export function getPlayerLabels(');
    expect(MY_TEAM_NOTIFY).toContain('const label = formatMyTeamPlayerChip(picked);');
    expect(MY_TEAM_NOTIFY).toContain('playerLabels?: PushPlayerLabels;');
    expect(MY_TEAM_NOTIFY).toContain('deps.update(plan.teamIds, allTeamIds, playerLabels)');
    expect(MY_TEAM_NOTIFY).toContain('deps.subscribe(plan.teamIds, allTeamIds, playerLabels)');
  });

  it('MyTeamsModal.tsx — 저장 시 로스터 내 이름(savedPlayerMap)을 planPushSync → subscribeTeamPush/updatePushTeams 로 전달', () => {
    expect(MODAL).toContain('const savedPlayerMap = saveMyTeamPlayersForTeams(nextTeams, playerDraft);');
    expect(MODAL).toContain('planPushSync(nextTeams, effMap, { enabled: push.enabled, canEnable: push.canEnable }, savedPlayerMap)');
    expect(MODAL).toContain('subscribe: (ids, all, labels) => subscribeTeamPush(ids, all, labels)');
    expect(MODAL).toContain('update: (ids, all, labels) => updatePushTeams(ids, all, labels)');
  });
});
