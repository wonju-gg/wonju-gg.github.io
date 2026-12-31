/**
 * 게임원 락커룸 구단 임원(감독·단장) — `public/data/team_officers.json` 로더/해석 순수 헬퍼.
 *
 * - `crawl_team_officers.py` 가 주간 배치에서 갱신하는 정적 JSON 을 lazy fetch(캐시)한다.
 * - 2026-12-30 사용자 확정: 신청 가능 직책은 `감독` · `단장` 2개(총무 제거).
 *   WOLVES(3085)는 크롤러 `MANUAL_OVERRIDES` 로 감독 이준석(#1) · 단장 김원섭(#52) 2명만 저장된다.
 * - 여기서는 저장된 원문 중 `감독` · `단장` 만 골라 조용한 이름 선택지로 내보낸다(방어적 필터 · 이름만 · 등번호·강조 문구 없음).
 * - 없는 이름(비선수·2027 신입 등)은 기존처럼 `내 이름` 직접 입력을 그대로 허용한다.
 */

import type { OfficerRole } from './officerAuth';

/** 조용한 이름 선택지로 노출하는 직책(순서 고정) */
export const ROSTER_OFFICER_ROLES = ['감독', '단장'] as const;
export type RosterOfficerRole = (typeof ROSTER_OFFICER_ROLES)[number];

export type TeamOfficer = {
  role: string;
  name: string;
  back_number?: string;
};

export type TeamOfficersTeam = {
  team_name: string;
  source?: string;
  staff: TeamOfficer[];
};

export type TeamOfficersData = {
  updated_at?: string;
  season?: number;
  teams: Record<string, TeamOfficersTeam>;
};

/** 직책 한글 라벨 → 신청 role 키 (감독→manager · 단장→president) */
const ROLE_LABEL_TO_APPLY_ROLE: Record<string, OfficerRole> = {
  감독: 'manager',
  단장: 'president'
};

function cleanText(raw: unknown, maxLen: number): string {
  return String(raw ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen)
    .trim();
}

/** 팀명 매칭용 키 — 소문자 + 공백·문장부호 제거 */
export function normalizeTeamOfficerKey(name: string): string {
  return String(name ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s\-_.·()/+]+/g, '');
}

function isDisplayRole(role: string): boolean {
  return (ROSTER_OFFICER_ROLES as readonly string[]).includes(role);
}

function normalizeOfficer(raw: unknown): TeamOfficer | null {
  if (!raw || typeof raw !== 'object') return null;
  const src = raw as Record<string, unknown>;
  const role = cleanText(src.role, 20);
  const name = cleanText(src.name, 30);
  if (!role || !name || !isDisplayRole(role)) return null;
  const num = cleanText(src.back_number, 3);
  const out: TeamOfficer = { role, name };
  if (/^\d{1,3}$/.test(num)) out.back_number = num;
  return out;
}

function roleOrder(role: string): number {
  const idx = (ROSTER_OFFICER_ROLES as readonly string[]).indexOf(role);
  return idx < 0 ? ROSTER_OFFICER_ROLES.length : idx;
}

/** 원본 JSON 검증·정규화 — 감독·단장 외 직책과 화이트리스트 밖 필드는 버린다. 실패 시 null */
export function normalizeTeamOfficers(raw: unknown): TeamOfficersData | null {
  if (!raw || typeof raw !== 'object') return null;
  const doc = raw as Record<string, unknown>;
  const teamsRaw = doc.teams;
  if (!teamsRaw || typeof teamsRaw !== 'object') return null;
  const teams: Record<string, TeamOfficersTeam> = {};
  for (const [cid, entryRaw] of Object.entries(teamsRaw as Record<string, unknown>)) {
    const cidKey = cleanText(cid, 20);
    if (!/^\d+$/.test(cidKey)) continue;
    if (!entryRaw || typeof entryRaw !== 'object') continue;
    const entry = entryRaw as Record<string, unknown>;
    const staff: TeamOfficer[] = [];
    const seen = new Set<string>();
    for (const officerRaw of Array.isArray(entry.staff) ? entry.staff : []) {
      const officer = normalizeOfficer(officerRaw);
      if (!officer) continue;
      const key = `${officer.role}|${officer.name}|${officer.back_number ?? ''}`;
      if (seen.has(key)) continue;
      seen.add(key);
      staff.push(officer);
    }
    staff.sort((a, b) => roleOrder(a.role) - roleOrder(b.role));
    const team: TeamOfficersTeam = {
      team_name: cleanText(entry.team_name, 60),
      staff
    };
    const source = cleanText(entry.source, 40);
    if (source) team.source = source;
    teams[cidKey] = team;
  }
  const out: TeamOfficersData = { teams };
  const updatedAt = cleanText(doc.updated_at, 40);
  if (updatedAt) out.updated_at = updatedAt;
  const season = Number(doc.season);
  if (Number.isFinite(season) && season > 0) out.season = season;
  return out;
}

/**
 * 선택한 팀의 락커룸 임원 찾기 — club_id 우선, 없으면 정규화 팀명(`team_name`) 일치.
 */
export function findTeamOfficers(
  data: TeamOfficersData | null | undefined,
  clubId?: string | null,
  teamName?: string | null
): TeamOfficersTeam | null {
  if (!data || !data.teams) return null;
  const cid = cleanText(clubId, 20);
  if (cid && data.teams[cid]) return data.teams[cid];
  const key = normalizeTeamOfficerKey(String(teamName ?? ''));
  if (!key) return null;
  for (const team of Object.values(data.teams)) {
    if (normalizeTeamOfficerKey(team.team_name) === key) return team;
  }
  return null;
}

/**
 * 화면에 보여 줄 락커룸 임원 목록(조용한 이름 선택지).
 * - `roleLabel` 이 있으면 그 직책(감독/단장)만 — WOLVES 에서 `총무` 를 고르면 빈 배열(0개).
 * - 없으면 감독 → 단장 순으로 모두.
 */
export function selectRosterOfficers(
  team: TeamOfficersTeam | null | undefined,
  roleLabel?: string | null
): TeamOfficer[] {
  if (!team || !Array.isArray(team.staff)) return [];
  const label = cleanText(roleLabel, 10);
  const list = team.staff.filter((o) => o && isDisplayRole(o.role) && (!label || o.role === label));
  return [...list].sort((a, b) => roleOrder(a.role) - roleOrder(b.role));
}

/** 락커룸 직책 라벨(감독/단장) → 신청 role 키. 매핑 없으면 null(총무 등은 신청 직책 아님) */
export function applyRoleForOfficerLabel(roleLabel: string): OfficerRole | null {
  return ROLE_LABEL_TO_APPLY_ROLE[cleanText(roleLabel, 10)] ?? null;
}

/**
 * 팀의 락커룸 등록 감독·단장 명단에서 이름이 정확히 일치하는 1명을 찾는다(공백 정리 후 완전 일치).
 * · 목록에 없는 이름·빈 이름은 null — 화면에는 이 함수의 결과 유무만 쓰고 명단 자체는 출력하지 않는다.
 */
export function matchTeamOfficerName(
  team: TeamOfficersTeam | null | undefined,
  name: string | null | undefined
): TeamOfficer | null {
  const target = cleanText(name, 30);
  if (!target || !team || !Array.isArray(team.staff)) return null;
  const staff = selectRosterOfficers(team, null);
  return staff.find((o) => o.name === target) ?? null;
}

/** 팀(club_id · 팀명)의 락커룸 감독·단장 명단과 이름이 일치하는지 — 매칭된 임원 반환(없으면 null) */
export function findOfficerMatch(
  data: TeamOfficersData | null | undefined,
  clubId: string | null | undefined,
  teamName: string | null | undefined,
  name: string | null | undefined
): TeamOfficer | null {
  return matchTeamOfficerName(findTeamOfficers(data, clubId, teamName), name);
}
