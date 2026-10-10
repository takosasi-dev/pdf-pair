# PdfPair の印(FR-1〜FR-3)の pytest。前半は依存が無くても回る(markdown-it-py・playwright・pymupdf は代役)。
# 後半の AC-11〜AC-13 は実際に PDF を作るので、依存と KaTeX がそろった PC でだけ回る(無ければ skip)。
# 使い方: python -m pytest generator -p no:cacheprovider(KaTeX のあるフォルダは JA_PDF_BUILD_DIR で渡す)
import hashlib, importlib.util, json, os, pathlib, re, shutil, sys, types

import pytest

HERE = pathlib.Path(__file__).resolve().parent
PREFIX = "pdfpair:"

# build_pdf.py は先頭で依存を import する。無い物は空の代役を置いて、印の関数だけを読めるようにする
STUBS = {
    "yaml": {}, "markdown_it": {"MarkdownIt": None},
    "mdit_py_plugins": {}, "mdit_py_plugins.front_matter": {"front_matter_plugin": None},
    "mdit_py_plugins.dollarmath": {"dollarmath_plugin": None},
    "pygments": {"highlight": None}, "pygments.lexers": {"get_lexer_by_name": None, "TextLexer": None},
    "pygments.formatters": {"HtmlFormatter": None},
}
MISSING = {n for n in ("yaml", "markdown_it", "mdit_py_plugins", "pygments", "playwright", "pymupdf")
           if importlib.util.find_spec(n) is None}
for _name, _attrs in STUBS.items():
    if _name.split(".")[0] in MISSING:
        _m = types.ModuleType(_name)
        _m.__dict__.update(_attrs)
        sys.modules[_name] = _m


def load(name):
    spec = importlib.util.spec_from_file_location(name, HERE / f"{name}.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


bp = load("build_pdf")
sha = lambda p: hashlib.sha256(pathlib.Path(p).read_bytes()).hexdigest()


def make_tree(tmp_path):
    """A/メモ.md・A/fig/a.svg と、PDF の置き場 A/PDF/メモ.pdf(FPS と同じ形)。"""
    a = tmp_path.resolve() / "A"
    (a / "fig").mkdir(parents=True)
    (a / "PDF").mkdir()
    md, svg = a / "メモ.md", a / "fig" / "a.svg"
    md.write_bytes("---\r\ntitle: 題\r\n---\r\n本文\r\n".encode("utf-8"))
    svg.write_bytes(b"<svg xmlns='http://www.w3.org/2000/svg'/>")
    return md, svg, a / "PDF" / "メモ.pdf"


# ---- FR-1: バイト列から作る本文が read_text と同じ ----

@pytest.mark.parametrize("raw", [b"", b"a\nb\n", b"a\r\nb\r\n", b"a\rb\r", b"a\r\nb\nc\rd",
                                 "\ufeff日本語\r\n表\t1\r\n".encode("utf-8")])
def test_utf8_text_is_the_same_as_read_text(tmp_path, raw):
    p = tmp_path / "x.md"
    p.write_bytes(raw)
    assert bp.utf8_text(raw) == p.read_text(encoding="utf-8")


def test_utf8_text_rejects_broken_utf8_like_read_text():
    with pytest.raises(UnicodeDecodeError):
        bp.utf8_text(b"\xff\xfe")


# ---- FR-1・FR-2: 読んだバイト列のハッシュを、同じファイルは1回だけ記録する ----

def test_read_input_records_each_file_once(tmp_path):
    md, svg, _ = make_tree(tmp_path)
    inputs = []
    assert bp.read_input(md, inputs) == md.read_bytes()
    bp.read_input(svg, inputs)
    bp.read_input(svg.parent / ".." / "fig" / "a.svg", inputs)  # 書き方が違っても同じファイル
    bp.read_input(md, inputs)
    assert inputs == [(md, sha(md)), (svg, sha(svg))]


# ---- §9.2: 印の形式 ----

def test_stamp_keywords_follows_the_format(tmp_path):
    md, svg, pdf = make_tree(tmp_path)
    kw = bp.stamp_keywords(pdf, [(md, sha(md)), (svg, sha(svg))], "2026-10-10T12:00:00+09:00")
    assert kw.startswith(PREFIX) and kw.isascii()
    assert "\\u30e1\\u30e2.md" in kw  # 日本語は \u の形で入る
    st = json.loads(kw[len(PREFIX):])
    assert st == {"v": 1, "tool": "ja-pdf-build", "built": "2026-10-10T12:00:00+09:00",
                  "inputs": [{"path": "../メモ.md", "sha256": sha(md)}, {"path": "../fig/a.svg", "sha256": sha(svg)}]}
    assert kw == PREFIX + json.dumps(st, ensure_ascii=True, separators=(",", ":"))
    assert all(re.fullmatch(r"[0-9a-f]{64}", i["sha256"]) for i in st["inputs"])
    # inputs[0].path を PDF のフォルダから解くと md になる(AC-11)
    assert pathlib.Path(os.path.normpath(pdf.parent / st["inputs"][0]["path"])) == md


def test_stamp_keywords_same_folder(tmp_path):
    md, _, _ = make_tree(tmp_path)
    st = json.loads(bp.stamp_keywords(md.with_suffix(".pdf"), [(md, "0" * 64)], "x")[len(PREFIX):])
    assert st["inputs"] == [{"path": "メモ.md", "sha256": "0" * 64}]


@pytest.mark.skipif(os.name != "nt", reason="ドライブの違いは Windows だけ")
def test_stamp_keywords_fails_across_drives():
    with pytest.raises(ValueError):
        bp.stamp_keywords(pathlib.Path("C:/a/x.pdf"), [(pathlib.Path("D:/b/x.md"), "0" * 64)], "x")


# ---- FR-3: Keywords だけを書き換える(pymupdf は代役) ----

class FakeDoc:
    def __init__(self, store):
        self.store, self.metadata = store, dict(store["metadata"])

    def get_toc(self):
        return []

    def set_metadata(self, m):
        self.store["set"] = dict(m)

    def saveIncr(self):
        self.store["saved"] = self.store.get("saved", 0) + 1

    def close(self):
        self.store["closed"] = self.store.get("closed", 0) + 1


@pytest.fixture
def store(monkeypatch):
    s = {"metadata": {"format": "PDF 1.4", "title": "題", "author": "", "subject": "", "keywords": "old",
                      "creator": "Chromium", "producer": "Skia/PDF m141", "creationDate": "D:20261010120000+09'00'",
                      "modDate": "D:20261010120000+09'00'", "trapped": "", "encryption": None}}
    mod = types.ModuleType("pymupdf")
    mod.open = lambda p: FakeDoc(s)
    monkeypatch.setitem(sys.modules, "pymupdf", mod)
    return s


def test_write_stamp_changes_only_keywords(tmp_path, store):
    md, svg, pdf = make_tree(tmp_path)
    bp.write_stamp(pdf, [(md, sha(md)), (svg, sha(svg))])
    got = dict(store["set"])
    st = json.loads(got.pop("keywords")[len(PREFIX):])
    assert got == {"title": "題", "creator": "Chromium", "producer": "Skia/PDF m141",
                   "creationDate": "D:20261010120000+09'00'", "modDate": "D:20261010120000+09'00'"}
    assert re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d\d:\d\d", st["built"])
    assert [i["path"] for i in st["inputs"]] == ["../メモ.md", "../fig/a.svg"]
    assert store["saved"] == 1 and store["closed"] == 1


def test_write_stamp_closes_the_pdf_when_saving_fails(tmp_path, store, monkeypatch):
    md, _, pdf = make_tree(tmp_path)

    def boom(self):
        raise RuntimeError("cannot save")
    monkeypatch.setattr(FakeDoc, "saveIncr", boom)
    with pytest.raises(RuntimeError):
        bp.write_stamp(pdf, [(md, sha(md))])
    assert store["closed"] == 1


# ---- build() の流れ(Chromium と markdown-it は代役): 印を書く・失敗しても PDF を残す(AC-13 の仕組み) ----

class FakePage:
    def goto(self, *a, **k):
        pass

    def pdf(self, path, **k):
        pathlib.Path(path).write_bytes(b"%PDF-1.4 fake")


class FakeBrowser:
    def new_page(self):
        return FakePage()

    def close(self):
        pass


class FakePlaywright:
    def __enter__(self):
        return types.SimpleNamespace(chromium=types.SimpleNamespace(launch=lambda **k: FakeBrowser()))

    def __exit__(self, *a):
        return False


@pytest.fixture
def fake_build(monkeypatch, tmp_path, store):
    api = types.ModuleType("playwright.sync_api")
    api.sync_playwright = FakePlaywright
    monkeypatch.setitem(sys.modules, "playwright", types.ModuleType("playwright"))
    monkeypatch.setitem(sys.modules, "playwright.sync_api", api)
    css = tmp_path / "tool" / "node_modules" / "katex" / "dist" / "katex.min.css"
    css.parent.mkdir(parents=True)
    css.write_text("")
    monkeypatch.setattr(bp, "TOOL", tmp_path / "tool")
    monkeypatch.setattr(bp, "CHROME", None)
    seen = {}

    def fake_md_to_html(text, base, accent, inputs):
        seen["text"] = text
        bp.read_input(base / "fig" / "a.svg", inputs)  # 図を1つ読んだことにする
        return {}, "<p>x</p>", []
    monkeypatch.setattr(bp, "md_to_html", fake_md_to_html)
    return seen


def test_build_stamps_the_md_and_the_figures(fake_build, store, tmp_path, capsys):
    md, svg, pdf = make_tree(tmp_path)
    before = sha(md)
    assert bp.build(md, pdf, "#1f4e79") == pdf
    st = json.loads(store["set"]["keywords"][len(PREFIX):])
    assert st["inputs"] == [{"path": "../メモ.md", "sha256": before}, {"path": "../fig/a.svg", "sha256": sha(svg)}]
    assert fake_build["text"] == md.read_text(encoding="utf-8")  # CRLF の md でも本文は read_text と同じ
    assert sha(md) == before  # md は書き換えない(INV-9)
    assert capsys.readouterr().err == ""


def test_build_keeps_the_pdf_when_the_stamp_fails(fake_build, store, tmp_path, monkeypatch, capsys):
    md, _, pdf = make_tree(tmp_path)

    def boom(*a):
        raise RuntimeError("boom")
    monkeypatch.setattr(bp, "write_stamp", boom)
    assert bp.build(md, pdf, "#1f4e79") == pdf  # 例外を外に出さない = 終了コードは変わらない
    assert "warn: stamp failed: boom" in capsys.readouterr().err
    assert pdf.exists() and "set" not in store


# ---- ここから下は実際に PDF を作る(AC-11〜AC-13)。依存と KaTeX がそろった PC でだけ回る ----

TOOL_DIR = pathlib.Path(os.environ.get("JA_PDF_BUILD_DIR") or HERE)
e2e = pytest.mark.skipif(
    bool(MISSING) or not (TOOL_DIR / "node_modules" / "katex" / "dist" / "katex.min.css").exists(),
    reason=f"実際の PDF 生成には依存({', '.join(sorted(MISSING)) or 'なし'} が無い)と KaTeX が要る。"
           "KaTeX を入れた ja-pdf-build のフォルダを JA_PDF_BUILD_DIR で渡す")


def real_build(mod, monkeypatch, md, pdf):
    monkeypatch.setattr(mod, "TOOL", TOOL_DIR)
    pdf.parent.mkdir(parents=True, exist_ok=True)
    return mod.build(md, pdf, "#1f4e79")


def sample(tmp_path, crlf):
    src = tmp_path.resolve() / "src"
    shutil.copytree(HERE / "fixtures", src)
    md = src / "sample.md"
    if crlf:
        md.write_bytes(md.read_bytes().replace(b"\r\n", b"\n").replace(b"\n", b"\r\n"))
    return md


@e2e
@pytest.mark.parametrize("crlf", [False, True])
def test_ac11_ac12_same_pdf_with_a_stamp(tmp_path, monkeypatch, crlf):
    import pymupdf
    orig = load("build_pdf_orig")
    md = sample(tmp_path, crlf)
    before = sha(md)
    a = real_build(orig, monkeypatch, md, tmp_path.resolve() / "a" / "sample.pdf")
    b = real_build(bp, monkeypatch, md, tmp_path.resolve() / "b" / "sample.pdf")
    assert sha(md) == before
    da, db = pymupdf.open(a), pymupdf.open(b)
    # AC-12: 印のほかは同じ
    assert len(da) == len(db)
    assert [p.get_text() for p in da] == [p.get_text() for p in db]
    assert da.get_toc() == db.get_toc()
    for k in ("title", "author", "subject", "creator", "producer"):
        assert da.metadata[k] == db.metadata[k], k
    assert a.with_suffix(".html").read_bytes() == b.with_suffix(".html").read_bytes()
    # AC-11: 印
    assert not (da.metadata["keywords"] or "").startswith(PREFIX)
    kw = db.metadata["keywords"]
    assert kw.startswith(PREFIX)
    st = json.loads(kw[len(PREFIX):])
    assert st["v"] == 1 and st["tool"] == "ja-pdf-build" and len(st["inputs"]) == 2
    assert st["inputs"][0]["sha256"] == before
    assert pathlib.Path(os.path.normpath(b.parent / st["inputs"][0]["path"])) == md
    assert st["inputs"][1]["sha256"] == sha(md.parent / "fig" / "box.svg")


@e2e
def test_ac13_pdf_stays_without_a_stamp_when_stamping_fails(tmp_path, monkeypatch, capsys):
    import pymupdf
    md = sample(tmp_path, False)
    before = sha(md)

    def boom(*a):
        raise RuntimeError("boom")
    monkeypatch.setattr(bp, "write_stamp", boom)
    pdf = real_build(bp, monkeypatch, md, tmp_path.resolve() / "out" / "sample.pdf")
    assert "warn: stamp failed" in capsys.readouterr().err
    assert pdf.exists() and PREFIX not in (pymupdf.open(pdf).metadata["keywords"] or "")
    assert sha(md) == before
