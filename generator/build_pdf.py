#!/usr/bin/env python3
"""Markdown(Obsidian) -> 日本語 PDF。PDF の Keywords に、読んだ md と図の SHA-256 の印(PdfPair)を書く。
mermaid は mmdc で SVG、数式は KaTeX、画像(SVG)はインライン化、目次はページ番号付き(2パス)。
使い方: python3 build_pdf.py input.md output.pdf [--accent '#1f4e79']
"""
import sys, os, re, json, html, subprocess, tempfile, pathlib, hashlib, datetime, glob
import io
import yaml
from markdown_it import MarkdownIt
from mdit_py_plugins.front_matter import front_matter_plugin
from mdit_py_plugins.dollarmath import dollarmath_plugin
from pygments import highlight
from pygments.lexers import get_lexer_by_name, TextLexer
from pygments.formatters import HtmlFormatter

TOOL = pathlib.Path(__file__).resolve().parent
_c = sorted(glob.glob("/opt/pw-browsers/chromium-*/chrome-linux/chrome"))
CHROME = os.environ.get("CHROME") or (_c[-1] if _c else None)  # None なら Playwright の既定の Chromium


def render_mermaid(src: str, accent: str) -> str:
    cfg = {
        "theme": "base",
        "themeVariables": {
            "fontFamily": "Noto Sans CJK JP", "fontSize": "14px",
            "primaryColor": "#eef3f8", "primaryBorderColor": accent,
            "primaryTextColor": "#1d2733", "lineColor": "#5b6b7b",
            "secondaryColor": "#f6f1e7", "tertiaryColor": "#ffffff",
            "actorBkg": "#eef3f8", "actorBorder": accent, "noteBkgColor": "#fff8e1",
        },
        "flowchart": {"htmlLabels": True, "curve": "basis"},
    }
    with tempfile.TemporaryDirectory() as d:
        d = pathlib.Path(d)
        (d / "in.mmd").write_text(src, encoding="utf-8")
        (d / "cfg.json").write_text(json.dumps(cfg), encoding="utf-8")
        pup = {"args": ["--no-sandbox"]}
        if CHROME:
            pup["executablePath"] = CHROME
        (d / "pup.json").write_text(json.dumps(pup), encoding="utf-8")
        r = subprocess.run(["mmdc", "-p", str(d / "pup.json"), "-c", str(d / "cfg.json"),
                            "-i", str(d / "in.mmd"), "-o", str(d / "out.svg"), "-b", "transparent"],
                           capture_output=True, text=True)
        if r.returncode != 0:
            raise RuntimeError("mermaid failed: " + r.stderr[-800:])
        svg = (d / "out.svg").read_text(encoding="utf-8")
    svg = re.sub(r"<\?xml[^>]*>", "", svg)
    return f'<figure class="diagram">{svg}</figure>'


def render_math(items):
    """items: list of (tex, display) -> list of html"""
    js = """
const katex=require('katex');let s='';process.stdin.on('data',c=>s+=c).on('end',()=>{
const a=JSON.parse(s);console.log(JSON.stringify(a.map(([t,d])=>katex.renderToString(t,{displayMode:d,throwOnError:true,output:'html'}))));});"""
    r = subprocess.run(["node", "-e", js], input=json.dumps(items), capture_output=True, text=True, cwd=TOOL)
    if r.returncode != 0:
        raise RuntimeError("katex failed: " + r.stderr[-800:])
    return json.loads(r.stdout)


def read_input(p: pathlib.Path, inputs: list) -> bytes:
    """p をバイト列で1回読み、(パス, SHA-256) を inputs に足して(同じファイルは1回だけ)バイト列を返す。"""
    raw = p.read_bytes()
    key = pathlib.Path(os.path.normpath(p))
    if all(q != key for q, _ in inputs):
        inputs.append((key, hashlib.sha256(raw).hexdigest()))
    return raw


def utf8_text(raw: bytes) -> str:
    """read_text(encoding="utf-8") と同じ文字列にする(CRLF・CR は LF になる)。"""
    return io.TextIOWrapper(io.BytesIO(raw), encoding="utf-8").read()


def stamp_keywords(pdf_path: pathlib.Path, inputs: list, built: str) -> str:
    """PdfPair の印: "pdfpair:" + ASCII だけの JSON。path は PDF のフォルダからの相対で、区切りは /。"""
    rel = lambda p: os.path.relpath(p, pdf_path.parent).replace(os.sep, "/")
    stamp = {"v": 1, "tool": "ja-pdf-build", "inputs": [{"path": rel(p), "sha256": h} for p, h in inputs],
             "built": built}
    return "pdfpair:" + json.dumps(stamp, ensure_ascii=True, separators=(",", ":"))


def write_stamp(pdf_path: pathlib.Path, inputs: list):
    """inputs: [(絶対パス, sha256)]。先頭が md。PDF の Info の Keywords だけを書き換え、saveIncr() で保存する。"""
    keywords = stamp_keywords(pdf_path, inputs, datetime.datetime.now().astimezone().isoformat(timespec="seconds"))
    import pymupdf as fitz
    doc = fitz.open(pdf_path)
    try:
        keep = ("title", "author", "subject", "creator", "producer", "creationDate", "modDate", "trapped")
        meta = {k: v for k, v in doc.metadata.items() if k in keep and v}
        meta["keywords"] = keywords
        doc.set_metadata(meta)
        doc.saveIncr()
    finally:
        doc.close()


def md_to_html(md_text: str, base: pathlib.Path, accent: str, inputs: list):
    mdi = MarkdownIt("commonmark", {"html": True}).enable("table").enable("strikethrough")
    mdi.use(front_matter_plugin).use(dollarmath_plugin, double_inline=True)
    # CommonMark は「）**を」のような和文の強調を認識しないので、コード外の **…** を先に strong にする
    out_lines, in_fence = [], False
    for line in md_text.split("\n"):
        if line.lstrip().startswith("```"):
            in_fence = not in_fence
        if not in_fence and "`" not in line:
            line = re.sub(r"\*\*([^*\n]+?)\*\*", r"<strong>\1</strong>", line)
        elif not in_fence:
            parts = re.split(r"(`[^`]*`)", line)
            line = "".join(x if x.startswith("`") else re.sub(r"\*\*([^*\n]+?)\*\*", r"<strong>\1</strong>", x) for x in parts)
        out_lines.append(line)
    md_text = "\n".join(out_lines)
    tokens = mdi.parse(md_text)
    meta = {}
    for t in tokens:
        if t.type == "front_matter":
            meta = yaml.safe_load(t.content) or {}
    # 数式をまとめて KaTeX に通す
    math_tokens = []
    for t in tokens:
        if t.type == "math_block":
            math_tokens.append((t, True))
        if t.type == "inline":
            for c in t.children or []:
                if c.type == "math_inline":
                    math_tokens.append((c, False))
    if math_tokens:
        out = render_math([[t.content.strip(), d] for t, d in math_tokens])
        for (t, d), h in zip(math_tokens, out):
            t.meta["katex"] = h

    rules = mdi.renderer.rules
    rules["math_block"] = lambda tk, i, o, e: f'<div class="math-display">{tk[i].meta["katex"]}</div>\n'
    rules["math_inline"] = lambda tk, i, o, e: tk[i].meta["katex"]
    rules["front_matter"] = lambda *a: ""

    fmt = HtmlFormatter(nowrap=True)

    def fence(tk, i, o, e):
        t = tk[i]
        lang = (t.info or "").strip().split()[0] if t.info else ""
        if lang == "mermaid":
            return render_mermaid(t.content, accent)
        try:
            lexer = get_lexer_by_name(lang) if lang else TextLexer()
        except Exception:
            lexer = TextLexer()
        code = highlight(t.content, lexer, fmt)
        return f'<pre class="code"><code>{code}</code></pre>\n'
    rules["fence"] = fence

    def image(tk, i, o, e):
        t = tk[i]
        src = t.attrGet("src")
        alt = t.content
        p = (base / src)
        if p.suffix.lower() == ".svg" and p.exists():
            svg = re.sub(r"<\?xml[^>]*>|<!DOCTYPE[^>]*>", "", utf8_text(read_input(p, inputs)))
            return f'<figure class="chart">{svg}<figcaption>{html.escape(alt)}</figcaption></figure>'
        if p.is_file():  # Chromium が読むローカルの画像も印に入れる。読めなくても PDF は今までどおり作る
            try:
                read_input(p, inputs)
            except OSError:
                pass
        return f'<img src="{p.as_uri()}" alt="{html.escape(alt)}">'
    rules["image"] = image

    # 見出しに id を振る（h2 は章番号として目次に使う）
    heads = []
    def heading_open(tk, i, o, e):
        t = tk[i]
        text = tk[i + 1].content
        hid = "h-" + hashlib.md5(f"{i}{text}".encode()).hexdigest()[:8]
        if t.tag in ("h2", "h3"):
            heads.append((t.tag, text, hid))
        return f'<{t.tag} id="{hid}">'
    rules["heading_open"] = heading_open

    body = mdi.renderer.render(tokens, mdi.options, {})
    # ID 列・短いセルは折り返さない
    body = re.sub(r"<td>((?:FR|AC|D|Q|V|INV|NFR|R|T|S)-[A-Za-z0-9-]+)</td>", r'<td class="id">\1</td>', body)
    body = re.sub(r"<td>([^<>]{1,4})</td>", r'<td class="short">\1</td>', body)
    # Obsidian の [[リンク]] を文字に
    body = re.sub(r"\[\[([^\]|]+)(?:\|([^\]]+))?\]\]", lambda m: f'<span class="wikilink">{html.escape(m.group(2) or m.group(1))}</span>', body)
    return meta, body, heads


CSS = r"""
@page { size: A4; margin: 18mm 17mm 20mm 17mm; }
@page :first { margin: 0; }
:root { --accent: ACCENT; --ink: #1d2733; --muted: #5d6b79; --line: #d5dde6; --soft: #f3f6f9; }
html { font-family: "Noto Sans CJK JP", sans-serif; color: var(--ink); font-size: 9.4pt; line-height: 1.78;
  text-spacing-trim: trim-start; text-autospace: normal; line-break: strict; }
body { margin: 0; }
.cover { height: 297mm; box-sizing: border-box; padding: 34mm 22mm 20mm; position: relative; page-break-after: always;
  background: linear-gradient(180deg, #ffffff 0 62%, var(--soft) 62% 100%); }
.cover .band { position: absolute; left: 0; top: 0; bottom: 0; width: 9mm; background: var(--accent); }
.cover .kicker { font-size: 10pt; letter-spacing: .18em; color: var(--accent); font-weight: 700; }
.cover h1 { font-size: 25pt; line-height: 1.35; margin: 8mm 0 4mm; font-weight: 700; border: 0; }
.cover .sub { font-size: 12.5pt; color: var(--muted); margin-bottom: 16mm; }
.cover table.meta { border-collapse: collapse; font-size: 9.5pt; width: 125mm; }
.cover table.meta th { text-align: left; color: var(--muted); font-weight: 500; width: 30mm; padding: 2.2mm 0; border-bottom: 1px solid var(--line); }
.cover table.meta td { padding: 2.2mm 0; border-bottom: 1px solid var(--line); }
.cover .status { display: inline-block; margin-top: 12mm; padding: 2mm 5mm; border: 1.5px solid var(--accent); color: var(--accent); font-weight: 700; border-radius: 1.5mm; }
.cover .foot { position: absolute; left: 22mm; right: 22mm; bottom: 18mm; font-size: 8.5pt; color: var(--muted); }
.toc { page-break-after: always; }
.toc h2 { border: 0; margin-top: 0; }
.toc ol { list-style: none; padding: 0; margin: 0; }
.toc li { display: flex; align-items: baseline; padding: 1.6mm 0; border-bottom: 1px dotted var(--line); }
.toc li.l3 { padding-left: 7mm; font-size: 8.8pt; color: var(--muted); border-bottom: 0; padding-top: .6mm; padding-bottom: .6mm; }
.toc li .t { flex: 1; }
.toc li .p { font-variant-numeric: tabular-nums; min-width: 8mm; text-align: right; }
h1 { display: none; }
h2 { font-size: 14pt; color: var(--accent); margin: 9mm 0 3mm; padding-bottom: 1.5mm; border-bottom: 2px solid var(--accent);
  break-after: avoid; }
h2.break { break-before: page; margin-top: 0; }
h3 { font-size: 11pt; margin: 6mm 0 2mm; padding-left: 2.5mm; border-left: 3px solid var(--accent); break-after: avoid; }
p { margin: 0 0 2.6mm; orphans: 2; widows: 2; }
strong { color: #0f2940; }
ul, ol { margin: 0 0 3mm; padding-left: 6mm; }
li { margin: .8mm 0; }
table { border-collapse: collapse; width: 100%; margin: 2mm 0 4.5mm; font-size: 8.5pt; line-height: 1.55; break-inside: auto; }
thead { display: table-header-group; }
tr { break-inside: avoid; }
th { background: var(--accent); color: #fff; font-weight: 600; text-align: left; padding: 1.6mm 2mm; }
td.id, td.short { white-space: nowrap; }
.cover table.meta th { background: none; }
td { padding: 1.5mm 2mm; border-bottom: 1px solid var(--line); vertical-align: top; }
tbody tr:nth-child(even) td { background: var(--soft); }
td[style*="center"], th[style*="center"] { text-align: center; }
code { font-family: "Noto Sans Mono CJK JP", monospace; font-size: .88em; background: var(--soft); padding: .2mm 1mm; border-radius: .8mm; }
pre.code { background: #1f2a36; color: #e6edf3; padding: 3mm 3.5mm; border-radius: 1.5mm; font-size: 7.8pt; line-height: 1.55;
  white-space: pre-wrap; word-break: break-all; break-inside: avoid; }
pre.code code { background: none; padding: 0; color: inherit; font-size: inherit; }
pre.code .c1, pre.code .c { color: #8b9bb0; font-style: normal; } pre.code .s2, pre.code .s1 { color: #a5d6a7; }
pre.code .k, pre.code .kc { color: #90caf9; } pre.code .mi, pre.code .mf { color: #ffcc80; } pre.code .p { color: #cfd8dc; }
pre.code .nt { color: #81d4fa; }
blockquote { margin: 3mm 0; padding: 2.5mm 4mm; background: #fff8e1; border-left: 3px solid #f0b429; }
figure { margin: 3mm 0 5mm; text-align: center; break-inside: avoid; }
figure svg { max-width: 100%; height: auto; }
figure.diagram svg { max-height: 95mm; }
figcaption { font-size: 8.3pt; color: var(--muted); margin-top: 1mm; }
.math-display { margin: 2mm 0 3.5mm; text-align: center; }
.wikilink { color: var(--accent); border-bottom: 1px dashed var(--accent); }
hr { border: 0; height: 0; margin: 2mm 0; }
"""


def build(md_path: pathlib.Path, pdf_path: pathlib.Path, accent: str):
    inputs = []  # 印に書く [(パス, sha256)]。先頭が md、続けて読んだ図
    meta, body, heads = md_to_html(utf8_text(read_input(md_path, inputs)), md_path.parent, accent, inputs)
    title = str(meta.get("title", md_path.stem))
    parts = title.split("—", 1)
    main_t = parts[0].strip()
    sub_t = parts[1].strip() if len(parts) > 1 else ""
    rows = "".join(f"<tr><th>{html.escape(k)}</th><td>{html.escape(str(v))}</td></tr>" for k, v in [
        ("版", meta.get("version", "")), ("作成日", meta.get("created", "")),
        ("対象", meta.get("project", "")), ("関連", str(meta.get("related", "")).replace("[[", "").replace("]]", ""))] if v)
    status = meta.get("status", "")
    katex_css = (TOOL / "node_modules/katex/dist/katex.min.css").read_text().replace(
        "url(fonts/", "url(" + (TOOL / "node_modules/katex/dist/fonts").as_uri() + "/")
    pyg_css = ""

    def page_html(pages):
        items = []
        for tag, text, hid in heads:
            p = pages.get(hid, "")
            cls = "l2" if tag == "h2" else "l3"
            items.append(f'<li class="{cls}"><span class="t">{html.escape(text)}</span><span class="p">{p}</span></li>')
        toc = f'<section class="toc"><h2>目次</h2><ol>{"".join(items)}</ol></section>'
        cover = f'''<section class="cover"><div class="band"></div>
<div class="kicker">DESIGN REVIEW DOCUMENT</div>
<h1 style="display:block">{html.escape(main_t)}</h1><div class="sub">{html.escape(sub_t)}</div>
<table class="meta">{rows}</table>
{f'<div class="status">{html.escape(str(status))}</div>' if status else ''}
<div class="foot">生成日 {datetime.date.today().isoformat()} ／ 原本: Obsidian {html.escape(md_path.name)}</div></section>'''
        return f'''<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>{html.escape(title)}</title>
<style>{katex_css}</style><style>{CSS.replace("ACCENT", accent)}</style></head>
<body>{cover}{toc}<main>{body}</main></body></html>'''

    from playwright.sync_api import sync_playwright
    import pymupdf as fitz
    footer = ('<div style="width:100%;font-size:7.5pt;color:#7a8794;padding:0 17mm;display:flex;justify-content:space-between;'
              'font-family:Noto Sans CJK JP">'
              f'<span>{html.escape(main_t)}</span><span><span class="pageNumber"></span> / <span class="totalPages"></span></span></div>')
    with sync_playwright() as pw:
        b = pw.chromium.launch(executable_path=CHROME, args=["--no-sandbox"]) if CHROME else pw.chromium.launch()
        pg = b.new_page()
        tmp_html = pdf_path.with_suffix(".html")
        pages = {h[2]: "00" for h in heads}
        for _ in range(2):
            tmp_html.write_text(page_html(pages), encoding="utf-8")
            pg.goto(tmp_html.as_uri(), wait_until="networkidle")
            pg.pdf(path=str(pdf_path), format="A4", print_background=True, display_header_footer=True,
                   header_template="<span></span>", footer_template=footer, outline=True, tagged=True,
                   margin={"top": "18mm", "bottom": "20mm", "left": "17mm", "right": "17mm"})
            # 各見出しのページを実際の PDF から拾う
            doc = fitz.open(pdf_path)
            norm = lambda s: re.sub(r"\s+", "", s)
            outline = [(norm(t), p) for _, t, p in doc.get_toc()]
            found, k = {}, 0
            for tag, text, hid in heads:
                key = norm(text)
                for j in range(k, len(outline)):
                    if outline[j][0] == key and outline[j][1] > 2:
                        found[hid] = str(outline[j][1]); k = j + 1
                        break
            doc.close()
            if len(found) != len(heads):
                print(f"warn: toc pages found {len(found)}/{len(heads)}", file=sys.stderr)
            pages = found
        b.close()
    try:
        write_stamp(pdf_path, inputs)
    except Exception as e:  # 印が書けなくても PDF は印なしで残し、終了コードは変えない
        print(f"warn: stamp failed: {e}", file=sys.stderr)
    return pdf_path


if __name__ == "__main__":
    a = sys.argv[1:]
    accent = "#1f4e79"
    if "--accent" in a:
        i = a.index("--accent"); accent = a[i + 1]; del a[i:i + 2]
    print(build(pathlib.Path(a[0]).resolve(), pathlib.Path(a[1]).resolve(), accent))
