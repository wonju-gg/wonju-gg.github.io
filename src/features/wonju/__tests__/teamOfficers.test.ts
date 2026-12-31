import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  ROSTER_OFFICER_ROLES,
  applyRoleForOfficerLabel,
  findTeamOfficers,
  normalizeTeamOfficerKey,
  normalizeTeamOfficers,
  selectRosterOfficers,
  type TeamOfficersData
} from '../teamOfficers';
import {
  APPLYABLE_OFFICER_ROLES,
  OFFICER_APPLY_TITLE,
  OFFICER_APPLY_GUIDE,
  OFFICER_HOME_QUIET_LINK,
  OFFICER_MODAL_LINK,
  OFFICER_ROLE_LABELS,
  OFFICER_ROLES
} from '../officerAuth';

const SAMPLE = {
  updated_at: '2026-12-30T17:40:00+09:00',
  season: 2026,
  teams: {
    '3085': {
      team_name: 'WOLVES',
      source: 'manual_override_2027',
      staff: [
        { role: '감독', name: '이준석', back_number: '1', phone: '010-0000-0000' },
        { role: '단장', name: '김원섭', back_number: '52' }
      ]
    },
    '37461': {
      team_name: '원주다저스',
      staff: [
        { role: '단장', name: '조철운', back_number: '48' },
        { role: '감독', name: '김윤기', back_number: '01' },
        { role: '총무', name: '옛총무', back_number: '9' }
      ]
    },
    bad: { team_name: '이상한키', staff: [{ role: '감독', name: '누군가' }] }
  }
};

describe('teamOfficers — 게임원 락커룸 구단 임원(감독·단장) 해석', () => {
  it('직책은 감독·단장 2개만 — 총무·마스터 등 비노출 직책과 화이트리스트 밖 필드는 버린다', () => {
    expect(ROSTER_OFFICER_ROLES).toEqual(['감독', '단장']);
    const doc = normalizeTeamOfficers(SAMPLE)!;
    expect(doc.season).toBe(2026);
    expect(Object.keys(doc.teams).sort()).toEqual(['3085', '37461']);
    const wolves = doc.teams['3085'];
    expect(wolves.source).toBe('manual_override_2027');
    expect(wolves.staff).toEqual([
      { role: '감독', name: '이준석', back_number: '1' },
      { role: '단장', name: '김원섭', back_number: '52' }
    ]);
    // phone 같은 추가 필드는 절대 남지 않는다
    expect(JSON.stringify(doc)).not.toContain('010-0000-0000');
    // 입력 순서(단장→감독)와 무관하게 감독 → 단장 순 · 총무 제거
    expect(doc.teams['37461'].staff.map((o) => `${o.role}:${o.name}`)).toEqual([
      '감독:김윤기',
      '단장:조철운'
    ]);
    expect(JSON.stringify(doc)).not.toContain('총무');
  });

  it('잘못된 입력은 null · 빈 팀은 그대로 통과', () => {
    expect(normalizeTeamOfficers(null)).toBeNull();
    expect(normalizeTeamOfficers({})).toBeNull();
    expect(normalizeTeamOfficers({ teams: 'x' })).toBeNull();
    const doc = normalizeTeamOfficers({ teams: { '3290': { team_name: '평창쉬리야구단', staff: [] } } })!;
    expect(doc.teams['3290']).toEqual({ team_name: '평창쉬리야구단', staff: [] });
  });

  it('findTeamOfficers — club_id 우선, 없으면 정규화 팀명 일치', () => {
    const doc = normalizeTeamOfficers(SAMPLE)!;
    expect(findTeamOfficers(doc, '3085', '아무이름')?.team_name).toBe('WOLVES');
    expect(findTeamOfficers(doc, '', '원주 다저스')?.team_name).toBe('원주다저스');
    expect(findTeamOfficers(doc, '99999', '없는팀')).toBeNull();
    expect(normalizeTeamOfficerKey('T. Athletics')).toBe(normalizeTeamOfficerKey('t athletics'));
  });

  it('selectRosterOfficers — 고른 직책만 · WOLVES 총무는 빈 칩(0개) · 직책 미선택 시 감독→단장', () => {
    const doc = normalizeTeamOfficers(SAMPLE)!;
    const wolves = findTeamOfficers(doc, '3085', 'WOLVES');
    expect(selectRosterOfficers(wolves, '감독').map((o) => o.name)).toEqual(['이준석']);
    expect(selectRosterOfficers(wolves, '단장').map((o) => o.name)).toEqual(['김원섭']);
    expect(selectRosterOfficers(wolves, '총무')).toEqual([]);
    expect(selectRosterOfficers(wolves, null).map((o) => o.role)).toEqual(['감독', '단장']);
    expect(selectRosterOfficers(null, '감독')).toEqual([]);
  });

  it('조용한 이름 선택지는 이름만 — 등번호·"등록:" 강조 문구를 만들지 않는다', () => {
    const doc = normalizeTeamOfficers(SAMPLE)!;
    const wolves = findTeamOfficers(doc, '3085', 'WOLVES');
    expect(selectRosterOfficers(wolves, '감독').map((o) => o.name)).toEqual(['이준석']);
    expect(selectRosterOfficers(wolves, '단장').map((o) => o.name)).toEqual(['김원섭']);
    const mod = readFileSync('src/features/wonju/teamOfficers.ts', 'utf8');
    expect(mod).not.toContain('게임원 락커룸 등록');
    expect(mod).not.toContain('officerChipLabel');
    expect(mod).not.toContain('rosterPickNote');
  });

  it('직책 라벨→신청 role 매핑은 감독·단장만 (총무는 null)', () => {
    expect(applyRoleForOfficerLabel('감독')).toBe('manager');
    expect(applyRoleForOfficerLabel('단장')).toBe('president');
    expect(applyRoleForOfficerLabel('총무')).toBeNull();
  });

  it('실제 public/data/team_officers.json — 2026 전체 팀 · 감독·단장만 · WOLVES 오버라이드 2명', () => {
    const raw = JSON.parse(readFileSync('public/data/team_officers.json', 'utf8'));
    const doc = normalizeTeamOfficers(raw) as TeamOfficersData;
    expect(doc.season).toBe(2026);
    expect(Object.keys(doc.teams).length).toBeGreaterThanOrEqual(30);
    for (const [cid, team] of Object.entries(doc.teams)) {
      for (const officer of team.staff) {
        expect(['감독', '단장'], cid).toContain(officer.role);
      }
    }
    const wolves = doc.teams['3085'];
    expect(wolves.source).toBe('manual_override_2027');
    expect(wolves.staff.map((o) => `${o.role}:${o.name}:#${o.back_number ?? ''}`)).toEqual([
      '감독:이준석:#1',
      '단장:김원섭:#52'
    ]);
    expect(JSON.stringify(raw)).not.toContain('총무');
    expect(selectRosterOfficers(wolves, '총무')).toEqual([]);
  });

  it('실제 public/data/team_officers.json — 2027 참가신청 공식 댓글(post_idx=861235) 13팀 반영', () => {
    const raw = JSON.parse(readFileSync('public/data/team_officers.json', 'utf8'));
    const doc = normalizeTeamOfficers(raw) as TeamOfficersData;
    const expected: Record<string, string[]> = {
      '7990': ['감독:정해창:#5', '단장:정해창:#5'],
      '3427': ['감독:오창기:#97', '단장:오창기:#97'],
      '16776': ['감독:이성주:#10', '단장:김태현:#22'],
      '42267': ['감독:조성신:#74', '단장:박혁순:#16'],
      '3290': ['감독:함호식:#16', '단장:김형규:#33'],
      '42133': ['감독:김진원:#46', '단장:임영민:#2'],
      '42204': ['감독:구본웅:#0', '단장:최광준:#2'],
      '8091': ['감독:황희중:#7', '단장:이창기:#24'],
      '39876': ['감독:이장희:#18', '단장:이석희:#17'],
      '19215': ['감독:유웅선:#2', '단장:홍선호:#41'],
      '1435': ['감독:임병선:#47', '단장:김형일:#33'],
      '37216': ['감독:윤석영:#22', '단장:이학수:#63'],
      '32698': ['감독:임성수:#22', '단장:김용근:#47']
    };
    for (const [cid, lines] of Object.entries(expected)) {
      const team = doc.teams[cid];
      expect(team, cid).toBeTruthy();
      expect(team.source, cid).toBe('manual_override_2027');
      expect(
        team.staff.map((o) => `${o.role}:${o.name}:#${o.back_number ?? ''}`),
        cid
      ).toEqual(lines);
    }
    // 오버라이드는 WOLVES + 13팀 = 14팀, 나머지 18팀은 기존 락커룸 데이터 그대로
    const overrideTeams = Object.values(doc.teams).filter((t) => t.source === 'manual_override_2027');
    expect(overrideTeams.length).toBe(14);
    for (const unchanged of ['37461', '42361', '32538', '14602', '12335', '3505', '3372', '39005', '466']) {
      expect(doc.teams[unchanged].source, unchanged).toBe('gameone_locker_room');
    }
    // 전화번호 패턴 0건
    expect(JSON.stringify(raw)).not.toMatch(/01\d[\s-]?\d{3,4}[\s-]?\d{4}/);
  });
});

describe('신청 직책 — 감독·단장 2개만 (총무 제거 · 기존 secretary 표시 호환)', () => {
  it('APPLYABLE_OFFICER_ROLES = [manager, president] · OFFICER_ROLES/라벨 매핑은 기존 유지', () => {
    expect(APPLYABLE_OFFICER_ROLES).toEqual(['manager', 'president']);
    expect(OFFICER_ROLES).toEqual(['manager', 'president', 'secretary']);
    expect(OFFICER_ROLE_LABELS).toEqual({ manager: '감독', president: '단장', secretary: '총무' });
  });

  it('신청 관련 문구에서 총무 제거', () => {
    expect(OFFICER_APPLY_TITLE).toBe('감독·단장 권한 신청');
    expect(OFFICER_APPLY_GUIDE).toBe('감독·단장님이면 카카오로 간단히 권한을 신청할 수 있어요');
    expect(OFFICER_HOME_QUIET_LINK).toBe('혹시 감독·단장님이신가요? 권한 신청 →');
    expect(OFFICER_MODAL_LINK).toBe('감독·단장 권한 신청 →');
    for (const text of [OFFICER_APPLY_TITLE, OFFICER_APPLY_GUIDE, OFFICER_HOME_QUIET_LINK, OFFICER_MODAL_LINK]) {
      expect(text).not.toContain('총무');
    }
  });

  it('OfficerApplyModal 소스 가드 — 감독·단장 2버튼 · 조용한 이름 선택(락커룸 이름만 · 직접 입력 버튼 0건) · 배너 제거 · 텔레그램 안내 · 비로그인 0건 · 총무 제거', () => {
    const comp = readFileSync('src/features/wonju/components/OfficerApplyModal.tsx', 'utf8');
    expect(comp).toContain('APPLYABLE_OFFICER_ROLES.map');
    expect(comp).toContain('grid grid-cols-2 gap-2');
    expect(comp).toContain('data-testid={`officer-role-${r}`}');
    // 조용한 이름 선택 UI
    expect(comp).toContain('getTeamOfficers()');
    expect(comp).toContain('if (!open || !session) return;');
    expect(comp).toContain('findTeamOfficers(officersData, selectedTeam?.clubId, teamName)');
    expect(comp).toContain('selectRosterOfficers(rosterTeam, rosterRoleLabel || null)');
    expect(comp).toContain('data-testid="officer-name-quick-pick"');
    expect(comp).toContain('data-testid={`officer-name-choice-${officer.name}`}');
    expect(comp).not.toContain('officer-name-choice-manual');
    expect(comp).not.toContain('직접 입력');
    expect(comp).not.toContain('handleManualName');
    expect(comp).not.toContain('manualNameActive');
    expect(comp).toContain('setApplicantName(officer.name)');
    expect(comp).toContain('officer-name-input');
    // 등록 임원이 없는 팀도 `내 이름` 입력칸에 직접 적어 신청 가능
    expect(comp).toContain('value={applicantName}');
    expect(comp).toContain('setApplicantName(e.target.value)');
    expect(comp).toMatch(/>\s*\{officer\.name\}\s*</);
    // 하단 텔레그램 승인 안내
    expect(comp).toContain('신청하면 관리자가 텔레그램으로 본인 확인 후 승인해요');
    expect(comp).toContain('게임원 락커룸 감독·단장 확인 후 무료 승인');
    // 큰 금색 배너·자동 입력 확인 박스·등번호 강조 제거
    expect(comp).not.toContain('게임원 락커룸 등록');
    expect(comp).not.toContain('이름을 넣었어요');
    expect(comp).not.toContain('officerChipLabel');
    expect(comp).not.toContain('rosterPickNote');
    expect(comp).not.toContain('rosterNote');
    expect(comp).not.toContain('officer-roster-');
    expect(comp).not.toContain('back_number');
    // 신청 폼에서 총무 노출 0 (기존 secretary 행은 apps 목록에서 OFFICER_ROLE_LABELS 로 표시 가능)
    expect(comp).not.toContain('감독·단장·총무');
    expect(comp).not.toContain('감독·총무·단장');
    expect(comp).not.toContain('grid-cols-3 gap-2');
    expect(comp).not.toMatch(/(^|\s)OFFICER_ROLES\.map/);
  });
});
