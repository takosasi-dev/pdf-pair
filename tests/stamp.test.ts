// AC-8: 印の読み取り(stamp.ts)と、印の相対パスの解き方(relpath.ts)。§9.2 のとおりに扱うかを見る。
import { describe, expect, it } from "vitest";
import { cleanPath, resolveRel } from "../src/relpath";
import { parseStamp, STAMP_PREFIX } from "../src/stamp";

const A = "a".repeat(64);
const B = "b".repeat(64);
/** Python の json.dumps(ensure_ascii=True) と同じく、ASCII 以外を \uXXXX にする */
const asciiJson = (v: unknown): string =>
	JSON.stringify(v).replace(/[^\x20-\x7e]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));
const kw = (v: unknown): string => STAMP_PREFIX + asciiJson(v);
const good = { v: 1, tool: "ja-pdf-build", inputs: [{ path: "x.md", sha256: A }, { path: "fig/boot.svg", sha256: B }], built: "2026-09-26T15:00:00+09:00" };

describe("parseStamp", () => {
	it("正しい印", () => {
		expect(parseStamp(kw(good))).toEqual({ kind: "stamp", stamp: good });
	});

	it("接頭辞なしは印なし", () => {
		expect(parseStamp("")).toEqual({ kind: "none" });
		expect(parseStamp(null)).toEqual({ kind: "none" });
		expect(parseStamp(undefined)).toEqual({ kind: "none" });
		expect(parseStamp("report, obsidian")).toEqual({ kind: "none" });
		expect(parseStamp(" " + kw(good))).toEqual({ kind: "none" });
		expect(parseStamp(asciiJson(good))).toEqual({ kind: "none" });
	});

	it.each([
		["壊れた JSON", STAMP_PREFIX + "{\"v\":1,"],
		["JSON が配列", STAMP_PREFIX + "[]"],
		["JSON が null", STAMP_PREFIX + "null"],
		["v: 2", kw({ ...good, v: 2 })],
		["v が文字", kw({ ...good, v: "1" })],
		["空の inputs", kw({ ...good, inputs: [] })],
		["inputs が配列でない", kw({ ...good, inputs: "x.md" })],
		["inputs の中身が文字", kw({ ...good, inputs: ["x.md"] })],
		["path が文字列でない", kw({ ...good, inputs: [{ path: 1, sha256: A }] })],
		["63 桁の sha256", kw({ ...good, inputs: [{ path: "x.md", sha256: A.slice(1) }] })],
		["65 桁の sha256", kw({ ...good, inputs: [{ path: "x.md", sha256: A + "a" }] })],
		["16 進でない sha256", kw({ ...good, inputs: [{ path: "x.md", sha256: "g".repeat(64) }] })],
		["2つ目の sha256 が無い", kw({ ...good, inputs: [{ path: "x.md", sha256: A }, { path: "a.svg" }] })],
	])("形式外: %s", (_name, keywords) => {
		expect(parseStamp(keywords).kind).toBe("malformed");
	});

	it("知らないキーは無視する", () => {
		const r = parseStamp(kw({ ...good, extra: { nested: true }, inputs: [{ path: "x.md", sha256: A, size: 10 }] }));
		expect(r).toEqual({ kind: "stamp", stamp: { ...good, inputs: [{ path: "x.md", sha256: A }] } });
	});

	it("\\u の入った path は元の文字に戻る", () => {
		const keywords = kw({ ...good, inputs: [{ path: "2026-01-15_ABCまとめ.md", sha256: A }] });
		expect(keywords).toContain("ABC\\u307e\\u3068\\u3081.md");
		expect(/^[\x20-\x7e]+$/.test(keywords)).toBe(true);
		const r = parseStamp(keywords);
		expect(r.kind === "stamp" && r.stamp.inputs[0].path).toBe("2026-01-15_ABCまとめ.md");
	});

	it("大文字の 16 進は小文字に揃える。tool と built が無くても読む", () => {
		const r = parseStamp(kw({ v: 1, inputs: [{ path: "x.md", sha256: A.toUpperCase() }] }));
		expect(r).toEqual({ kind: "stamp", stamp: { v: 1, tool: "", inputs: [{ path: "x.md", sha256: A }], built: "" } });
	});
});

describe("resolveRel", () => {
	it("PDF のフォルダにつなぎ、. と .. を畳む", () => {
		expect(resolveRel("A/x.pdf", "x.md")).toBe("A/x.md");
		expect(resolveRel("x.pdf", "x.md")).toBe("x.md");
		expect(resolveRel("A/PDF/x.pdf", "../x.md")).toBe("A/x.md");
		expect(resolveRel("A/PDF/B/x.pdf", "../../B/x.md")).toBe("A/B/x.md");
		expect(resolveRel("A/x.pdf", "./fig/./boot.svg")).toBe("A/fig/boot.svg");
		expect(resolveRel("A/x.pdf", "fig/../fig/boot.svg")).toBe("A/fig/boot.svg");
		expect(resolveRel("A/x.pdf", "fig\\boot.svg")).toBe("A/fig/boot.svg");
	});

	it("vault の根を越える .. は見つからない", () => {
		expect(resolveRel("x.pdf", "../x.md")).toBeNull();
		expect(resolveRel("A/x.pdf", "../../x.md")).toBeNull();
		expect(resolveRel("A/x.pdf", "../../A/x.md")).toBeNull();
		expect(resolveRel("A/x.pdf", "")).toBe("A");
		expect(resolveRel("x.pdf", ".")).toBeNull();
	});

	it("NFC に揃える", () => {
		const nfd = "ガイド.md".normalize("NFD");
		expect(nfd).not.toBe("ガイド.md");
		expect(resolveRel("レポ/PDF/x.pdf".normalize("NFD"), "../" + nfd)).toBe("レポ/ガイド.md");
	});
});

describe("cleanPath", () => {
	it("区切りと前後の / を揃える", () => {
		expect(cleanPath("/Foo//Bar/")).toBe("Foo/Bar");
		expect(cleanPath("Foo\\Bar")).toBe("Foo/Bar");
		expect(cleanPath("/")).toBe("");
		expect(cleanPath("Foo" + String.fromCharCode(0xa0) + "Bar")).toBe("Foo Bar");
	});
});
