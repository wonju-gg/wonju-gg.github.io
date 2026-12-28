import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

// 수훈 타자 공식은 배치(파이썬) 쪽 순수 함수 `scripts/game_mvp.py` 에 있다.
// `npm test` 한 번으로 수훈 공식 · 사이클링 히트 · 장외/그라운드 홈런 제외 · 몰수 · 타이브레이커
// 단위 테스트(scripts/test_game_mvp.py)까지 함께 검증한다.
// (Vitest 작업 디렉터리 = 저장소 루트)

const RUNNER = `
import sys, unittest
sys.path.insert(0, 'scripts')
import test_game_mvp
suite = unittest.defaultTestLoader.loadTestsFromModule(test_game_mvp)
runner = unittest.TextTestRunner(stream=sys.stdout, verbosity=1)
res = runner.run(suite)
print(f"RUN={res.testsRun} FAILURES={len(res.failures)} ERRORS={len(res.errors)}")
sys.exit(0 if res.wasSuccessful() and res.testsRun >= 13 else 1)
`;

describe('수훈 타자 자체 산정 공식 (scripts/game_mvp.py)', () => {
  it('단위 테스트 전수 통과 — 사이클링 히트 · 장외 홈런 · 그라운드 홈런 제외 · 몰수 · 타이브레이커', () => {
    const out = execFileSync('python3', ['-c', RUNNER], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe']
    });
    expect(out).toContain('OK');
    expect(out).toMatch(/RUN=(\d+) FAILURES=0 ERRORS=0/);
  }, 30_000);
});
