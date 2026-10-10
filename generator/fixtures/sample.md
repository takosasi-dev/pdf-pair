---
title: 印の見本 — PdfPair の比較用
version: v1
created: 2026-10-10
project: PdfPair
related: "[[PdfPair_mdとPDFの鮮度_仕様書]]"
status: 見本
---
# 印の見本

## 1. 目的

合成の見本。**印を書く前と後で**、PDF の文字・しおり・メタデータが同じかを比べる。関連は [[別のノート|表示名]]。

### 1.1 表

| ID | 内容 | 値 |
|---|---|---|
| FR-1 | md をバイト列で1回だけ読む | 必須 |
| FR-2 | 読んだ図を記録する | 推奨 |

## 2. 図と数式

![箱の図](fig/box.svg)

インラインの数式 $a^2 + b^2 = c^2$ と、行の数式。

$$
\sum_{k=1}^{n} k = \frac{n(n+1)}{2}
$$

## 3. コード

```python
print("pdfpair")
```
