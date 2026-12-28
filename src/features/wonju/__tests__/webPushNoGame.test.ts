import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

// 시즌 중(3~11월) 경기 없음 알림 · 비시즌(12~2월) 미발송 로직은 배치(파이썬) 쪽
// `scripts/send_web_push.py` 에 있다. `npm test` 한 번으로 단위 테스트
// (`scripts/test_send_web_push.py`)까지 함께 검증한다.
// (Vitest 작업 디렉터리 = 저장소 루트)

const RUNNER = `
import sys, unittest
sys.path.insert(0, 'scripts')
import test_send_web_push
suite = unittest.defaultTestLoader.loadTestsFromModule(test_send_web_push)
runner = unittest.TextTestRunner(stream=sys.stdout, verbosity=1)
res = runner.run(suite)
print(f"RUN={res.testsRun} FAILURES={len(res.failures)} ERRORS={len(res.errors)}")
sys.exit(0 if res.wasSuccessful() and res.testsRun >= 14 else 1)
`;

describe('시즌 중 경기 없음 Web Push (scripts/send_web_push.py)', () => {
  it('단위 테스트 전수 통과 — 시즌 중 0건 · 비시즌 미발송 · 팀별 휴식 · 이중자 우선순위 · dry-run', () => {
    const out = execFileSync('python3', ['-c', RUNNER], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe']
    });
    expect(out).toContain('OK');
    expect(out).toMatch(/RUN=(\d+) FAILURES=0 ERRORS=0/);
  }, 30_000);
});
