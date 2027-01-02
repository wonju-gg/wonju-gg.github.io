// ============================================================================
// 1:1 비교 → 투타 맞대결 «빈 선택 시작» 도우미 (2027-01-02)
//
//   예전에는 투타 맞대결 탭을 열면 후보 풀의 첫 번째 타자·투수가 자동으로 선택돼
//   곧바로 가상 맞대결이 떴다. 이제는 사용자가 직접 고른 선수(또는 공유 링크
//   ?view=compare&mode=cross&a=타자&b=투수 로 명시된 대상)만 표시한다.
//   아무도 고르지 않았으면 두 값 모두 null → 화면은 선택 안내 카드를 보여 준다.
// ============================================================================

export interface CrossPickRow {
  id: string;
}

/** 선택 ID 로만 후보를 찾는다 — ID 가 비어 있으면 절대 임의의 첫 선수로 폴백하지 않는다 */
export function resolveCrossSelection<T extends CrossPickRow>(
  batterId: string,
  batterPool: T[],
  pitcherId: string,
  pitcherPool: T[]
): { batterRow: T | null; pitcherRow: T | null } {
  return {
    batterRow: batterId ? batterPool.find((p) => p.id === batterId) || null : null,
    pitcherRow: pitcherId ? pitcherPool.find((p) => p.id === pitcherId) || null : null
  };
}

export interface CrossEmptyGuide {
  title: string;
  body: string;
  /** 다음에 골라야 할 쪽 — 안내 문구 강조용 */
  next: 'batter' | 'pitcher' | 'both';
  /** 두 선수가 모두 골라졌으면 null (안내 카드 없음) */
}

/** 투타 맞대결 빈 선택 안내 문구 — 둘 다 고르면 null */
export function crossEmptyGuide(hasBatter: boolean, hasPitcher: boolean): CrossEmptyGuide | null {
  if (hasBatter && hasPitcher) return null;
  if (hasBatter) {
    return {
      title: '투수를 선택해 주세요',
      body: '위에서 투수를 검색해 고르면 가상 투타 맞대결이 열려요.',
      next: 'pitcher'
    };
  }
  if (hasPitcher) {
    return {
      title: '타자를 선택해 주세요',
      body: '위에서 타자를 검색해 고르면 가상 투타 맞대결이 열려요.',
      next: 'batter'
    };
  }
  return {
    title: '타자와 투수를 선택해 주세요',
    body: '위 타자 선택·투수 선택에서 이름·등번호·팀명으로 찾아 각각 한 명씩 고르면 가상 투타 맞대결이 열려요.',
    next: 'both'
  };
}
