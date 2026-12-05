"""OCR 本机 HTTP 路由测试：白名单、token / Origin 鉴权、不泄漏路径、生命周期清理。"""

import tempfile
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, patch

from aiohttp import ClientSession

from backend.api.server import DesktopService


class OcrServerTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="kaizhi-ocr-srv-")
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.service = DesktopService(self.root, self.root, AsyncMock(return_value=False))
        await self.service.start()
        self.addAsyncCleanup(self.service.close)
        self.client = ClientSession()
        self.addAsyncCleanup(self.client.close)
        self.headers = {"Origin": self.service.origin, "X-Kaizhi-Token": self.service.token}

    async def call(self, name: str, args=None, headers=None):
        async with self.client.post(
            self.service.origin + "/api/" + name,
            headers=self.headers if headers is None else headers,
            json={} if args is None else args,
        ) as r:
            if r.content_type != "application/json":
                return r.status, await r.text()
            return r.status, await r.json()

    async def test_requires_token_and_origin(self):
        status, _ = await self.call("ocr_search", {"query": "test"}, headers={"Origin": self.service.origin})
        self.assertEqual(status, 403)

        status2, _ = await self.call(
            "ocr_search",
            {"query": "test"},
            headers={"Origin": "http://evil.invalid", "X-Kaizhi-Token": self.service.token},
        )
        self.assertEqual(status2, 403)

    async def test_non_whitelisted_ocr_methods_return_404(self):
        for name in ("ocr__resolve", "ocr_close", "_resolve_sync", "close", "ocr_put_text_bogus"):
            status, _ = await self.call(name, {})
            self.assertEqual(status, 404, name)

    async def test_missing_doc_and_deleted_file_never_leak_paths(self):
        status, body = await self.call("ocr_page", {"docId": "nonexistent-doc", "page": 1})
        self.assertEqual(status, 400)
        self.assertTrue(body["error"].startswith("OCR_MISSING："))
        self.assertNotIn(str(self.root), body["error"])
        self.assertNotIn(self.root.name, body["error"])

        # Import a real PDF, then remove the file on disk -> FileNotFoundError must convert to OCR_MISSING without path
        pdf = self.root / "secret-dir" / "my-private-exam.pdf"
        pdf.parent.mkdir()
        pdf.write_bytes(b"%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n")
        (doc,) = self.service.lib.import_documents([str(pdf)])
        pdf.unlink()

        status2, body2 = await self.call("ocr_page", {"docId": doc["id"], "page": 1})
        self.assertEqual(status2, 400)
        self.assertTrue(body2["error"].startswith("OCR_MISSING："))
        self.assertNotIn("secret-dir", body2["error"])
        self.assertNotIn("my-private-exam", body2["error"])
        self.assertNotIn(str(self.root), body2["error"])

    async def test_cache_only_commands_work_over_http(self):
        status, hits = await self.call("ocr_search", {"query": "线性代数"})
        self.assertEqual(status, 200)
        self.assertEqual(hits, [])

        status2, cleared = await self.call("ocr_clear", {})
        self.assertEqual(status2, 200)
        self.assertEqual(cleared["cleared"], "all")

    async def test_ocr_put_text_whitelisted_and_guarded(self):
        # 无 token 被拒
        no_tok, _ = await self.call("ocr_put_text", {"docId": "doc-1", "page": 1, "text": "hi"}, headers={"Origin": self.service.origin})
        self.assertEqual(no_tok, 403)

        pdf = self.root / "vision.pdf"
        pdf.write_bytes(b"%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n")
        (doc,) = self.service.lib.import_documents([str(pdf)])

        status, body = await self.call("ocr_put_text", {"docId": doc["id"], "page": 1, "text": "高精度公式：E = mc^2"})
        self.assertEqual(status, 200)
        self.assertEqual(body["engine"], "vision")
        self.assertEqual(body["status"], "ok")

        status_s, hits = await self.call("ocr_search", {"query": "高精度公式"})
        self.assertEqual(status_s, 200)
        self.assertEqual(hits, [{"docId": doc["id"], "pages": [1], "hits": 1}])

    async def test_clear_and_close_propagate_to_ocr(self):
        with patch.object(self.service.ocr, "ocr_cancel", new=AsyncMock(return_value=True)) as cancel_mock:
            await self.service.clear()
        cancel_mock.assert_awaited_once()

        # Verify close() calls ocr.close()
        svc2 = DesktopService(self.root / "s2", self.root, AsyncMock(return_value=False))
        await svc2.start()
        real_close = svc2.ocr.close
        called = []

        def spy_close():
            called.append(True)
            return real_close()

        with patch.object(svc2.ocr, "close", side_effect=spy_close):
            await svc2.close()
        self.assertEqual(called, [True])


if __name__ == "__main__":
    unittest.main()
