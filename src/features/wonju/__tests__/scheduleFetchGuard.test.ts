import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

// 일정 수집 배치 Fail-Closed 가드(scripts/fetch_upcoming_schedule.py) 단위 테스트를
// `npm test` 한 번으로 함께 검증한다.

const RUNNER = `
import sys, unittest
sys.path.insert(0, 'scripts')
import test_fetch_upcoming_schedule
suite = unittest.defaultTestLoader.loadTestsFromModule(test_fetch_upcoming_schedule)
runner = unittest.TextTestRunner(stream=sys.stdout, verbosity=1)
res = runner.run(suite)
print(f"RUN={res.testsRun} FAILURES={len(res.failures)} ERRORS={len(res.errors)}")
sys.exit(0 if res.wasSuccessful() and res.testsRun >= 12 else 1)
`;

describe('일정 수집 Fail-Closed 가드 (scripts/fetch_upcoming_schedule.py)', () => {
  it('비정상 빈 응답 · HTTP 오류 · 깨진 HTML · 부분 파싱을 차단하고 정상 비시즌 0건은 통과', () => {
    const out = execFileSync('python3', ['-c', RUNNER], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe']
    });
    expect(out).toContain('OK');
    expect(out).toMatch(/RUN=(\d+) FAILURES=0 ERRORS=0/);
  }, 30_000);
});
