import { describe, expect, it } from 'vitest';
import { resolveDataFileVersion } from '../dataCache';

describe('dataCache — 파일별 캐시 해시(앞 8자) · 빌드 태그 폴백', () => {
  const hashes = {
    'web/seasons/2025.json': 'a1b2c3d4e5f60718',
    'games/gold_glove.json': '4D0850131B0A0DFD'
  };

  it('맵에 있으면 sha256 앞 8자를 ?v= 버전으로 사용한다', () => {
    expect(resolveDataFileVersion('web/seasons/2025.json', hashes, '7630dc7')).toBe('a1b2c3d4');
    expect(resolveDataFileVersion('games/gold_glove.json', hashes, '7630dc7')).toBe('4D085013');
  });

  it('맵에 없거나 형식이 잘못되면 빌드 태그로 폴백한다 (샤드 JSON 등)', () => {
    expect(resolveDataFileVersion('games/splits/ab.json', hashes, '7630dc7')).toBe('7630dc7');
    expect(resolveDataFileVersion('web/seasons/2026.json', hashes, '7630dc7')).toBe('7630dc7');
    expect(resolveDataFileVersion('web/seasons/2025.json', { 'web/seasons/2025.json': 'short' }, '7630dc7')).toBe(
      '7630dc7'
    );
    expect(resolveDataFileVersion('', hashes, '7630dc7')).toBe('7630dc7');
  });

  it('앞쪽 슬래시 · 쿼리 문자열이 붙어도 같은 파일 키로 찾는다', () => {
    expect(resolveDataFileVersion('/web/seasons/2025.json', hashes, 'tag')).toBe('a1b2c3d4');
    expect(resolveDataFileVersion('web/seasons/2025.json?x=1', hashes, 'tag')).toBe('a1b2c3d4');
    expect(resolveDataFileVersion('  web/seasons/2025.json  ', hashes, 'tag')).toBe('a1b2c3d4');
  });
});
