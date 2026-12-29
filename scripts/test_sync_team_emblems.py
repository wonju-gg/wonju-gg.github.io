#!/usr/bin/env python3
"""팀 엠블럼 동기화 하드닝 단위 테스트 (2026-12-29).

  · 다운로드 실패 시 기존 정상 .webp·manifest 보존 (삭제 + exit 0 버그 차단)
  · 0건 Fail-Closed (기존 파일·manifest 무수정 · return 1)
  · sourceUrl 증분 캐시 + 변경 없음 noop(manifest.json 무수정 · updatedAt 유지)
  · --prune 옵트인 정리 (기본 실행은 삭제 0)
  · 투명/단색 로고 오탐 방지 · 기존 32팀 정상 파일 100% 보존
"""

from __future__ import annotations

import contextlib
import io
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock
from urllib.error import URLError

ROOT = Path(__file__).resolve().parents[1]
SCRIPTS = ROOT / "scripts"
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))

import sync_team_emblems as em  # noqa: E402

from PIL import Image  # noqa: E402


def png_two_colors(size: int = 32) -> bytes:
    img = Image.new("RGBA", (size, size), (255, 255, 255, 255))
    for x in range(size // 2):
        for y in range(size):
            img.putpixel((x, y), (200, 30, 40, 255))
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


class EmblemHardeningTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.clubs_path = self.root / "clubs.json"
        self.emblem_dir = self.root / "emblems"
        self.manifest_path = self.emblem_dir / "manifest.json"
        self.clubs = {
            "100": {"club_id": "100", "latest_name": "WOLVES", "names_seen": ["WOLVES"], "seasons_seen": [2026], "latest_emblem_url": "https://img.example/100.png"},
            "200": {"club_id": "200", "latest_name": "노블레스", "names_seen": ["노블레스"], "seasons_seen": [2026], "latest_emblem_url": "https://img.example/200.png"},
        }
        self.clubs_path.write_text(json.dumps(self.clubs, ensure_ascii=False), encoding="utf-8")
        patches = [
            mock.patch.object(em, "CLUBS_PATH", self.clubs_path),
            mock.patch.object(em, "EMBLEM_DIR", self.emblem_dir),
            mock.patch.object(em, "MANIFEST_PATH", self.manifest_path),
            mock.patch.object(em.time, "sleep", lambda *_: None),
        ]
        for p in patches:
            p.start()
            self.addCleanup(p.stop)

    def _run(self, fetcher, dry_run: bool = False, prune: bool = False):
        out, err = io.StringIO(), io.StringIO()
        with mock.patch.object(em, "fetch_bytes", side_effect=fetcher), contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = em.run((2026,), dry_run, 0.1, prune=prune)
        return code, out.getvalue(), err.getvalue()

    def test_first_run_downloads_and_records_source_url(self):
        calls = []

        def fetcher(url, timeout):
            calls.append(url)
            return png_two_colors(), "image/png"

        code, out, _ = self._run(fetcher)
        self.assertEqual(code, 0)
        self.assertEqual(len(calls), 2)
        manifest = json.loads(self.manifest_path.read_text(encoding="utf-8"))
        self.assertEqual(manifest["count"], 2)
        self.assertEqual(manifest["clubs"]["100"]["sourceUrl"], "https://img.example/100.png")
        self.assertTrue((self.emblem_dir / "100.webp").exists())
        self.assertTrue((self.emblem_dir / "200.webp").exists())
        self.assertFalse(list(self.emblem_dir.glob("*.tmp")))

    def test_same_source_url_uses_cache_and_noop_keeps_manifest(self):
        self.assertEqual(self._run(lambda url, timeout: (png_two_colors(), "image/png"))[0], 0)
        before = self.manifest_path.read_bytes()
        calls = []

        def fetcher(url, timeout):
            calls.append(url)
            raise AssertionError("캐시 적중 시 다운로드하지 않는다")

        code, out, _ = self._run(fetcher)
        self.assertEqual(code, 0)
        self.assertEqual(calls, [])
        self.assertIn("[noop]", out)
        self.assertEqual(self.manifest_path.read_bytes(), before)  # updatedAt 유지 · 무수정

    def test_changed_source_url_triggers_redownload(self):
        self.assertEqual(self._run(lambda url, timeout: (png_two_colors(), "image/png"))[0], 0)
        clubs = json.loads(self.clubs_path.read_text(encoding="utf-8"))
        clubs["100"]["latest_emblem_url"] = "https://img.example/100-v2.png"
        self.clubs_path.write_text(json.dumps(clubs, ensure_ascii=False), encoding="utf-8")
        calls = []

        def fetcher(url, timeout):
            calls.append(url)
            return png_two_colors(40), "image/png"

        code, _, _ = self._run(fetcher)
        self.assertEqual(code, 0)
        self.assertEqual(calls, ["https://img.example/100-v2.png"])

    def test_download_failure_preserves_existing_webp_and_manifest_entry(self):
        self.assertEqual(self._run(lambda url, timeout: (png_two_colors(), "image/png"))[0], 0)
        file_before = (self.emblem_dir / "100.webp").read_bytes()
        manifest_before = json.loads(self.manifest_path.read_text(encoding="utf-8"))
        # 100 URL 변경 후 다운로드 실패 → 기존 파일·항목 보존
        clubs = json.loads(self.clubs_path.read_text(encoding="utf-8"))
        clubs["100"]["latest_emblem_url"] = "https://img.example/100-new.png"
        self.clubs_path.write_text(json.dumps(clubs, ensure_ascii=False), encoding="utf-8")

        def fetcher(url, timeout):
            if "100-new" in url:
                raise URLError("connection reset")
            return png_two_colors(), "image/png"

        code, out, _ = self._run(fetcher)
        self.assertEqual(code, 0)
        self.assertEqual((self.emblem_dir / "100.webp").read_bytes(), file_before)
        manifest = json.loads(self.manifest_path.read_text(encoding="utf-8"))
        self.assertIn("100", manifest["clubs"])
        self.assertEqual(manifest["clubs"]["100"]["sourceUrl"], manifest_before["clubs"]["100"]["sourceUrl"])
        self.assertTrue(any(s["clubId"] == "100" and s["reason"] == "download_failed" for s in manifest["skipped"]))

    def test_all_failures_with_no_existing_is_fail_closed(self):
        def fetcher(url, timeout):
            raise URLError("down")

        code, _, err = self._run(fetcher)
        self.assertEqual(code, 1)
        self.assertFalse(self.manifest_path.exists())
        self.assertIn("Fail-Closed", err)

    def test_all_failures_with_existing_preserves_everything(self):
        self.assertEqual(self._run(lambda url, timeout: (png_two_colors(), "image/png"))[0], 0)
        manifest_before = self.manifest_path.read_bytes()
        files_before = {p.name: p.read_bytes() for p in self.emblem_dir.glob("*.webp")}
        # 두 팀 모두 URL 변경 + 다운로드 실패
        clubs = json.loads(self.clubs_path.read_text(encoding="utf-8"))
        for cid in ("100", "200"):
            clubs[cid]["latest_emblem_url"] = f"https://img.example/{cid}-new.png"
        self.clubs_path.write_text(json.dumps(clubs, ensure_ascii=False), encoding="utf-8")

        # 캐시가 아니라 실패 경로를 타도록 기존 파일을 지우지 않고 URL 만 바꾼 상태
        code, _, err = self._run(lambda url, timeout: (_ for _ in ()).throw(URLError("down")))
        self.assertEqual(code, 1)  # 신규 0 · 캐시 0 → 0건 Fail-Closed
        self.assertIn("Fail-Closed", err)
        self.assertEqual(self.manifest_path.read_bytes(), manifest_before)  # manifest 무수정
        self.assertEqual({p.name: p.read_bytes() for p in self.emblem_dir.glob("*.webp")}, files_before)

    def test_stale_webp_deleted_only_with_prune(self):
        self.assertEqual(self._run(lambda url, timeout: (png_two_colors(), "image/png"))[0], 0)
        stale = self.emblem_dir / "999.webp"
        stale.write_bytes(png_two_colors())
        # 기본 실행 → 삭제 0
        code, out, _ = self._run(lambda url, timeout: (png_two_colors(), "image/png"))
        self.assertEqual(code, 0)
        self.assertTrue(stale.exists())
        # --prune → 정리
        code, out, _ = self._run(lambda url, timeout: (png_two_colors(), "image/png"), prune=True)
        self.assertEqual(code, 0)
        self.assertFalse(stale.exists())
        self.assertIn("정리 1개", out)

    def test_dry_run_writes_nothing(self):
        code, out, _ = self._run(lambda url, timeout: (png_two_colors(), "image/png"), dry_run=True)
        self.assertEqual(code, 0)
        self.assertFalse(self.manifest_path.exists())
        self.assertFalse(self.emblem_dir.exists() and list(self.emblem_dir.glob("*.webp")))
        self.assertIn("[dry-run]", out)

    def test_existing_32_emblems_all_pass_blank_check(self):
        real_dir = ROOT / "public" / "emblems"
        files = sorted(real_dir.glob("*.webp"))
        if not files:
            self.skipTest("public/emblems 비어 있음")
        flagged = []
        for fp in files:
            img = Image.open(fp)
            img.load()
            if em.is_blank_image(img):
                flagged.append(fp.name)
        self.assertEqual(flagged, [], "기존 정상 엠블럼이 빈 이미지로 오탐되면 안 된다")
        self.assertGreaterEqual(len(files), 32)

    def test_blank_detection_allows_transparent_single_color_but_blocks_solid_canvas(self):
        # 투명 배경 위 단색 마크(불투명 40%) = 정상 로고
        transparent_logo = Image.new("RGBA", (32, 32), (0, 0, 0, 0))
        for x in range(32):
            for y in range(13):
                transparent_logo.putpixel((x, y), (30, 90, 200, 255))
        # 32x32 중 32x13 = 416/1024 ≈ 41% 불투명 · 단색 → 정상 로고
        self.assertFalse(em.is_blank_image(transparent_logo))
        # 캔버스 전체가 단색 흰색 = 자리표시 → 차단
        solid_white = Image.new("RGBA", (32, 32), (255, 255, 255, 255))
        self.assertTrue(em.is_blank_image(solid_white))
        # 완전 투명 = 차단
        empty = Image.new("RGBA", (32, 32), (0, 0, 0, 0))
        self.assertTrue(em.is_blank_image(empty))


if __name__ == "__main__":
    unittest.main()
