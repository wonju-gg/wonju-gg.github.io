import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  PO_BATTER_CHIPS,
  PO_PITCHER_CHIPS,
  PO_TOP_N,
  formatPoInnings,
  pickPoBoard,
  poBatterDetail,
  poBatterValue,
  poPitcherDetail,
  poPitcherValue,
  poSplitSuffix
} from '../components/records/playoffBoards';
import { PlayoffLeaderBoard } from '../components/records/RecordsPlayoffSummary';

const summary = JSON.parse(readFileSync('public/data/playoff_summary.json', 'utf8'));
const 북원 = summary.byLeague['북원'];
const 영서 = summary.byLeague['영서'];

const BLOCKS: [string, any][] = [
  ['전체', summary],
  ['북원', 북원],
  ['영서', 영서]
];

const TOP_FIELDS = [
  'battingTopHits',
  'battingTopRbi',
  'battingTopOps',
  'battingTopHr',
  'pitchingTopSo',
  'pitchingTopWins',
  'pitchingTopEra'
];

describe('가을야구 TOP 5 — 이닝 표기 (아웃카운트 → 야구식)', () => {
  it('outs 208 → 69.1 · 98 → 32.2 · 3의 배수 198 → 66 (소수점 없음)', () => {
    expect(formatPoInnings(208)).toBe('69.1');
    expect(formatPoInnings(98)).toBe('32.2');
    expect(formatPoInnings(198)).toBe('66');
    expect(formatPoInnings(66)).toBe('22');
    expect(formatPoInnings(0)).toBe('0');
    expect(formatPoInnings(1)).toBe('0.1');
    expect(formatPoInnings(2)).toBe('0.2');
  });

  it('outs 가 없으면 십진 ip(69.3)를 야구식(69.1)으로 되돌린다', () => {
    expect(formatPoInnings(undefined, 69.3)).toBe('69.1');
    expect(formatPoInnings(null, 69.7)).toBe('69.2');
    expect(formatPoInnings(null, 66.0)).toBe('66');
    expect(formatPoInnings(null, null)).toBe('—');
  });

  it('십진 ip 를 그대로 찍지 않는다 — 208아웃 투수의 보조 줄은 69.1이닝', () => {
    const row = 북원.pitchingTopSo[0]; // 윤석기 · 63K · 208아웃 · ip(십진) 69.3
    expect(row.n).toBe('윤석기');
    expect(row.outs).toBe(208);
    expect(row.ip).toBeCloseTo(69.3, 1);
    const detail = poPitcherDetail(row);
    expect(detail).toContain('69.1이닝');
    expect(detail).not.toContain('69.3이닝');
    expect(poPitcherDetail(북원.pitchingTopSo[1])).toContain('66이닝'); // 이준석 · 198아웃
  });
});

describe('가을야구 TOP 5 — 기준별 리더 목록 (전체 풀에서 계산 · 10명 잘림 없음)', () => {
  it('전체·북원·영서 모두 7개 기준 목록이 5명 이상이고, 기준 값 내림차순이다', () => {
    const metric: Record<string, string> = {
      battingTopHits: 'h',
      battingTopRbi: 'rbi',
      battingTopOps: 'ops',
      battingTopHr: 'hr',
      pitchingTopSo: 'so',
      pitchingTopWins: 'w',
      pitchingTopEra: 'era7'
    };
    for (const [label, block] of BLOCKS) {
      for (const field of TOP_FIELDS) {
        const rows = block[field];
        expect(Array.isArray(rows), `${label} ${field}`).toBe(true);
        expect(rows.length, `${label} ${field}`).toBeGreaterThanOrEqual(PO_TOP_N);
        const key = metric[field];
        const vals = rows.slice(0, PO_TOP_N).map((r: any) => Number(r[key]));
        for (let i = 1; i < vals.length; i++) {
          if (field === 'pitchingTopEra') expect(vals[i], `${label} ${field}`).toBeGreaterThanOrEqual(vals[i - 1]);
          else expect(vals[i], `${label} ${field}`).toBeLessThanOrEqual(vals[i - 1]);
        }
        if (field === 'battingTopOps') expect(rows.every((r: any) => r.pa >= 30), `${label} OPS 30타석`).toBe(true);
        if (field === 'pitchingTopEra') expect(rows.every((r: any) => r.outs >= 30), `${label} ERA 30아웃`).toBe(true);
        if (field !== 'battingTopOps' && field !== 'pitchingTopEra' && field !== 'pitchingTopSo' && field !== 'pitchingTopWins') {
          expect(rows.every((r: any) => r.pa >= 10), `${label} 타격 최소 타석`).toBe(true);
        }
      }
    }
  });

  it('전체 최다 안타(임병선 65)처럼 홈런 TOP 10 밖의 선수도 기준별 목록에는 있다', () => {
    expect(summary.battingTopHits[0].n).toBe('임병선');
    expect(summary.battingTopHits[0].h).toBe(65);
    expect(summary.battingTopHr.slice(0, 10).some((r: any) => r.n === '임병선')).toBe(false);
    expect(summary.battingTopRbi[0].n).toBe('임병선');
    expect(summary.battingTopRbi[0].rbi).toBe(45);
  });

  it('칩 전환: 7개 기준 모두 TOP 5를 돌려주고 1위가 기준별로 다르다', () => {
    expect(PO_BATTER_CHIPS.map((c) => c.key)).toEqual(['h', 'rbi', 'ops', 'hr']);
    expect(PO_PITCHER_CHIPS.map((c) => c.key)).toEqual(['so', 'w', 'era']);

    const first = (block: any, field: string) => {
      const rows = pickPoBoard(block, field);
      expect(rows.length).toBe(PO_TOP_N);
      return rows[0];
    };
    // 북원
    expect(first(북원, 'battingTopHits').n).toBe('박종윤');
    expect(first(북원, 'battingTopHits').h).toBe(46);
    expect(first(북원, 'battingTopRbi').n).toBe('김성민');
    expect(first(북원, 'battingTopRbi').rbi).toBe(30);
    expect(first(북원, 'battingTopOps').n).toBe('황병현');
    expect(first(북원, 'battingTopOps').ops).toBeCloseTo(1.572, 3);
    expect(first(북원, 'battingTopHr').n).toBe('김성민');
    expect(first(북원, 'battingTopHr').hr).toBe(4);
    expect(first(북원, 'pitchingTopSo').n).toBe('윤석기');
    expect(first(북원, 'pitchingTopSo').so).toBe(63);
    expect(first(북원, 'pitchingTopWins').n).toBe('이준석');
    expect(first(북원, 'pitchingTopWins').w).toBe(9);
    expect(first(북원, 'pitchingTopEra').n).toBe('김민범');
    expect(first(북원, 'pitchingTopEra').era7).toBeCloseTo(1.47, 2);
    // 영서
    expect(first(영서, 'battingTopHits').n).toBe('유웅선');
    expect(first(영서, 'battingTopHits').h).toBe(37);
    expect(first(영서, 'battingTopRbi').n).toBe('홍선호');
    expect(first(영서, 'battingTopRbi').rbi).toBe(28);
    expect(first(영서, 'battingTopOps').n).toBe('정태모');
    expect(first(영서, 'pitchingTopSo').n).toBe('유웅선');
    expect(first(영서, 'pitchingTopWins').n).toBe('임병선');
    expect(first(영서, 'pitchingTopWins').w).toBe(4);
    expect(first(영서, 'pitchingTopEra').n).toBe('홍선호');
    expect(first(영서, 'pitchingTopEra').era7).toBeCloseTo(1.31, 2);
  });

  it('없는 목록은 빈 배열로 안전하게 처리한다', () => {
    expect(pickPoBoard(undefined, 'battingTopHits')).toEqual([]);
    expect(pickPoBoard({}, 'battingTopHits')).toEqual([]);
  });
});

describe('가을야구 TOP 5 — 값 표기 · 리그 내역', () => {
  it('선택 기준과 오른쪽 강조 값이 일치한다', () => {
    const r = 북원.battingTopRbi[0]; // 김성민
    expect(poBatterValue(r, 'h')).toBe('35안타');
    expect(poBatterValue(r, 'rbi')).toBe('30타점');
    expect(poBatterValue(r, 'ops')).toBe('1.560');
    expect(poBatterValue(r, 'hr')).toBe('4홈런');
    const p = 북원.pitchingTopSo[0]; // 윤석기
    expect(poPitcherValue(p, 'so')).toBe('63K');
    expect(poPitcherValue(p, 'w')).toBe('4승');
    expect(poPitcherValue(p, 'era')).toBe('5.65');
    expect(poPitcherDetail(북원.pitchingTopEra[0])).toBe('3G · 14.1이닝 · ERA 1.47');
  });

  it('보조 줄은 gG · h안타 · rbi타점 · OPS 를 유지한다', () => {
    expect(poBatterDetail({ g: 37, h: 50, rbi: 39, ops: 1.258 })).toBe('37G · 50안타 · 39타점 · OPS 1.258');
  });

  it('리그가 하나뿐이면 리그별 내역을 붙이지 않고, 두 리그면 기준 값 내역을 붙인다', () => {
    expect(poSplitSuffix(북원.battingTopHr[0], 'hr', '홈런')).toBe('');
    const multi = {
      lg: ['북원', '영서'],
      lgSplit: [
        { lg: '북원', hr: 4, h: 35 },
        { lg: '영서', hr: 0, h: 15 }
      ]
    };
    expect(poSplitSuffix(multi, 'hr', '홈런')).toBe(' · 홈런 북원 4 / 영서 0');
    expect(poSplitSuffix(multi, null, 'OPS')).toBe('');
  });
});

describe('PlayoffLeaderBoard — 칩 전환 TOP 5 렌더', () => {
  const chipPressed = (html: string, testid: string) => {
    const m = html.match(new RegExp(`<button[^>]*data-testid="${testid}"[^>]*>`));
    return !!m && /aria-pressed="true"/.test(m[0]);
  };
  const render = (type: 'BATTER' | 'PITCHER', active: string, block: any = 북원) =>
    renderToStaticMarkup(
      <PlayoffLeaderBoard
        type={type}
        leagueData={block}
        poLeague={block === 영서 ? '영서' : '북원'}
        active={active as any}
        onSelect={() => {}}
        onOpenPlayer={() => {}}
      />
    );

  it('타자 4칩: 안타(기본) → 타점 → OPS → 홈런 모두 TOP 5로 전환된다', () => {
    const hits = render('BATTER', 'h');
    expect(hits).toContain('가을야구 통산 타자 TOP 5');
    expect(hits).toContain('북원 리그 · 배지=기록 리그');
    expect(hits.match(/po-batter-row-\d/g)?.length).toBe(5);
    expect(hits).toContain('박종윤');
    expect(hits).toContain('46안타');
    expect(chipPressed(hits, 'po-batter-chip-h')).toBe(true);

    const rbi = render('BATTER', 'rbi');
    expect(rbi).toContain('30타점');
    expect(rbi.match(/po-batter-row-\d/g)?.length).toBe(5);
    expect(chipPressed(rbi, 'po-batter-chip-rbi')).toBe(true);

    const ops = render('BATTER', 'ops');
    expect(ops).toContain('황병현');
    expect(ops).toContain('1.572');
    expect(ops).toContain('30타석 이상');
    expect(ops.match(/po-batter-row-\d/g)?.length).toBe(5);

    const hr = render('BATTER', 'hr');
    expect(hr).toContain('4홈런');
    expect(hr.match(/po-batter-row-\d/g)?.length).toBe(5);
  });

  it('투수 3칩: 탈삼진(기본) → 다승 → ERA, TOP 5(기존 TOP 3 → 5) · 69.1이닝 · 69.3이닝 0건', () => {
    const so = render('PITCHER', 'so');
    expect(so).toContain('가을야구 통산 투수 TOP 5');
    expect(so.match(/po-pitcher-row-\d/g)?.length).toBe(5);
    expect(so).toContain('윤석기');
    expect(so).toContain('63K');
    expect(so).toContain('69.1이닝');
    expect(so).not.toContain('69.3이닝');
    expect(chipPressed(so, 'po-pitcher-chip-so')).toBe(true);

    const w = render('PITCHER', 'w');
    expect(w).toContain('이준석');
    expect(w).toContain('9승');
    expect(w).toContain('66이닝');
    expect(w.match(/po-pitcher-row-\d/g)?.length).toBe(5);

    const era = render('PITCHER', 'era');
    expect(era).toContain('김민범');
    expect(era).toContain('1.47');
    expect(era).toContain('14.1이닝');
    expect(era).toContain('30아웃 이상');
    expect(era.match(/po-pitcher-row-\d/g)?.length).toBe(5);
  });

  it('영서 리그 블록으로 렌더하면 영서 선수·리그 배지가 나온다', () => {
    const so = render('PITCHER', 'so', 영서);
    expect(so).toContain('영서 리그 · 배지=기록 리그');
    expect(so).toContain('유웅선');
    expect(so).toContain('36K');
    expect(so).toContain('37이닝'); // 111아웃 = 37이닝 정확
  });
});
