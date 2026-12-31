import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  buildCumulativeAvgMap,
  decodeGameBoxscores,
  formatIp,
  formatSeasonAvg,
  fullDateText,
  getGameBoxscore,
  getPlayerGameLog,
  inningColumns,
  isSmallSamplePitcher,
  MIN_BOXSCORE_SEASON,
  shortDateText,
  sumBatterLines,
  teamHits,
  weekdayOf,
  winnerSide,
  type GameBoxscoresFile
} from '../gameLog';
import {
  GameLogEmpty,
  GameLogError,
  GameLogList,
  GameLogSkeleton,
  isGameLogSeason as isGameLogSeasonFromCard
} from '../components/profile/PlayerGameLogCard';
import { BoxscoreContent } from '../components/profile/GameBoxscoreSheet';

// ============================================================================
// V3 E-02 — 경기 박스스코어 · 개인 게임로그 (2026 경량 샤드) 회귀 가드 (2026-12-31)
//   ① 데이터 원천: public/data/games/boxscores_2026.json (2026+ 시즌만 · 1파일)
//   ② 디코더: 이닝 표기(outs//3 . outs%3 · `.3` 금지) · 경기 요약 · 선수 게임로그(최신순)
//   ③ 4대 상태 렌더: 로딩 스켈레톤 / 빈 1줄 / 소표본 라벨 / 오류 + 다시 시도
//   ④ 박스스코어 시트: 최종 스코어(3루(원정)·1루(홈)) · 라인스코어(R H E) · 타자/투수 표 ·
//      선수 클릭 → 프로필 / 합계 행 / 표본 적음
//   ⑤ lazy 분리: 프로필 첫 진입 청크에 게임로그·박스스코어 코드·데이터 로더 없음
// ============================================================================

const read = (rel: string) => readFileSync(rel, 'utf8');
const rawFile = JSON.parse(read('public/data/games/boxscores_2026.json')) as GameBoxscoresFile;
const decoded = decodeGameBoxscores(rawFile);

const WON_ID = '1VI4ULP7M2BG000000U840Y'; // 원영식 (WOLVES #17 · 라인업)
const GID = 1702754; // 2026-03-28 MSC 의대 13 : 14 머스틴스 (영서리그 · 태장2구장)

describe('① 데이터 파일 — 2026 경량 샤드(19시즌 전체 공개 금지)', () => {
  it('2026 파일만 존재 · meta.season 2026 · games 241 · 선수 580', () => {
    expect(MIN_BOXSCORE_SEASON).toBe(2026);
    expect(rawFile.meta.season).toBe(2026);
    expect(rawFile.games.length).toBe(241);
    expect(rawFile.players.length).toBe(580);
    const size = new TextEncoder().encode(read('public/data/games/boxscores_2026.json')).length;
    expect(size).toBeLessThan(3 * 1024 * 1024); // 번들 예산 raw ≤ 3MB
    expect(rawFile.meta.fields?.game).toContain('away_innings');
    expect(rawFile.meta.fields?.bat).toEqual(
      expect.arrayContaining(['ab', 'pa', 'h', 'hr', 'rbi', 'r', 'bb', 'so', 'sb', 'hbp'])
    );
    expect(rawFile.meta.fields?.pit).toEqual(
      expect.arrayContaining(['outs', 'ip_str', 'er', 'r', 'h', 'bb', 'so', 'dec'])
    );
  });

  it('manifest.json 에 계약 game_boxscores 항목이 등록되어 있다', () => {
    const manifest = JSON.parse(read('public/data/manifest.json'));
    const entry = manifest.files['games/boxscores_2026.json'];
    expect(entry).toBeTruthy();
    expect(entry.contract).toBe('game_boxscores');
    expect(entry.season).toBe(2026);
    expect(entry.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(manifest.summary.counts['game_boxscores.games']).toBe(241);
  });
});

describe('② 디코더 · 이닝 표기 · 게임로그', () => {
  it('formatIp 는 outs//3 . outs%3 — `.3` 을 절대 만들지 않는다', () => {
    for (let outs = 0; outs <= 300; outs += 1) {
      const text = formatIp(outs);
      expect(text.endsWith('.3')).toBe(false);
      expect(text).toBe(`${Math.floor(outs / 3)}.${outs % 3}`);
    }
    expect(formatIp(5)).toBe('1.2');
    expect(formatIp(18)).toBe('6.0');
    expect(formatIp(3 * 69 + 1)).toBe('69.1');
    expect(formatIp(null)).toBe('0.0');
  });

  it('모든 투수 라인의 ipText 가 outs 기반 표기와 일치하고 .3 이 없다', () => {
    let checked = 0;
    for (const lines of decoded.pitByGame.values()) {
      for (const line of lines) {
        expect(line.ipText).toBe(`${Math.floor(line.outs / 3)}.${line.outs % 3}`);
        expect(line.ipText.endsWith('.3')).toBe(false);
        checked += 1;
      }
    }
    expect(checked).toBe(950);
  });

  it('날짜 헬퍼 — 2026-03-28 은 토요일 · 03.28 · 2026.03.28 (토)', () => {
    expect(weekdayOf('2026-03-28')).toBe('토');
    expect(shortDateText('2026-03-28')).toBe('03.28');
    expect(fullDateText('2026-03-28')).toBe('2026.03.28 (토)');
  });

  it('원영식 2026 타격 게임로그 — 12경기(북원 8 + 영서 4) · 최신순 · 합계 일치', () => {
    const log = getPlayerGameLog(decoded, WON_ID, 'b');
    expect(log).toHaveLength(12);
    // 최신 경기부터
    expect(log[0].game.date).toBe('2026-07-26');
    expect(log[0].oppName).toBe('GF로얄스');
    expect(log[0].side).toBe('home');
    expect(log[0].result).toBe('승');
    expect(log[0].teamScore).toBe(13);
    expect(log[0].oppScore).toBe(7);
    for (let i = 1; i < log.length; i += 1) {
      expect(log[i - 1].game.date >= log[i].game.date).toBe(true);
    }
    // 1710348 (2026-06-07) WOLVES 원정 vs 치악야구단 — 2홈런 6타점
    const big = log.find((e) => e.game.gameId === 1710348);
    expect(big?.side).toBe('away');
    expect(big?.oppName).toBe('치악야구단');
    expect(big?.bat?.hr).toBe(2);
    expect(big?.bat?.rbi).toBe(6);
    // 12경기 합계 = 타석 39 · 타수 32 · 안타 17 · 홈런 3 · 타점 17 · 득점 18
    const totals = sumBatterLines(log.map((e) => e.bat!));
    expect(totals.pa).toBe(39);
    expect(totals.ab).toBe(32);
    expect(totals.h).toBe(17);
    expect(totals.hr).toBe(3);
    expect(totals.rbi).toBe(17);
    expect(totals.r).toBe(18);
  });

  it('투수 게임로그 — 강동하 6경기 · 이닝 표기 .3 없음 · 승패 결정 포함', () => {
    const pid = rawFile.players.find((p) => p[1] === '강동하')?.[0] as string;
    const log = getPlayerGameLog(decoded, pid, 'p');
    expect(log).toHaveLength(6);
    expect(log[0].game.date).toBe('2026-06-27');
    expect(log[0].pit?.dec).toBe('패');
    expect(log[0].pit?.ipText).toBe('2.1');
    for (const e of log) {
      expect(e.pit!.ipText.endsWith('.3')).toBe(false);
      expect(['승', '패', '']).toContain(e.pit!.dec);
    }
    // 없는 선수 → 빈 로그
    expect(getPlayerGameLog(decoded, 'NO_SUCH_PLAYER', 'b')).toEqual([]);
  });

  it('박스스코어 — 1702754 MSC 의대 13 : 14 머스틴스 · 이닝 스코어 합 = 점수 · R H E', () => {
    const box = getGameBoxscore(decoded, GID);
    expect(box).not.toBeNull();
    expect(box!.game.away).toBe('MSC 의대');
    expect(box!.game.home).toBe('머스틴스');
    expect(box!.game.awayScore).toBe(13);
    expect(box!.game.homeScore).toBe(14);
    expect(box!.game.forfeit).toBe(false);
    expect(box!.awayBat).toHaveLength(10);
    expect(box!.homeBat).toHaveLength(12);
    expect(box!.awayPit).toHaveLength(2);
    expect(box!.homePit).toHaveLength(2);
    expect(winnerSide(box!.game)).toBe('home');
    expect(inningColumns(box!.game)).toBe(5);
    expect(box!.game.awayInnings.reduce<number>((a, v) => a + (v ?? 0), 0)).toBe(13);
    expect(box!.game.homeInnings.reduce<number>((a, v) => a + (v ?? 0), 0)).toBe(14);
    expect(teamHits(box!, 'away')).toBe(sumBatterLines(box!.awayBat).h);
    expect(box!.game.awayE).toBe(2);
    expect(box!.game.homeE).toBe(2);
    // 투수 — 강동하 1.2이닝 · 최호진 패 · 김민섭 1.1 · 박광희 승
    expect(box!.awayPit.map((p) => p.ipText)).toEqual(['1.2', '2.1']);
    expect(box!.homePit.map((p) => p.dec)).toEqual(['', '승']);
    // 없는 경기 → null
    expect(getGameBoxscore(decoded, 999)).toBeNull();
  });

  it('몰수 경기 — ff=1 표시 · 1712390 은 홈 팀 라인만 · 1708925 는 이닝 스코어 없음', () => {
    const box = getGameBoxscore(decoded, 1712390);
    expect(box!.game.forfeit).toBe(true);
    expect(box!.awayBat).toHaveLength(0);
    expect(box!.homeBat.length).toBeGreaterThan(0);
    expect(box!.game.awayScore).toBe(0);
    expect(box!.game.homeScore).toBe(7);
    const noInn = getGameBoxscore(decoded, 1708925);
    expect(noInn!.game.forfeit).toBe(true);
    expect(noInn!.game.awayInnings).toEqual([]);
    expect(noInn!.game.homeInnings).toEqual([]);
    expect(noInn!.awayBat).toHaveLength(0);
    expect(noInn!.homePit).toHaveLength(0);
  });

  it('시즌 자격 — 2026·2027+ 만 게임로그 표시 · 2025 이하·ALL 은 미표시', () => {
    for (const fn of [isGameLogSeasonFromCard]) {
      expect(fn('2026')).toBe(true);
      expect(fn('2027')).toBe(true);
      expect(fn('2025')).toBe(false);
      expect(fn('2008')).toBe(false);
      expect(fn('ALL')).toBe(false);
      expect(fn('')).toBe(false);
    }
  });
});

describe('③ 게임로그 4대 상태 렌더', () => {
  it('로딩 — 스켈레톤 + 스피너 문구', () => {
    const html = renderToStaticMarkup(<GameLogSkeleton />);
    expect(html).toContain('data-testid="game-log-loading"');
    expect(html).toContain('경기별 로그를 불러오는 중');
  });

  it('빈 — 1줄 카피', () => {
    const html = renderToStaticMarkup(<GameLogEmpty season="2026" />);
    expect(html).toContain('data-testid="game-log-empty"');
    expect(html).toContain('2026 시즌 경기별 기록이 없어요');
  });

  it('오류 — 문구 + 다시 시도 버튼', () => {
    const html = renderToStaticMarkup(<GameLogError onRetry={() => undefined} />);
    expect(html).toContain('data-testid="game-log-error"');
    expect(html).toContain('경기 기록을 불러오지 못했어요');
    expect(html).toContain('data-testid="game-log-retry"');
    expect(html).toContain('다시 시도');
  });

  it('준비 — 최초 10경기 + 더보기 (+2경기) · 지표 표기(타석·안타·타점·홈런)', () => {
    const log = getPlayerGameLog(decoded, WON_ID, 'b');
    const html = renderToStaticMarkup(
      <GameLogList entries={log} expanded={false} onToggleExpand={() => undefined} onOpenGame={() => undefined} />
    );
    expect((html.match(/data-testid="game-log-row"/g) || []).length).toBe(10);
    expect(html).toContain('data-testid="game-log-more"');
    expect(html).toContain('더보기 (+2경기)');
    expect(html).toContain('07.26');
    expect(html).toContain('GF로얄스');
    expect(html).toContain('타석');
    expect(html).toContain('안타');
    expect(html).toContain('타점');
    expect(html).toContain('홈런');
    expect(html).toContain('data-gid="1712419"');
    // 표본 적음 안내 없음(12경기)
    expect(html).not.toContain('data-testid="game-log-small-sample"');
  });

  it('준비 — 펼치면 12경기 전부 · 소표본(1~2경기)은 표본 적음 안내', () => {
    const log = getPlayerGameLog(decoded, WON_ID, 'b');
    const full = renderToStaticMarkup(
      <GameLogList entries={log} expanded onToggleExpand={() => undefined} onOpenGame={() => undefined} />
    );
    expect((full.match(/data-testid="game-log-row"/g) || []).length).toBe(12);
    expect(full).toContain('접기');
    const small = renderToStaticMarkup(
      <GameLogList entries={log.slice(0, 1)} expanded={false} onToggleExpand={() => undefined} onOpenGame={() => undefined} />
    );
    expect(small).toContain('data-testid="game-log-small-sample"');
    expect(small).toContain('표본 적음');
  });

  it('준비 — 투수 게임로그 행은 이닝·실점·삼진·승패', () => {
    const pid = rawFile.players.find((p) => p[1] === '강동하')?.[0] as string;
    const log = getPlayerGameLog(decoded, pid, 'p');
    const html = renderToStaticMarkup(
      <GameLogList entries={log} expanded onToggleExpand={() => undefined} onOpenGame={() => undefined} />
    );
    expect(html).toContain('이닝');
    expect(html).toContain('1.2이닝');
    expect(html).toContain('실점');
    expect(html).toContain('삼진');
    expect(html).toContain('패');
    expect(html).toContain('data-testid="game-log-row"');
  });
});

describe('④ 박스스코어 시트 내용', () => {
  it('최종 스코어(3루(원정)·1루(홈)) · 라인스코어 · 타자 표 · 합계 · 선수 클릭 버튼', () => {
    const box = getGameBoxscore(decoded, GID)!;
    const html = renderToStaticMarkup(
      <BoxscoreContent box={box} highlightPlayerId={WON_ID} onOpenPlayer={() => undefined} />
    );
    expect(html).toContain('data-testid="boxscore-scoreboard"');
    expect(html).toContain('3루(원정)');
    expect(html).toContain('1루(홈)');
    expect(html).toContain('data-testid="boxscore-score-away"');
    expect(html).toContain('data-testid="boxscore-score-home"');
    expect(html).toContain('MSC 의대');
    expect(html).toContain('머스틴스');
    expect(html).toContain('data-testid="boxscore-linescore"');
    expect(html).toContain('data-testid="boxscore-linescore-away"');
    expect(html).toContain('data-testid="boxscore-linescore-home"');
    // 기본(원정 타자) 표 — 선수 클릭 버튼(data-pid) + 합계 행
    expect(html).toContain('data-testid="boxscore-bat-table"');
    expect(html).toContain('data-testid="boxscore-bat-row"');
    expect(html).toContain('data-testid="boxscore-bat-total"');
    expect(html).toContain('data-testid="boxscore-player"');
    expect(html).toContain('data-pid=');
    // 표본 적음 배지·안내 문구는 박스스코어 표에서 제거(한 경기 기록엔 불필요 · 2026-12-31)
    expect(html).not.toContain('표본 적음');
    expect(html).not.toContain('boxscore-small-sample');
    // 소표본 행은 data-small 로만 남긴다(원정 오창기 타석 2)
    expect(html).toContain('data-small="1"');
    // 표 안 가로 스크롤 컨테이너
    expect(html).toContain('data-testid="boxscore-bat-scroll"');
    // 타자 표 헤더 순서 — 선수 | 타수 | 안타 | 홈런 | 타점 | 득점 | 볼넷 | 삼진 | 도루 | 사구 | 타석 | 타율
    const order = ['선수', '타수', '안타', '홈런', '타점', '득점', '볼넷', '삼진', '도루', '사구', '타석', '타율'];
    const at = order.map((label) => html.indexOf(`>${label}</th>`));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    // 모든 셀은 불투명 배경 토큰 · sticky 첫 열은 구분선 클래스 사용
    expect(html).toContain('bg-card');
    expect(html).toContain('sticky-col-edge');
    expect(html).not.toContain('bg-gold/[0.10]');
  });

  it('2026.06.07 치악야구단전 원영식(4타수 3안타 2홈런 6타점) — 강조 행 불투명 bg-row-hi · 새 열 순서 수치', () => {
    const box = getGameBoxscore(decoded, 1710348)!;
    const html = renderToStaticMarkup(
      <BoxscoreContent box={box} highlightPlayerId={WON_ID} onOpenPlayer={() => undefined} />
    );
    expect(html).toContain('data-highlight="1"');
    expect(html).toContain('bg-row-hi');
    expect(html).not.toContain('bg-gold/[0.10]');
    // 원영식 행: 타수 4 · 안타 3 · 홈런 2 · 타점 6 · 득점 3
    const row = html.match(/<tr[^>]*data-testid="boxscore-bat-row"[^>]*data-pid="1VI4ULP7M2BG000000U840Y"[\s\S]*?<\/tr>/)?.[0] || '';
    expect(row).toContain('bg-row-hi');
    const nums = [...row.matchAll(/<td[^>]*>([^<]*)<\/td>/g)].map((m) => m[1].trim());
    expect(nums.slice(0, 10)).toEqual(['4', '3', '2', '6', '3', '0', '0', '0', '0', '4']);
    // 표본 적음 텍스트 0건
    expect(html).not.toContain('표본 적음');
  });

  it('게임로그에서 투수로 들어오면 기본 선택이 그 팀 투수 표 — 이닝·결정·투구수', () => {
    const box = getGameBoxscore(decoded, GID)!;
    const pitcher = box.homePit[1]; // 박광희 — 승
    const html = renderToStaticMarkup(
      <BoxscoreContent box={box} highlightPlayerId={pitcher.pid} onOpenPlayer={() => undefined} />
    );
    expect(html).toContain('data-testid="boxscore-pit-table"');
    expect(html).toContain('data-testid="boxscore-pit-total"');
    expect(html).toContain('3.2이닝');
    expect(html).toContain('투구수');
    expect(html).toContain('data-testid="boxscore-dec"');
    expect(html).toContain('승');
    expect(html).toContain('박광희');
    // 소표본 투수 없음(두 투수 모두 3아웃 이상)
    expect(html).not.toContain('data-testid="boxscore-small-sample"');
    expect(isSmallSamplePitcher(box.homePit[0])).toBe(false);
  });

  it('몰수 경기(선수 기록 0행) — 빈 상태 1줄 + 점수/라인스코어는 그대로', () => {
    const box = getGameBoxscore(decoded, 1708925)!;
    const html = renderToStaticMarkup(<BoxscoreContent box={box} onOpenPlayer={() => undefined} />);
    expect(html).toContain('data-testid="boxscore-empty"');
    expect(html).toContain('선수 박스스코어가 없어요');
    expect(html).toContain('data-testid="boxscore-linescore"');
  });

  it('교체 출전 표기 — 2026.03.28 원영식(3번) · 2026.06.07 안민호(6번): ↳ 화살표 + 「교체」 배지, 「3교·6교」 0건', () => {
    const wonBox = getGameBoxscore(decoded, 1702761)!; // 2026-03-28 라인업 2 : 9 청춘야구단 — 원영식 3번 교체 출전(포지션 없음)
    const won = wonBox.homeBat.find((l) => l.pid === WON_ID)!;
    expect(won.slot).toBe(3);
    expect(won.sub).toBe(1);
    expect(won.pos).toBe('');
    const wonHtml = renderToStaticMarkup(
      <BoxscoreContent box={wonBox} highlightPlayerId={WON_ID} onOpenPlayer={() => undefined} />
    );
    const wonRow = wonHtml.match(/<tr[^>]*data-testid="boxscore-bat-row"[^>]*data-pid="1VI4ULP7M2BG000000U840Y"[\s\S]*?<\/tr>/)?.[0] || '';
    expect(wonRow).toContain('data-sub="1"');
    expect(wonRow).toContain('data-testid="boxscore-sub-arrow"');
    expect(wonRow).toContain('aria-label="3번 타순 교체 출전"');
    expect(wonRow).toContain('title="교체 출전"');
    expect(wonRow).toContain('data-testid="boxscore-sub-badge"');
    expect(wonRow).toContain('>교체<');
    expect(wonRow.replace(/<[^>]+>/g, ' ')).not.toMatch(/\d교/);
    expect(wonHtml).not.toContain('3교');

    const box0607 = getGameBoxscore(decoded, 1710348)!; // 2026-06-07 WOLVES vs 치악야구단 — 안민호 6번 교체 출전
    const an = box0607.awayBat.find((l) => l.name === '안민호')!;
    expect(an.slot).toBe(6);
    expect(an.sub).toBe(1);
    const anHtml = renderToStaticMarkup(
      <BoxscoreContent box={box0607} highlightPlayerId={an.pid} onOpenPlayer={() => undefined} />
    );
    const anRow = anHtml.match(new RegExp(`<tr[^>]*data-testid="boxscore-bat-row"[^>]*data-pid="${an.pid}"[\\s\\S]*?</tr>`))?.[0] || '';
    expect(anRow).toContain('aria-label="6번 타순 교체 출전"');
    expect(anRow).toContain('>교체<');
    expect(anRow.replace(/<[^>]+>/g, ' ')).not.toMatch(/\d교/);
    expect(anHtml).not.toContain('6교');
  });

  it('포지션까지 있는 교체 선수(이성모 · 9번 · 유) — 한 배지에 「유」+ 「교」 · 일반 선발 행은 타순 숫자 그대로', () => {
    const box = getGameBoxscore(decoded, 1702758)!; // 2026-03-28 싹쓰리 야구단 3 : 24 원주다저스 — 이성모 9번 교체 출전(유)
    const lee = box.awayBat.find((l) => l.name === '이성모')!;
    expect(lee.sub).toBe(1);
    expect(lee.slot).toBe(9);
    expect(lee.pos).toBe('유');
    const html = renderToStaticMarkup(
      <BoxscoreContent box={box} highlightPlayerId={lee.pid} onOpenPlayer={() => undefined} />
    );
    const subRow = html.match(new RegExp(`<tr[^>]*data-testid="boxscore-bat-row"[^>]*data-pid="${lee.pid}"[\\s\\S]*?</tr>`))?.[0] || '';
    expect(subRow).toContain('aria-label="9번 타순 교체 출전"');
    expect(subRow).toContain('data-testid="boxscore-sub-badge"');
    expect(subRow).toContain('>유</span><span>교</span>');
    expect(subRow).not.toContain('>교체<');
    // 선발 행(1번 김정우)은 타순 숫자만 — 화살표·교체 배지 없음
    const starter = box.awayBat.find((l) => l.sub === 0)!;
    const starterRow = html.match(new RegExp(`<tr[^>]*data-testid="boxscore-bat-row"[^>]*data-pid="${starter.pid}"[\\s\\S]*?</tr>`))?.[0] || '';
    expect(starterRow).not.toContain('boxscore-sub-arrow');
    expect(starterRow).not.toContain('boxscore-sub-badge');
    expect(starterRow).toContain(`tabular-nums">${starter.slot}</span>`);
  });

  it('2026 시즌 전체 — 교체 출전 타자 835행 모두 ↳ 화살표 + 교체 배지 · 「N교」 0건 · 136px 선수 열 폭 클래스 유지', () => {
    let checked = 0;
    const renderSide = (box: NonNullable<ReturnType<typeof getGameBoxscore>>, side: 'away' | 'home') => {
      const lines = side === 'away' ? box.awayBat : box.homeBat;
      const first = lines.find((l) => l.pid)?.pid;
      if (!first) return null;
      return { lines, html: renderToStaticMarkup(<BoxscoreContent box={box} highlightPlayerId={first} onOpenPlayer={() => undefined} />) };
    };
    for (const g of decoded.games) {
      const box = getGameBoxscore(decoded, g.gameId);
      if (!box) continue;
      for (const side of ['away', 'home'] as const) {
        const rendered = renderSide(box, side);
        if (!rendered || !rendered.lines.some((l) => l.sub > 0)) continue;
        const rows = [...rendered.html.matchAll(/<tr[^>]*data-testid="boxscore-bat-row"[^>]*>[\s\S]*?<\/tr>/g)].map((m) => m[0]);
        expect(rows.length).toBe(rendered.lines.length);
        rendered.lines.forEach((l, i) => {
          const row = rows[i];
          if (l.sub > 0) {
            expect(row).toContain(`data-sub="${l.sub}"`);
            expect(row).toContain('data-testid="boxscore-sub-arrow"');
            expect(row).toContain(`aria-label="${l.slot}번 타순 교체 출전"`);
            expect(row).toContain('title="교체 출전"');
            expect(row).toContain('data-testid="boxscore-sub-badge"');
            if (l.pos) expect(row).toContain(`>${l.pos}</span><span>교</span>`);
            else expect(row).toContain('>교체<');
            expect(row.replace(/<[^>]+>/g, ' ')).not.toMatch(/\d교/);
            checked += 1;
          } else {
            expect(row).not.toContain('boxscore-sub-arrow');
            expect(row).not.toContain('boxscore-sub-badge');
          }
        });
      }
    }
    expect(checked).toBe(835);
  }, 30000);

  it('시트 헤더·상태 문구 — 로딩/오류/경기 없음 (소스 가드)', () => {
    const src = read('src/features/wonju/components/profile/GameBoxscoreSheet.tsx');
    expect(src).toContain('data-testid="boxscore-loading"');
    expect(src).toContain('박스스코어를 불러오는 중');
    expect(src).toContain('data-testid="boxscore-error"');
    expect(src).toContain('박스스코어를 불러오지 못했어요');
    expect(src).toContain('data-testid="boxscore-retry"');
    expect(src).toContain('다시 시도');
    expect(src).toContain('경기 정보를 찾을 수 없어요');
    expect(src).toContain('useDialogA11y');
    expect(src).toContain('data-testid="boxscore-close"');
    // 줄 단위 표기·색 — 새 hex 색상 0건 (토큰 클래스만 사용)
    expect(src.match(/#[0-9a-fA-F]{3,8}/g) || []).toEqual([]);
    // sticky 불투명 배경 · 열 폭 · 가로 스크롤 힌트 · 표본 적음 제거 (2026-12-31 모바일 수정)
    expect(src).toContain('bg-row-hi');
    expect(src).toContain('sticky-col-edge');
    expect(src).toContain('좌우로 밀어 전체 기록 보기');
    expect(src).not.toContain('표본 적음');
    expect(src).not.toContain('bg-gold/[0.10]');
    expect(src).not.toContain('표본 적음 포함');
    // 교체 출전 표기 — ↳ 화살표 + 교체/교 배지 (2026-12-31 · 「N교」 표기 제거)
    expect(src).toContain('data-testid="boxscore-sub-arrow"');
    expect(src).toContain('data-testid="boxscore-sub-badge"');
    expect(src).toContain('title="교체 출전"');
    expect(src).toContain('번 타순 교체 출전');
    expect(src).not.toContain('batt.sub > 0 ? <span');
    expect(src).toContain('w-[136px] min-w-[136px] max-w-[136px]');
    // 타율 열 — 새 요청 0(이미 로드된 박스스코어 샤드로 그 경기까지 누적) · 타수 0이면 `—`
    expect(src).toContain('title="해당 경기까지의 시즌 누적 타율">타율</HeadCell>');
    expect(src).toContain('data-testid="boxscore-cum-avg"');
    expect(src).toContain('buildCumulativeAvgMap(file, gameId)');
    expect(src).not.toContain('시즌타율');
    expect(src).not.toContain('buildSeasonAvgMap');
    expect(src).not.toContain('loadBatterSeasons');
    expect(src).not.toContain('batter_seasons.json');
  });
});

describe('④-b 2026-12-31 — 스코어보드 3열 대칭 · 이닝표 슬림화 · 타자 표 「타율」(그 경기까지 누적) 열', () => {
  const season2026 = JSON.parse(read('public/data/web/seasons/2026.json')) as { b: any[] };
  const cellTexts = (rowHtml: string) => [...rowHtml.matchAll(/<td[^>]*>([^<]*)<\/td>/g)].map((m) => m[1].trim());
  const rowOf = (html: string, pid: string) =>
    html.match(new RegExp(`<tr[^>]*data-testid="boxscore-bat-row"[^>]*data-pid="${pid}"[\\s\\S]*?</tr>`))?.[0] || '';
  const avgOf = (map: Map<string, number>, pid: string) => formatSeasonAvg(map.get(pid));
  const chrono = <T extends { date: string; time: string; gameId: number }>(a: T, b: T) =>
    a.date.localeCompare(b.date) || (a.time || '').localeCompare(b.time || '') || a.gameId - b.gameId;

  // 원영식 2026 북원리그 8경기 — 시간순 누적 타율(.500 → … → .609)
  const WON_NORTH: { gid: number; date: string; h: number; ab: number; avg: string }[] = [
    { gid: 1706056, date: '2026-04-12', h: 2, ab: 4, avg: '.500' },
    { gid: 1706077, date: '2026-04-26', h: 2, ab: 4, avg: '.500' },
    { gid: 1710348, date: '2026-06-07', h: 3, ab: 4, avg: '.583' },
    { gid: 1710364, date: '2026-06-21', h: 2, ab: 2, avg: '.643' },
    { gid: 1710373, date: '2026-06-28', h: 1, ab: 3, avg: '.588' },
    { gid: 1712391, date: '2026-07-05', h: 1, ab: 2, avg: '.579' },
    { gid: 1712400, date: '2026-07-12', h: 2, ab: 3, avg: '.591' },
    { gid: 1712419, date: '2026-07-26', h: 1, ab: 1, avg: '.609' }
  ];

  it('formatSeasonAvg — `.531` · `1.000` · `.000` · 없음 `—`', () => {
    expect(formatSeasonAvg(0.531)).toBe('.531');
    expect(formatSeasonAvg(1)).toBe('1.000');
    expect(formatSeasonAvg(0)).toBe('.000');
    expect(formatSeasonAvg(14 / 23)).toBe('.609');
    expect(formatSeasonAvg(null)).toBe('—');
    expect(formatSeasonAvg(undefined)).toBe('—');
    expect(formatSeasonAvg(Number.NaN)).toBe('—');
  });

  it('buildCumulativeAvgMap — 날짜 → 시간 → game_id 순 누적 · 타 리그 미혼합 · 타수 0 제외', () => {
    // 파일 순서는 일부러 뒤섞는다 — 정렬은 date asc → time asc → game_id asc
    //   · 100(04-12 09:00) → 200(04-12 09:00, 같은 시각이라 game_id 작은 순) → 50(04-12 11:00, game_id 는 더 작지만 시간이 뒤)
    //   · 999 는 영서리그(다른 날) — 북원리그 누적에 섞이면 안 된다
    const players = [
      ['P1', '가', '1'],
      ['P2', '나', '2']
    ];
    const gameRow = (id: number, date: string, time: string, league: string) => [
      id, date, time, league, '태장2구장', '1', 'A팀', '2', 'B팀', 1, 0, [1], [0], 0, 0, 0
    ];
    const batRow = (side: number, p: number, ab: number, h: number) => [
      side, p, '', 1, 0, 1, ab, ab, h, 0, 0, 0, 0, 0, 0, 0
    ];
    const shard = {
      meta: { season: 2026 },
      players,
      games: [
        gameRow(50, '2026-04-12', '11:00', '북원리그'),
        gameRow(100, '2026-04-12', '09:00', '북원리그'),
        gameRow(999, '2026-04-01', '09:00', '영서리그'),
        gameRow(400, '2026-04-19', '09:00', '북원리그'),
        gameRow(200, '2026-04-12', '09:00', '북원리그')
      ],
      bat: {
        '100': [batRow(0, 0, 2, 1)], // P1 1/2 → .500
        '200': [batRow(0, 0, 2, 0), batRow(0, 1, 0, 0)], // P1 1/4 → .250 · P2 0/0 (첫 경기 타수 0 → `—`)
        '50': [batRow(0, 0, 2, 1)], // P1 2/6 → .333
        '999': [batRow(0, 0, 5, 5)], // 영서리그 P1 5/5 — 북원리그에 섞이면 안 된다
        '400': [batRow(0, 0, 1, 1), batRow(0, 1, 1, 1)] // P1 3/7 → .429 · P2 1/1 → 1.000
      }
    } as unknown as GameBoxscoresFile;

    expect(avgOf(buildCumulativeAvgMap(shard, 100), 'P1')).toBe('.500');
    expect(avgOf(buildCumulativeAvgMap(shard, 200), 'P1')).toBe('.250');
    expect(avgOf(buildCumulativeAvgMap(shard, 200), 'P2')).toBe('—');
    expect(buildCumulativeAvgMap(shard, 200).has('P2')).toBe(false);
    expect(avgOf(buildCumulativeAvgMap(shard, 50), 'P1')).toBe('.333');
    expect(avgOf(buildCumulativeAvgMap(shard, 400), 'P1')).toBe('.429');
    expect(avgOf(buildCumulativeAvgMap(shard, 400), 'P2')).toBe('1.000');
    // 영서리그 경기는 영서리그 기준으로만 — 북원리그 3/7 과 섞이지 않는다
    expect(avgOf(buildCumulativeAvgMap(shard, 999), 'P1')).toBe('1.000');
    // 없는 경기 → 빈 맵 → `—`
    expect(buildCumulativeAvgMap(shard, 123456).size).toBe(0);
    expect(avgOf(buildCumulativeAvgMap(shard, 123456), 'P1')).toBe('—');
  });

  it('원영식 2026 북원리그 — 첫 경기 .500(2/4) → 경기마다 누적 → 마지막 경기 .609(14/23) = 시즌 최종 타율', () => {
    const avgs: string[] = [];
    for (const g of WON_NORTH) {
      const map = buildCumulativeAvgMap(rawFile, g.gid);
      expect(avgOf(map, WON_ID)).toBe(g.avg);
      avgs.push(avgOf(map, WON_ID));
    }
    expect(avgs).toEqual(['.500', '.500', '.583', '.643', '.588', '.579', '.591', '.609']);
    // 첫 경기 누적 = 그 경기 h/ab · 2경기째 = (h1+h2)/(ab1+ab2) · 3경기째 = 7/12
    expect(avgOf(buildCumulativeAvgMap(rawFile, 1706056), WON_ID)).toBe(formatSeasonAvg(WON_NORTH[0].h / WON_NORTH[0].ab));
    expect(avgOf(buildCumulativeAvgMap(rawFile, 1706077), WON_ID)).toBe(
      formatSeasonAvg((WON_NORTH[0].h + WON_NORTH[1].h) / (WON_NORTH[0].ab + WON_NORTH[1].ab))
    );
    expect(avgOf(buildCumulativeAvgMap(rawFile, 1710348), WON_ID)).toBe(formatSeasonAvg(7 / 12));
    // 마지막 경기 누적 = 2026 시즌 최종 타율(seasons/2026.json 북원리그 14/23 = .609)
    const seasonNorth = season2026.b.find((r) => r.player_id === WON_ID && r.league_name === '북원리그');
    expect(seasonNorth.ab).toBe(23);
    expect(seasonNorth.h).toBe(14);
    expect(avgOf(buildCumulativeAvgMap(rawFile, 1712419), WON_ID)).toBe(formatSeasonAvg(seasonNorth.h / seasonNorth.ab));
    expect(formatSeasonAvg(seasonNorth.avg)).toBe('.609');
    // 영서리그 4경기 — 별도 누적(북원리그와 섞이지 않음): 1/2 .500 → 1/4 .250 → 2/6 .333 → 3/9 .333
    const WON_WEST: { gid: number; avg: string }[] = [
      { gid: 1702761, avg: '.500' }, // 03.28 청춘야구단 2 : 9 라인업 — 2타수 1안타
      { gid: 1706029, avg: '.250' }, // 04.11 머스틴스 8 : 5 라인업 — 2타수 0안타
      { gid: 1706036, avg: '.333' }, // 04.18 한 팬서스 5 : 13 라인업 — 2타수 1안타
      { gid: 1712713, avg: '.333' } // 06.27 원주파이터스 9 : 14 라인업 — 3타수 1안타
    ];
    for (const g of WON_WEST) expect(avgOf(buildCumulativeAvgMap(rawFile, g.gid), WON_ID)).toBe(g.avg);
    const seasonWest = season2026.b.find((r) => r.player_id === WON_ID && r.league_name === '영서리그');
    expect(avgOf(buildCumulativeAvgMap(rawFile, 1712713), WON_ID)).toBe(formatSeasonAvg(seasonWest.h / seasonWest.ab));
  });

  it('2026.07.26 GF로얄스 7 : 13 WOLVES — 헤더 「타율」· 툴팁 · 원영식 .609 · 합계 행 `—` · 「시즌타율」 0건', () => {
    const box = getGameBoxscore(decoded, 1712419)!;
    const cum = buildCumulativeAvgMap(rawFile, 1712419);
    const html = renderToStaticMarkup(
      <BoxscoreContent box={box} cumulativeAvg={cum} highlightPlayerId={WON_ID} onOpenPlayer={() => undefined} />
    );
    // 헤더: 「타율」은 타석 바로 뒤(마지막) · 툴팁 · 옛 「시즌타율」 0건
    expect(html).toContain('>타율</th>');
    expect(html).toContain('title="해당 경기까지의 시즌 누적 타율"');
    expect(html).not.toContain('시즌타율');
    expect(html.lastIndexOf('>타율</th>')).toBeGreaterThan(html.indexOf('>타석</th>'));
    // 기본 선택은 홈(WOLVES — 원영식) 타자 표 — 숫자 11칸, 마지막이 타율
    const row = rowOf(html, WON_ID);
    expect(row).toContain('data-testid="boxscore-cum-avg"');
    const nums = cellTexts(row);
    expect(nums).toHaveLength(11);
    expect(nums[10]).toBe('.609');
    // 강조 행의 타율 셀도 불투명 bg-row-hi
    expect(row.match(/<td[^>]*data-testid="boxscore-cum-avg"[^>]*>/)?.[0] || '').toContain('bg-row-hi');
    // 팀 동료 전원 — 그 경기까지 누적 타율과 일치
    for (const l of box.homeBat) {
      expect(cellTexts(rowOf(html, l.pid))[10]).toBe(formatSeasonAvg(cum.get(l.pid)));
    }
    // 합계 행 타율 셀은 `—`
    const total = html.match(/<tr[^>]*data-testid="boxscore-bat-total"[\s\S]*?<\/tr>/)?.[0] || '';
    expect(total).toContain('data-testid="boxscore-cum-avg"');
    expect(cellTexts(total).slice(-1)[0]).toBe('—');
  });

  it('뒤 경기가 아닌 경기에는 그 시점 누적 타율 — 06.07 원영식 .583(7/12) · 04.12 첫 경기 .500(2/4)', () => {
    // 2026.06.07 WOLVES 10 : 11 치악야구단 — 원영식 4타수 3안타 2홈런, 그 시점 누적 7/12 = .583 (시즌 최종 .609 아님)
    const box0607 = getGameBoxscore(decoded, 1710348)!;
    const html0607 = renderToStaticMarkup(
      <BoxscoreContent
        box={box0607}
        cumulativeAvg={buildCumulativeAvgMap(rawFile, 1710348)}
        highlightPlayerId={WON_ID}
        onOpenPlayer={() => undefined}
      />
    );
    const row0607 = rowOf(html0607, WON_ID);
    expect(cellTexts(row0607)[10]).toBe('.583');
    expect(cellTexts(row0607)[10]).not.toBe('.609');

    // 2026.04.12 원주 라피즈 6 : 16 WOLVES — 원영식 2026 북원리그 첫 경기 4타수 2안타 → 5할(.500)에 시작
    const boxFirst = getGameBoxscore(decoded, 1706056)!;
    const first = boxFirst.homeBat.find((l) => l.pid === WON_ID)!;
    expect([first.ab, first.h]).toEqual([4, 2]);
    const htmlFirst = renderToStaticMarkup(
      <BoxscoreContent
        box={boxFirst}
        cumulativeAvg={buildCumulativeAvgMap(rawFile, 1706056)}
        highlightPlayerId={WON_ID}
        onOpenPlayer={() => undefined}
      />
    );
    expect(cellTexts(rowOf(htmlFirst, WON_ID))[10]).toBe('.500');
  });

  it('타수 0이면 `—`(누적 타수 0) — 맵 미전달 표에서도 `—`', () => {
    // 1702755 한 팬서스 @ 명성S — 이상우는 이 경기까지 누적 타수 0
    const zeroBox = getGameBoxscore(decoded, 1702755)!;
    const zeroMan = zeroBox.awayBat.find((l) => l.name === '이상우')!;
    expect(zeroMan.ab).toBe(0);
    const cumZero = buildCumulativeAvgMap(rawFile, 1702755);
    expect(cumZero.has(zeroMan.pid)).toBe(false);
    const htmlZero = renderToStaticMarkup(
      <BoxscoreContent box={zeroBox} cumulativeAvg={cumZero} highlightPlayerId={zeroMan.pid} onOpenPlayer={() => undefined} />
    );
    const zeroRow = rowOf(htmlZero, zeroMan.pid);
    expect(cellTexts(zeroRow)[10]).toBe('—');
    expect(zeroRow.match(/<td[^>]*data-testid="boxscore-cum-avg"[^>]*>/)?.[0] || '').toContain('data-missing="1"');
    // 맵 없이 렌더해도 타율은 `—` · 테이블은 그대로
    const htmlNoMap = renderToStaticMarkup(
      <BoxscoreContent box={zeroBox} highlightPlayerId={zeroMan.pid} onOpenPlayer={() => undefined} />
    );
    expect(cellTexts(rowOf(htmlNoMap, zeroMan.pid))[10]).toBe('—');
    expect(htmlNoMap).toContain('>타율</th>');
  });

  it('각 선수의 마지막 경기 누적 타율 = 2026 시즌 최종 타율(h/ab) — 701개 리그·선수 기록 전수 일치', () => {
    // 리그·선수별 마지막 출전 경기(시간순) — 그 경기 스냅샷이 시즌 최종 타율이어야 한다
    const ordered = [...decoded.games].sort(chrono);
    const lastGidByLeaguePid = new Map<string, number>();
    for (const g of ordered) {
      for (const l of decoded.batByGame.get(g.gameId) || []) {
        if (l.pid) lastGidByLeaguePid.set(`${g.league}|${l.pid}`, g.gameId);
      }
    }
    let checked = 0;
    for (const row of season2026.b) {
      if (!row.ab || row.ab <= 0) continue;
      const gid = lastGidByLeaguePid.get(`${row.league_name}|${row.player_id}`);
      if (!gid) continue;
      const map = buildCumulativeAvgMap(rawFile, gid);
      expect(formatSeasonAvg(map.get(row.player_id))).toBe(formatSeasonAvg(row.h / row.ab));
      checked += 1;
    }
    expect(checked).toBe(701);
  });

  it('2026 전체 241경기 — 타자 행 누적 타율 = 그 경기까지(리그·선수) h/ab · 독립 계산 일치(타 리그 섞임 0)', () => {
    // 독립 계산: 날짜 → 시간 → game_id 순 정렬해 (리그, 선수)별 누적 h/ab
    const ordered = [...decoded.games].sort(chrono);
    const cum = new Map<string, { h: number; ab: number }>();
    const expectedByGame = new Map<number, Map<string, string>>();
    for (const g of ordered) {
      for (const l of decoded.batByGame.get(g.gameId) || []) {
        if (!l.pid) continue;
        const key = `${g.league}|${l.pid}`;
        const c = cum.get(key) || { h: 0, ab: 0 };
        c.h += l.h;
        c.ab += l.ab;
        cum.set(key, c);
        let m = expectedByGame.get(g.gameId);
        if (!m) {
          m = new Map();
          expectedByGame.set(g.gameId, m);
        }
        m.set(l.pid, c.ab > 0 ? formatSeasonAvg(c.h / c.ab) : '—');
      }
    }
    let checked = 0;
    let missing = 0;
    for (const g of decoded.games) {
      const box = getGameBoxscore(decoded, g.gameId);
      if (!box) continue;
      const first = box.homeBat.find((l) => l.pid)?.pid;
      if (!first) continue;
      const map = buildCumulativeAvgMap(rawFile, g.gameId);
      const html = renderToStaticMarkup(
        <BoxscoreContent box={box} cumulativeAvg={map} highlightPlayerId={first} onOpenPlayer={() => undefined} />
      );
      const expected = expectedByGame.get(g.gameId)!;
      for (const l of box.homeBat) {
        const want = expected.get(l.pid) || '—';
        expect(cellTexts(rowOf(html, l.pid))[10]).toBe(want);
        checked += 1;
        if (want === '—') missing += 1;
      }
    }
    expect(checked).toBeGreaterThan(2000);
    expect(missing).toBeLessThan(checked);
  }, 30000);

  it('스코어보드 — 3열 대칭(팀 | 7 : 13 | 팀) · 이긴 팀 점수만 골드 · 이닝표는 「원정/홈」 배지로 슬림화', () => {
    const box = getGameBoxscore(decoded, 1712419)!;
    const html = renderToStaticMarkup(<BoxscoreContent box={box} onOpenPlayer={() => undefined} />);
    const board = html.slice(html.indexOf('data-testid="boxscore-scoreboard"'), html.indexOf('<table'));
    expect(board).toContain('grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]');
    // 상단 스코어보드는 3루(원정) · 1루(홈) 배지 그대로 · 팀명 중앙 정렬
    expect(board).toContain('3루(원정)');
    expect(board).toContain('1루(홈)');
    expect(board).toContain('items-center text-center');
    expect(board).toContain('truncate');
    // 가운데 스코어 블록: 7 : 13 · 이긴 팀(홈 13)만 골드 · 패한 팀(원정 7)은 밝은 회색
    expect(board).toContain('data-testid="boxscore-score"');
    const awayTag = board.match(/<span[^>]*data-testid="boxscore-score-away"[^>]*>/)?.[0] || '';
    const homeTag = board.match(/<span[^>]*data-testid="boxscore-score-home"[^>]*>/)?.[0] || '';
    expect(awayTag).toContain('text-3xl');
    expect(homeTag).toContain('text-gold-soft');
    expect(awayTag).not.toContain('text-gold-soft');
    expect(board).toContain('text-xl text-ink-3');

    // 이닝표 — 배지는 「원정」/「홈」 · 셀 슬림(min-w 22px · px-1) · R H E 유지
    const linescore = html.match(/<table[^>]*data-testid="boxscore-linescore"[\s\S]*?<\/table>/)?.[0] || '';
    expect(linescore).toContain('>원정</span>');
    expect(linescore).toContain('>홈</span>');
    // 배지 글자는 「원정/홈」만 — 3루(원정)·1루(홈) 은 title 툴팁에만 남긴다
    expect(linescore).not.toContain('3루(원정)</span>');
    expect(linescore).not.toContain('1루(홈)</span>');
    expect(linescore).toContain('min-w-[22px] px-1');
    expect(linescore).toContain('sticky-col-edge');
    expect(linescore).toContain('bg-card');
    for (const label of ['R', 'H', 'E']) expect(linescore).toContain(`>${label}</th>`);
    expect(linescore).toContain('>7<');
    expect(linescore).toContain('>13<');
  });
});

describe('⑤ lazy 분리 — 프로필 첫 진입 청크에 게임로그·박스스코어 없음', () => {
  const profileView = read('src/features/wonju/components/ProfileView.tsx');
  const recordsTab = read('src/features/wonju/components/profile/ProfileRecordsTab.tsx');
  const gameLogSrc = read('src/features/wonju/gameLog.ts');
  const dataClient = read('src/features/wonju/dataClient.ts');

  it('ProfileView 는 ProfileRecordsTab(이미 lazy) 에 openPlayerProfile 만 넘긴다', () => {
    expect(profileView).toContain('openPlayerProfile={openPlayerProfile}');
    expect(profileView).not.toContain('GameBoxscoreSheet');
    expect(profileView).not.toContain('PlayerGameLogCard');
    expect(profileView).not.toContain('loadGameBoxscoresSeason');
    expect(profileView).not.toContain('boxscores_');
  });

  it('ProfileRecordsTab — 게임로그 카드 + 박스스코어 시트 React.lazy', () => {
    expect(recordsTab).toContain("lazy(() => import('./GameBoxscoreSheet'))");
    expect(recordsTab).toContain('<PlayerGameLogCard');
    expect(recordsTab).toContain('isGameLogSeason(season)');
    expect(recordsTab).toContain('<Suspense fallback={<BoxscoreSheetFallback />}>');
    // 누적 타율 원천은 이미 로드된 boxscores_{연도}.json 샤드 — batters·추가 로더 없음
    expect(recordsTab).not.toContain('batters');
    expect(recordsTab).not.toContain('batter_seasons.json');
    expect(gameLogSrc).toContain('export function buildCumulativeAvgMap');
    expect(gameLogSrc).not.toContain('buildSeasonAvgMap');
    // ProfileView → ProfileRecordsTab 사이에 batters prop 이 더 이상 없다
    const recordsBlock = profileView.slice(
      profileView.indexOf('<ProfileRecordsTab'),
      profileView.indexOf('/>', profileView.indexOf('<ProfileRecordsTab'))
    );
    expect(recordsBlock).toContain('openPlayerProfile={openPlayerProfile}');
    expect(recordsBlock).not.toContain('batters');
  });

  it('데이터 로더 — 기록 탭이 열릴 때만 games/boxscores_{연도}.json 1회 (memo 캐시)', () => {
    expect(dataClient).toContain('export function loadGameBoxscoresSeason');
    expect(dataClient).toContain('games/boxscores_${year}.json');
    expect(dataClient).toContain('memo(`gameBoxscores:${year}`');
    // PlayerGameLogCard 가 마운트될 때만 로더 호출
    const card = read('src/features/wonju/components/profile/PlayerGameLogCard.tsx');
    expect(card).toContain('loadGameBoxscoresSeason<GameBoxscoresFile>(String(seasonYear))');
    // 시즌 자격을 먼저 검사하고, 부적격이면 요청하지 않는다
    expect(card).toContain('if (!eligible)');
  });

  it('gameLog.ts — 이닝 표기 공식은 outs%3 만 사용(.3 금지 주석·가드)', () => {
    expect(gameLogSrc).toContain('safe % 3');
    expect(gameLogSrc).toContain('`.3`');
  });
});
