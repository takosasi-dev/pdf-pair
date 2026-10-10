# ja-pdf-build

作成日: 2026-09-23
概要: Obsidian の Markdown（仕様書など）を、表紙・ページ番号付き目次・図・数式入りの日本語 PDF にする道具。作者は Claude のスキル `ja-pdf-build` から使っている。

Obsidian のプラグイン PDF Pair にとっては「印を書く生成側の例」。PDF Pair を使うのにこの道具である必要はなく、PDF の Keywords に同じ形の印（PDF Pair の README の表）を書ければ、ほかの道具でもよい。

## 入っている物

| ファイル | 中身 |
|---|---|
| `build_pdf.py` | 本体。PDF を作り、印を書く |
| `build_pdf_orig.py` | 印を足す前の版。テストが「印のほかは同じ PDF になる」ことを比べるのに使う |
| `test_stamp.py` | pytest。印の形の確認と、実際に PDF を作る確認（下の「必要なもの」がそろっていなければスキップ） |
| `fixtures/` | テスト用の md と図 |

## できること

- 表紙（front matter の title / version / created / project / related / status から作る）
- 目次（見出し2・3。ページ番号は実際の PDF から拾う2パス方式）と PDF のしおり
- mermaid のコードブロック → SVG（mermaid-cli）
- `$...$` / `$$...$$` の数式 → KaTeX
- `![説明](図.svg)` の SVG をそのまま埋め込み（文字が選べるベクター）
- 和文の強調 `**…**` の取りこぼし対策、ID 列（FR-01 など）の折り返し防止
- PdfPair の印: PDF の Keywords に `pdfpair:{...}`（読んだ md と図の SHA-256、PDF のフォルダからの相対パス）を書く。Obsidian のプラグイン PDF Pair が、md を直した後の古い PDF を見つけるのに使う。印が書けなかったときは標準エラーに `warn: stamp failed: …` と出し、PDF は印なしで残る

## 必要なもの

- Python 3.11+: `markdown-it-py` `mdit-py-plugins` `pygments` `pyyaml` `playwright` `pymupdf`
- Node.js: このフォルダで `npm i katex`（数式）、`npm i -g @mermaid-js/mermaid-cli`（mermaid）
- Chromium: `playwright install chromium`。環境変数 `CHROME` に実行ファイルのパスを入れると、そちらを使う
- 日本語フォント: Noto Sans CJK JP（Windows なら `html { font-family }` を `"BIZ UDPGothic"` などに替える）

PyMuPDF（`pymupdf`）は AGPL か商用ライセンスの物で、このリポジトリには入っていない。入れて使うときの条件は PyMuPDF の側を見る。

## 使い方

```
python build_pdf.py 入力.md 出力.pdf [--accent '#1f4e79']
```

検品は `pdftoppm -png -r 60 出力.pdf p` でページ画像にして目で見る。

## 知っておくこと

- PDF と同じ場所に、同じ名前の `.html`（途中の物）が残る。要らなければ消す
- md の中の生の HTML はそのまま通す。外の画像などを指していれば、PDF を作るときに取りに行く（信用できる md にだけ使う）
- mermaid の変換と、`CHROME` を渡したときの Chromium は `--no-sandbox` で動かす
- 実際に PDF を作る確認は、作者の PC では依存がそろわず、まだ回せていない（印の形と書き込みのテストは通っている）
