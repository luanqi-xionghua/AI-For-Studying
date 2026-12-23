"""资料检索：用假响应覆盖同步、过滤、去重、检索、闸门、白名单与容错。"""

import asyncio
import base64
import io
import sqlite3
import tempfile
import time
import unittest
import zipfile
from pathlib import Path
from unittest.mock import AsyncMock, patch
from xml.sax.saxutils import escape as xml_escape

from aiohttp import ClientSession

from backend.api.server import DesktopService
from backend.services import material_index as core
from backend.services.materials import Materials

NOW = int(time.time() * 1000)

OPENISE_TREE = {
    "sha": "tree-openise",
    "truncated": False,
    "tree": [
        {"path": "大一公共课程/大一下/线代/17线代期末试题答案.pdf", "type": "blob", "size": 1913880},
        {"path": "智能科学与技术/大二下/计算机网络/2021年秋季学期/真题/12级计网/期末考试答案-2014计算机网络A.pdf",
         "type": "blob", "size": 322939},
        {"path": "智能科学与技术/大二下/计算机网络/2021年秋季学期/复习资料/计算机网络复习提纲.pdf",
         "type": "blob", "size": 2211237},
        {"path": "智能科学与技术/大二上/数据结构与算法/2021年春季学期/大作业/main.cpp",
         "type": "blob", "size": 597},
        {"path": "README.md", "type": "blob", "size": 4096},
        {"path": ".github/workflows/sync.yml", "type": "blob", "size": 512},
    ],
}

SYSU_TREE = {
    "sha": "tree-sysu",
    "truncated": False,
    "tree": [
        {"path": "计算机网络/12级计网/期末考试答案-2014计算机网络A.pdf", "type": "blob", "size": 322939},
        {"path": "数据库系统原理/08数据库期中试卷/P5069868.JPG", "type": "blob", "size": 3145728},
        {"path": "数据库系统原理/08数据库期中试卷/P5069869.JPG", "type": "blob", "size": 3145728},
        {"path": "数据库系统原理/08数据库期中试卷/P5069870.JPG", "type": "blob", "size": 3145728},
    ],
}

ARXIV_PAGES = {
    1: {
        "items": [
            {"id": 3683, "title": "期末考试答案-2014计算机网络A",
             "file_name": "期末考试答案-2014计算机网络A.pdf", "file_size": 322939,
             "course_name": "计算机网络", "category": "study_material",
             "sub_category": "other", "year": 2014, "description": ""},
            {"id": 2260, "title": "自辨课后答案", "file_name": "自辨课后答案.pdf",
             "file_size": 390955, "course_name": "自然辩证法", "category": "study_material",
             "sub_category": "other", "year": None, "description": ""},
            {"id": 5291, "title": "计算机网络 PPT", "file_name": "计算机网络ppt.zip",
             "file_size": 2000000, "course_name": "计算机网络", "category": "study_material",
             "sub_category": "other", "year": None, "description": ""},
            {"id": 5320, "title": "zounty-unauth-material", "file_name": "mat.txt",
             "file_size": 40, "course_name": None, "category": "study_material",
             "sub_category": "other", "year": None, "description": ""},
        ],
        "total": 4, "page": 1, "page_size": 100, "total_pages": 1,
    },
}

ARXIV_PACKAGES = {
    1: {
        "items": [
            {"id": 46, "title": "计算机网络", "file_name": "计算机网络.zip",
             "file_size": 22283228, "course_name": "计算机网络", "description": ""},
            {"id": 200, "title": "zuno_../../../zountyWriteProbe_3",
             "file_name": "zuno_../../../zountyWriteProbe_3.zip", "file_size": 196,
             "course_name": "未分类", "description": ""},
        ],
        "total": 2, "page": 1, "page_size": 100, "total_pages": 1,
    },
}


SYSU_DOCS_TREE = {
    "sha": "tree-sysu-docs",
    "truncated": False,
    "tree": [
        {"path": "README.md", "type": "blob", "size": 609},
        {"path": "SYSU-DOCS-Kang/高等数学/中山大学高数上刷题宝典完整版（26.9.21）.pdf",
         "type": "blob", "size": 6834476},
        {"path": "SYSU-DOCS-Kang/线性代数/中山大学线性代数期末真题及详解.pdf",
         "type": "blob", "size": 10402866},
        {"path": "SYSU-DOCS-Kang/说明.txt", "type": "blob", "size": 1253},
        {"path": "SYSU-DOCS-Kang/文件清单.csv", "type": "blob", "size": 10209},
        {"path": "SYSU-DOCS-Original/SYSU-DOCS.xlsx", "type": "blob",
         "size": 11807, "sha": "xlsx-sha-1"},
    ],
}


def make_test_xlsx(rows):
    """构造最小合规 .xlsx 二进制，用于验证纯标准库解析器。"""
    shared = []
    shared_idx = {}

    def intern(text):
        if text not in shared_idx:
            shared_idx[text] = len(shared)
            shared.append(text)
        return shared_idx[text]

    row_xml = []
    for r_idx, (col_a, col_b) in enumerate(rows, start=1):
        ia = intern(col_a)
        ib = intern(col_b)
        row_xml.append(
            f'<row r="{r_idx}">'
            f'<c r="A{r_idx}" t="s"><v>{ia}</v></c>'
            f'<c r="B{r_idx}" t="s"><v>{ib}</v></c>'
            f"</row>"
        )
    ss_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
        + "".join(f"<si><t>{xml_escape(text)}</t></si>" for text in shared)
        + "</sst>"
    )
    sheet_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
        "<sheetData>" + "".join(row_xml) + "</sheetData></worksheet>"
    )
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("xl/sharedStrings.xml", ss_xml.encode("utf-8"))
        zf.writestr("xl/worksheets/sheet1.xml", sheet_xml.encode("utf-8"))
    return buf.getvalue()


SYSU_DOCS_XLSX_BYTES = make_test_xlsx([
    ("线性代数", "通过网盘分享的文件：线性代数\n链接: https://pan.baidu.com/s/1e6eTcvR8s9n80zyLFf95BA?pwd=SYSU 提取码: SYSU"),
    ("中国近现代史纲要", "通过网盘分享的文件：史纲\n链接: https://pan.baidu.com/s/1To27aE5hP9vSuPOvr5U7HQ 提取码: SYSU"),
    ("非法域名测试", "链接: https://evil.example/s/1234567890 提取码: ABCD"),
])


class FakeLibrary:
    def __init__(self, root, documents=None):
        self.root = root
        self.documents = documents or []

    def list_documents(self, query=None):
        return list(self.documents)


def make_fakes(routes=None):
    calls = []
    routes = dict(routes or {})

    async def fake_get(url, *, limit, etag=None, extra=None):
        calls.append((url, etag))
        if "OpenISE/git/trees" in url:
            return routes.get("openise", (200, OPENISE_TREE, {"ETag": 'W/"oi"'}))
        if "SYSU-Exam/git/trees" in url:
            return routes.get("sysu", (200, SYSU_TREE, {"ETag": 'W/"sy"'}))
        if "AI-For-Studying-resourse-index/git/trees" in url:
            return routes.get("sysu-docs", (200, SYSU_DOCS_TREE, {"ETag": 'W/"sd"'}))
        if "AI-For-Studying-resourse-index/git/blobs/xlsx-sha-1" in url:
            return routes.get("sysu-docs-xlsx", (200, {
                "encoding": "base64",
                "content": base64.b64encode(SYSU_DOCS_XLSX_BYTES).decode("ascii"),
            }, {}))
        if "/api/materials" in url:
            page = int(url.split("page=")[1].split("&")[0])
            return routes.get("arxiv", (200, ARXIV_PAGES[page], {}))
        if "/api/packages" in url:
            page = int(url.split("page=")[1].split("&")[0])
            return routes.get("packages", (200, ARXIV_PACKAGES[page], {}))
        raise core.MaterialError("MAT_NETWORK")

    return calls, fake_get


class FakeContent:
    def __init__(self, body):
        self.body = body

    async def iter_chunked(self, _size):
        yield self.body


class FakeResponse:
    def __init__(self, status, headers=None, body=b"{}"):
        self.status = status
        self.headers = headers or {}
        self.content = FakeContent(body)

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        return False


class FakeClient:
    """只实现 _request_json 用到的那一点 aiohttp 接口。"""

    def __init__(self, responses):
        self.responses = list(responses)
        self.urls = []

    def get(self, url, **kwargs):
        self.urls.append(url)
        return self.responses.pop(0)


class MaterialsTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.emit = AsyncMock()
        self.calls, self.fake_get = make_fakes()
        self.service = self.make(self.root)

    def make(self, root, library=None):
        service = Materials(None, library or FakeLibrary(root), root, self.emit)
        service._get_json = self.fake_get
        return service

    async def sync(self, service=None):
        return await (service or self.service).material_sync("ch")

    # ---------------------------------------------------------- 同步

    async def test_sync_counts_and_progress(self):
        result = await self.sync()
        self.assertTrue(result["ok"])
        self.assertFalse(result["partial"])
        self.assertEqual(result["raw"], 13)
        self.assertEqual(result["total"], 11)
        counts = {item["key"]: item["count"] for item in result["sources"]}
        self.assertEqual(counts, {"openise": 3, "sysu": 2, "arxiv": 3, "arxiv-pkg": 1, "sysu-docs": 4})
        phases = [event["phase"] for event in [c.args[1] for c in self.emit.await_args_list]]
        self.assertEqual(phases[0], "start")
        self.assertEqual(phases[-1], "done")
        self.assertTrue(all(event["type"] == "progress"
                            for event in [c.args[1] for c in self.emit.await_args_list]))

    async def test_filtering_rules(self):
        await self.sync()
        with self.service._db() as cx:
            titles = {row[0] for row in cx.execute("SELECT title FROM items")}
        self.assertNotIn("main", titles)
        self.assertNotIn("README", titles)
        self.assertNotIn("说明", titles)
        self.assertNotIn("SYSU-DOCS", titles)
        self.assertNotIn("非法域名测试（百度网盘资料）", titles)
        self.assertNotIn("zounty-unauth-material", titles)
        self.assertNotIn("zuno_../../../zountyWriteProbe_3", titles)
        with self.service._db() as cx:
            row = cx.execute("SELECT ext,count,url FROM items WHERE ext='images'").fetchone()
        self.assertIsNotNone(row)
        self.assertEqual(row["count"], 3)
        self.assertTrue(row["url"].startswith("https://github.com/sysuexam/SYSU-Exam/tree/master/"))

    async def test_sysu_docs_pdf_and_baidu_xlsx_indexing(self):
        await self.sync()
        math_res = self.service.material_search("高数 刷题")
        self.assertTrue(math_res["found"])
        sd_bucket = next(site for site in math_res["sites"] if site["key"] == "sysu-docs")
        self.assertEqual(sd_bucket["total"], 1)
        pdf_hit = sd_bucket["results"][0]
        self.assertEqual(pdf_hit["course"], "高等数学")
        self.assertEqual(pdf_hit["category"], "网上打印店资料")
        self.assertTrue(pdf_hit["url"].startswith(
            "https://github.com/luanqi-xionghua/AI-For-Studying-resourse-index/blob/main/"))
        self.assertEqual(pdf_hit["links"][0]["host"], "github.com")

        hist_res = self.service.material_search("史纲")
        self.assertTrue(hist_res["found"])
        sd_hist = next(site for site in hist_res["sites"] if site["key"] == "sysu-docs")
        self.assertEqual(sd_hist["total"], 1)
        pan_hit = sd_hist["results"][0]
        self.assertEqual(pan_hit["ext"], "pan")
        self.assertEqual(pan_hit["format"], "网盘")
        self.assertIn("提取码 SYSU", pan_hit["category"])
        self.assertEqual(pan_hit["url"], "https://pan.baidu.com/s/1To27aE5hP9vSuPOvr5U7HQ?pwd=SYSU")
        self.assertEqual(pan_hit["links"][0]["host"], "pan.baidu.com")

        with patch("backend.services.materials.webbrowser.open", return_value=True) as opened:
            open_res = self.service.material_open(pan_hit["id"])
        self.assertEqual(open_res, {"opened": True, "host": "pan.baidu.com"})
        opened.assert_called_once_with("https://pan.baidu.com/s/1To27aE5hP9vSuPOvr5U7HQ?pwd=SYSU")

    async def test_search_buckets_by_four_sites_independently(self):
        await self.sync()
        result = self.service.material_search("2014 计算机网络 A卷 答案")
        self.assertEqual([site["key"] for site in result["sites"]],
                         ["openise", "sysu", "arxiv", "sysu-docs"])
        by_key = {site["key"]: site for site in result["sites"]}
        # 同一份跨站文件在各自站点的桶里都应出现，且主链接和 links 只归属该站点
        for key, expected_host in (("openise", "github.com"), ("sysu", "github.com"),
                                   ("arxiv", "arxiv.jaison.ink")):
            self.assertEqual(by_key[key]["total"], 1, key)
            hit = by_key[key]["results"][0]
            self.assertEqual(hit["title"], "期末考试答案-2014计算机网络A")
            self.assertEqual(len(hit["links"]), 1)
            self.assertEqual(hit["links"][0]["source"], key)
            self.assertEqual(hit["links"][0]["host"], expected_host)
        self.assertEqual(by_key["sysu-docs"]["total"], 0)
        self.assertEqual(by_key["sysu-docs"]["results"], [])

        linear = self.service.material_search("线性代数")
        linear_by_key = {site["key"]: site for site in linear["sites"]}
        self.assertEqual(linear_by_key["openise"]["total"], 1)
        self.assertEqual(linear_by_key["sysu-docs"]["total"], 2)
        self.assertEqual({hit["ext"] for hit in linear_by_key["sysu-docs"]["results"]}, {"pdf", "pan"})

    async def test_merge_and_mirror(self):
        await self.sync()
        result = self.service.material_search("2014 计算机网络 A卷 答案")
        self.assertTrue(result["found"])
        top = result["results"][0]
        self.assertEqual(top["title"], "期末考试答案-2014计算机网络A")
        self.assertEqual(len(top["links"]), 3)
        self.assertEqual([link["source"] for link in top["links"]],
                         ["openise", "sysu", "arxiv"])
        self.assertEqual(top["year"], 2014)
        self.assertEqual(top["course"], "计算机网络")

    async def test_course_weight_beats_other_course(self):
        await self.sync()
        result = self.service.material_search("线代 课后答案")
        self.assertTrue(result["found"])
        self.assertEqual(result["results"][0]["title"], "17线代期末试题答案")
        titles = [hit["title"] for hit in result["results"]]
        self.assertNotIn("自辨课后答案", titles)

    async def test_intent_weight_puts_exams_first(self):
        await self.sync()
        result = self.service.material_search("计算机网络 期末试卷")
        self.assertEqual(result["results"][0]["title"], "期末考试答案-2014计算机网络A")
        self.assertIn("exam", result["results"][0]["intents"])

    async def test_coverage_gate(self):
        await self.sync()
        for query in ("量子色动力学", "os exam", "Linux"):
            result = self.service.material_search(query)
            self.assertFalse(result["found"], query)
            self.assertEqual(result["results"], [])
            self.assertIn(result["reason"], ("low-coverage", "no-match"))

    async def test_query_bounds(self):
        await self.sync()
        for query in ("", "   ", "，。"):
            with self.assertRaises(core.MaterialError) as caught:
                self.service.material_search(query)
            self.assertEqual(caught.exception.code, "MAT_QUERY")
        long = self.service.material_search("计" * 300)
        self.assertEqual(len(long["normalized"]), 100)
        many = self.service.material_search("计算机网络", 999)
        self.assertLessEqual(len(many["results"]), 50)
        intents_only = self.service.material_search("期末")
        self.assertIn("intent-only", intents_only["hints"])

    async def test_document_library_hits_and_owned(self):
        docs = [{"id": "doc-1", "name": "期末考试答案-2014计算机网络A.md",
                 "kind": "markdown", "tags": [], "path": str(self.root / "a.md"),
                 "size": 10, "lastOpenedAt": 1, "sourceMissing": False}]
        service = self.make(self.root, FakeLibrary(self.root, docs))
        await self.sync(service)
        result = service.material_search("计算机网络 期末")
        self.assertEqual(result["library"][0]["docId"], "doc-1")
        self.assertEqual(result["results"][0]["owned"]["match"], "name")

    # ---------------------------------------------------------- 外部接口

    async def test_open_allows_whitelisted_host(self):
        await self.sync()
        with patch("backend.services.materials.webbrowser.open", return_value=True) as opened:
            result = self.service.material_open("axm:3683")
        self.assertEqual(result, {"opened": True, "host": "arxiv.jaison.ink"})
        opened.assert_called_once_with("https://arxiv.jaison.ink/material/3683")

    async def test_open_rejects_unknown_ids(self):
        await self.sync()
        with patch("backend.services.materials.webbrowser.open") as opened:
            for ident in ("../x", "axm:999999", "", "oi:0000000000000000"):
                with self.assertRaises(core.MaterialError) as caught:
                    self.service.material_open(ident)
                self.assertEqual(caught.exception.code, "MAT_NOT_FOUND")
        opened.assert_not_called()

    async def test_database_check_blocks_foreign_url(self):
        await self.sync()
        with self.assertRaises(sqlite3.IntegrityError):
            with self.service._db() as cx:
                cx.execute(
                    "INSERT INTO items(id,source,title,url,fetched_at) "
                    "VALUES('oi:deadbeefdeadbeef','openise','x','https://evil.example/x',1)")

    async def test_rate_limit_keeps_old_data(self):
        await self.sync()
        self.calls.clear()

        async def failing(url, *, limit, etag=None, extra=None):
            if "OpenISE" in url:
                raise core.MaterialError("MAT_RATE_LIMIT", "约 37 分钟后再试")
            return await self.fake_get(url, limit=limit, etag=etag, extra=extra)

        with patch.object(self.service, "_get_json", failing), \
                patch("backend.services.materials.now", return_value=NOW + 120_000):
            result = await self.sync()
        self.assertTrue(result["ok"])
        self.assertTrue(result["partial"])
        source = next(item for item in result["sources"] if item["key"] == "openise")
        self.assertFalse(source["ok"])
        self.assertEqual(source["count"], 3)
        self.assertTrue(source["error"].startswith("MAT_RATE_LIMIT"))
        fresh = self.service.material_search("线代")
        self.assertTrue(any(hit["source"] == "openise" for hit in fresh["results"]))

    async def test_all_sources_failing_keeps_index(self):
        await self.sync()
        before = self.service.material_status()

        async def down(url, *, limit, etag=None, extra=None):
            raise core.MaterialError("MAT_NETWORK")

        with patch.object(self.service, "_get_json", down), \
                patch("backend.services.materials.now", return_value=NOW + 120_000):
            with self.assertRaises(core.MaterialError) as caught:
                await self.sync()
        self.assertEqual(caught.exception.code, "MAT_NETWORK")
        self.assertEqual(self.service.material_status()["total"], before["total"])

    async def test_not_modified_updates_timestamp(self):
        await self.sync()
        second_calls = []

        async def cached(url, *, limit, etag=None, extra=None):
            second_calls.append((url, etag))
            if "git/trees" in url:
                expected = ('W/"oi"' if "OpenISE" in url
                            else ('W/"sy"' if "SYSU-Exam" in url else 'W/"sd"'))
                self.assertEqual(etag, expected)
                return 304, None, {}
            return await self.fake_get(url, limit=limit, etag=etag, extra=extra)

        with patch.object(self.service, "_get_json", cached), \
                patch("backend.services.materials.now", return_value=NOW + 120_000):
            result = await self.sync()
        self.assertTrue(result["ok"])
        openise = next(item for item in result["sources"] if item["key"] == "openise")
        self.assertTrue(openise["notModified"])
        self.assertEqual(openise["count"], 3)
        self.assertEqual(self.service.material_status()["syncedAt"], NOW + 120_000)

    async def test_busy_and_too_soon(self):
        gate = asyncio.Event()

        async def slow(url, *, limit, etag=None, extra=None):
            if "/api/materials" in url:
                await gate.wait()
            return await self.fake_get(url, limit=limit, etag=etag, extra=extra)

        with patch.object(self.service, "_get_json", slow):
            task = asyncio.create_task(self.service.material_sync("ch"))
            await asyncio.sleep(0.05)
            with self.assertRaises(core.MaterialError) as caught:
                await self.service.material_sync("ch")
            self.assertEqual(caught.exception.code, "MAT_BUSY")
            gate.set()
            await task
        with self.assertRaises(core.MaterialError) as caught:
            await self.service.material_sync("ch")
        self.assertEqual(caught.exception.code, "MAT_TOO_SOON")

    async def test_cancel_keeps_database(self):
        gate = asyncio.Event()

        async def slow(url, *, limit, etag=None, extra=None):
            if "/api/materials" in url:
                await gate.wait()
            return await self.fake_get(url, limit=limit, etag=etag, extra=extra)

        with patch.object(self.service, "_get_json", slow):
            task = asyncio.create_task(self.service.material_sync("ch"))
            await asyncio.sleep(0.05)
            self.assertEqual(await self.service.material_cancel(), {"cancelled": True})
            with self.assertRaises(core.MaterialError) as caught:
                await task
        self.assertEqual(caught.exception.code, "MAT_CANCELLED")
        self.assertIsNone(self.service.task)
        status = self.service.material_status()
        self.assertEqual(status["state"], "empty")
        self.assertEqual(status["total"], 0)

    async def test_cancel_while_committing(self):
        self.service._committing = True
        self.assertEqual(await self.service.material_cancel(),
                         {"cancelled": False, "reason": "committing"})
        self.service._committing = False
        self.assertEqual(await self.service.material_cancel(),
                         {"cancelled": False, "reason": "idle"})

    async def test_redirect_outside_whitelist_is_rejected(self):
        self.service.__dict__.pop("_get_json", None)  # 用真实实现，只替换 client
        client = FakeClient([FakeResponse(302, {"Location": "https://evil.example/x"})])
        with patch.object(self.service, "client", client), \
                patch("backend.services.materials.asyncio.sleep", new=AsyncMock()):
            with self.assertRaises(core.MaterialError) as caught:
                await self.service._request_json("https://api.github.com/x", {}, 1024)
        self.assertEqual(caught.exception.code, "MAT_UPSTREAM")
        self.assertEqual(len(client.urls), 1)

    async def test_server_errors_retry_with_backoff(self):
        self.service.__dict__.pop("_get_json", None)
        client = FakeClient([FakeResponse(503), FakeResponse(503), FakeResponse(200, {}, b'{"ok":1}')])
        sleep = AsyncMock()
        with patch.object(self.service, "client", client), \
                patch("backend.services.materials.asyncio.sleep", new=sleep):
            status, data, _headers = await self.service._get_json(
                "https://api.github.com/x", limit=1024)
        self.assertEqual((status, data), (200, {"ok": 1}))
        self.assertEqual([call.args[0] for call in sleep.await_args_list], [1.0, 3.0])

    # ---------------------------------------------------------- 存储

    async def test_clear_resets_to_empty(self):
        await self.sync()
        self.assertEqual(self.service.material_clear(), {"cleared": True})
        status = self.service.material_status()
        self.assertEqual(status["state"], "empty")
        self.assertEqual(self.service.material_search("计算机网络")["reason"], "empty-index")

    async def test_corrupt_database_recovers_once(self):
        self.service.close()
        for suffix in ("", "-wal", "-shm"):
            path = Path(str(self.service.path) + suffix)
            if path.exists():
                path.unlink()
        self.service.path.write_bytes(b"not a database")
        service = self.make(self.root)
        status = service.material_status()
        self.assertEqual(status["state"], "empty")
        self.assertTrue(status["recovered"])
        self.assertFalse(service.material_status()["recovered"])
        self.assertTrue(Path(str(service.path) + ".corrupt").exists())

    async def test_unknown_schema_version_rebuilds(self):
        other = self.root / "other"
        other.mkdir()
        stub = Materials(None, FakeLibrary(other), other, self.emit)
        stub.close()
        with stub._db() as cx:
            cx.execute("PRAGMA user_version=99")
            cx.commit()
        service = Materials(None, FakeLibrary(other), other, self.emit)
        self.assertEqual(service.material_status()["state"], "empty")

    async def test_v1_to_v2_migration_preserves_rows_without_recovery(self):
        other = self.root / "v1db"
        other.mkdir()
        db_path = other / "materials.sqlite3"
        cx = sqlite3.connect(str(db_path))
        cx.executescript("""
            CREATE TABLE sync_meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
            CREATE TABLE items(
              id TEXT PRIMARY KEY CHECK (length(id) BETWEEN 4 AND 24),
              source TEXT NOT NULL CHECK (source IN ('openise','sysu','arxiv','arxiv-pkg')),
              title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
              course TEXT NOT NULL DEFAULT '',
              category TEXT NOT NULL DEFAULT '',
              path TEXT NOT NULL DEFAULT '',
              file_name TEXT NOT NULL DEFAULT '',
              ext TEXT NOT NULL DEFAULT '',
              size INTEGER NOT NULL DEFAULT 0,
              count INTEGER NOT NULL DEFAULT 1,
              year INTEGER,
              url TEXT NOT NULL CHECK (url LIKE 'https://github.com/%' OR url LIKE 'https://arxiv.jaison.ink/%'),
              remote_updated TEXT NOT NULL DEFAULT '',
              fetched_at INTEGER NOT NULL
            ) WITHOUT ROWID;
            INSERT INTO items(id,source,title,course,file_name,ext,size,url,fetched_at)
              VALUES('oi:1234567890abcdef','openise','旧版高数真题','高等数学','旧版高数真题.pdf','pdf',4096,
                     'https://github.com/changyicheng1234/OpenISE/blob/main/a.pdf',1000);
            INSERT INTO sync_meta(key,value) VALUES('index_total','1'),('last_success_at','1000');
            PRAGMA user_version=1;
        """)
        cx.commit()
        cx.close()

        service = self.make(other)
        status = service.material_status()
        self.assertEqual(status["state"], "ready")
        self.assertEqual(status["total"], 1)
        self.assertFalse(status["recovered"])
        self.assertFalse(Path(str(db_path) + ".corrupt").exists())
        with service._db() as cx:
            self.assertEqual(cx.execute("PRAGMA user_version").fetchone()[0], 2)
            # 升级后允许写入 sysu-docs 和 pan.baidu.com 记录
            cx.execute(
                "INSERT INTO items(id,source,title,url,fetched_at) "
                "VALUES('sdp:1234567890abcde','sysu-docs','线代网盘','https://pan.baidu.com/s/1e6eTcvR8s9n80zyLFf95BA?pwd=SYSU',2)"
            )
            cx.commit()

    async def test_raw_bytes_redirect_outside_whitelist_is_rejected(self):
        client = FakeClient([FakeResponse(302, {"Location": "https://evil.example/x.xlsx"})])
        with patch.object(self.service, "client", client), \
                patch("backend.services.materials.asyncio.sleep", new=AsyncMock()):
            with self.assertRaises(core.MaterialError) as caught:
                await self.service._request_bytes(
                    "https://raw.githubusercontent.com/luanqi-xionghua/AI-For-Studying-resourse-index/main/a.xlsx",
                    {}, 1024)
        self.assertEqual(caught.exception.code, "MAT_UPSTREAM")


if __name__ == "__main__":
    unittest.main()

class MaterialsServiceTests(unittest.IsolatedAsyncioTestCase):
    """HTTP 层：命令分派、鉴权与错误格式。"""

    async def asyncSetUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.service = DesktopService(self.root, self.root, AsyncMock(return_value=False))
        await self.service.start()
        self.addAsyncCleanup(self.service.close)
        self.client = ClientSession()
        self.addAsyncCleanup(self.client.close)
        self.headers = {"Origin": self.service.origin, "X-Kaizhi-Token": self.service.token}

    async def call(self, name, args=None, headers=None):
        async with self.client.post(self.service.origin + "/api/" + name,
                                    headers=headers or self.headers, json=args or {}) as r:
            if r.content_type != "application/json":
                return r.status, await r.text()
            return r.status, await r.json()

    async def test_startup_does_not_network(self):
        with patch.object(self.service.materials, "_request_json", new=AsyncMock()) as request:
            status, body = await self.call("material_status")
        self.assertEqual(status, 200)
        self.assertEqual(body["state"], "empty")
        self.assertEqual(len(body["sources"]), 5)
        request.assert_not_awaited()

    async def test_unknown_id_returns_fixed_error(self):
        status, body = await self.call("material_open", {"id": "nope"})
        self.assertEqual(status, 400)
        self.assertTrue(body["error"].startswith("MAT_NOT_FOUND："))

    async def test_command_needs_token(self):
        status, _body = await self.call(
            "material_search", {"query": "计算机网络"},
            headers={"Origin": self.service.origin})
        self.assertEqual(status, 403)

    async def test_search_without_index_only_uses_library(self):
        status, body = await self.call("material_search", {"query": "计算机网络"})
        self.assertEqual(status, 200)
        self.assertEqual(body["reason"], "empty-index")
        self.assertEqual(body["results"], [])
