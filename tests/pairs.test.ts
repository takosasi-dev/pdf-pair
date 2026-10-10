// AC-2・AC-23: 名前の規則での組の見つけ方(pairs.ts)。パスは合成。
import { describe, expect, it } from "vitest";
import { fileKey, findCandidates, isExcluded, type PairRules } from "../src/pairs";

const rules = (over: Partial<PairRules> = {}): PairRules => ({ excludeFolders: [], pdfFolderNames: ["PDF"], ...over });
const find = (paths: string[], over: Partial<PairRules> = {}) => findCandidates(paths, rules(over));

describe("findCandidates(AC-2)", () => {
	it("同じフォルダ", () => {
		expect(find(["A/x.md", "A/x.pdf", "A/y.md"])).toEqual([{ pdf: "A/x.pdf", md: "A/x.md", rule: "same", twoCandidates: false }]);
	});

	it("A/PDF/x.pdf → A/x.md", () => {
		expect(find(["A/x.md", "A/PDF/x.pdf"])).toEqual([{ pdf: "A/PDF/x.pdf", md: "A/x.md", rule: "mirror", twoCandidates: false }]);
	});

	it("A/PDF/B/x.pdf → A/B/x.md", () => {
		expect(find(["A/B/x.md", "A/PDF/B/x.pdf", "A/x.md"])).toEqual([
			{ pdf: "A/PDF/B/x.pdf", md: "A/B/x.md", rule: "mirror", twoCandidates: false }]);
	});

	it("vault 直下", () => {
		expect(find(["x.md", "x.pdf"])).toEqual([{ pdf: "x.pdf", md: "x.md", rule: "same", twoCandidates: false }]);
		expect(find(["x.md", "PDF/x.pdf"])).toEqual([{ pdf: "PDF/x.pdf", md: "x.md", rule: "mirror", twoCandidates: false }]);
	});

	it("両方に候補があれば同じフォルダを採り、注記を付ける", () => {
		expect(find(["A/x.md", "A/PDF/x.md", "A/PDF/x.pdf"])).toEqual([
			{ pdf: "A/PDF/x.pdf", md: "A/PDF/x.md", rule: "same", twoCandidates: true }]);
	});

	it("NFD の PDF 名と NFC の md 名", () => {
		const pdf = "レポ/ガイド.pdf".normalize("NFD");
		expect(pdf).not.toBe("レポ/ガイド.pdf");
		expect(find(["レポ/ガイド.md", pdf])).toEqual([{ pdf, md: "レポ/ガイド.md", rule: "same", twoCandidates: false }]);
		// 逆(md が NFD)でも組になり、表示用のパスは実際の名前のまま
		const md = "レポ/ガイド.md".normalize("NFD");
		expect(find([md, "レポ/PDF/ガイド.pdf"])).toEqual([{ pdf: "レポ/PDF/ガイド.pdf", md, rule: "mirror", twoCandidates: false }]);
	});

	it("組なし", () => {
		expect(find(["A/x.md", "A/y.pdf", "B/x.pdf", "A/PDFS/x.pdf", "A/x.txt"])).toEqual([]);
		expect(find([])).toEqual([]);
	});

	it("pdfFolderNames の置き換え(FR-6)", () => {
		const paths = ["A/x.md", "A/pdf出力/x.pdf", "A/y.md", "A/PDF/y.pdf"];
		expect(find(paths, { pdfFolderNames: ["pdf出力"] })).toEqual([
			{ pdf: "A/pdf出力/x.pdf", md: "A/x.md", rule: "mirror", twoCandidates: false }]);
		expect(find(paths, { pdfFolderNames: ["PDF", "pdf出力"] }).map((c) => c.pdf)).toEqual(["A/pdf出力/x.pdf", "A/PDF/y.pdf"]);
		expect(find(paths, { pdfFolderNames: [] })).toEqual([]);
	});

	it("PDF フォルダが2段あれば深い方から試し、抜くのは1段だけ", () => {
		expect(find(["A/PDF/x.md", "A/PDF/B/PDF/x.pdf", "A/PDF/B/x.md"]).map((c) => c.md)).toEqual(["A/PDF/B/x.md"]);
		expect(find(["A/x.md", "A/PDF/PDF/x.pdf"])).toEqual([]);
	});

	it("拡張子は大文字小文字を区別せず、名前は区別する", () => {
		expect(find(["A/x.md", "A/x.PDF"]).map((c) => c.pdf)).toEqual(["A/x.PDF"]);
		expect(find(["A/x.md", "A/X.pdf"])).toEqual([]);
		expect(find(["A/x.md", "A/pdf/x.pdf"])).toEqual([]);
	});

	it("1つの md に PDF が2つあれば、それぞれを組にする", () => {
		expect(find(["A/x.md", "A/x.pdf", "A/PDF/x.pdf"])).toEqual([
			{ pdf: "A/x.pdf", md: "A/x.md", rule: "same", twoCandidates: false },
			{ pdf: "A/PDF/x.pdf", md: "A/x.md", rule: "mirror", twoCandidates: false }]);
	});

	it("名前に . が入っていても最後の拡張子だけを見る", () => {
		expect(find(["A/2026.09.25_まとめ.md", "A/2026.09.25_まとめ.pdf"]).length).toBe(1);
		expect(find(["A/x.pdf.md", "A/x.pdf"])).toEqual([]);
	});
});

describe("除外フォルダ(AC-23・FR-18)", () => {
	const paths = ["Foo/a.md", "Foo/a.pdf", "FooBar/b.md", "FooBar/b.pdf", "Foo/c.md", "PDF/Foo/c.pdf", "d.md", "Out/d.pdf", "Top/Foo/e.md", "Top/Foo/e.pdf"];

	it("Foo は Foo/ の配下だけに効く", () => {
		const got = find(paths, { excludeFolders: ["Foo"], pdfFolderNames: ["PDF", "Out"] }).map((c) => c.pdf);
		expect(got).toEqual(["FooBar/b.pdf", "Out/d.pdf", "Top/Foo/e.pdf"]);
	});

	it("md だけ・PDF だけが配下にある組も出さない", () => {
		// PDF/Foo/c.pdf の md は Foo/c.md(md だけが配下)
		expect(find(["Foo/c.md", "PDF/Foo/c.pdf"], { excludeFolders: ["Foo"] })).toEqual([]);
		// Out/d.pdf の md は d.md(PDF だけが配下)
		expect(find(["d.md", "Out/d.pdf"], { excludeFolders: ["Out"], pdfFolderNames: ["Out"] })).toEqual([]);
	});

	it("書き方の揺れ(前後の /・NFD・空行)", () => {
		expect(isExcluded("Foo/a.md", ["/Foo/"])).toBe(true);
		expect(isExcluded("FooBar/a.md", ["Foo/"])).toBe(false);
		expect(isExcluded("Foo", ["Foo"])).toBe(false);
		expect(isExcluded("ガ/a.md", ["ガ".normalize("NFD")])).toBe(true);
		expect(isExcluded("a.md", ["", "/"])).toBe(false);
		expect(isExcluded("A/B/c.pdf", ["A/B"])).toBe(true);
		expect(isExcluded("A/Bc/c.pdf", ["A/B"])).toBe(false);
	});
});

describe("fileKey", () => {
	it("NFC にして拡張子だけ小文字にする", () => {
		expect(fileKey("A/X.PDF")).toBe("A/X.pdf");
		expect(fileKey("A.B/readme")).toBe("A.B/readme");
		expect(fileKey("ガ.MD".normalize("NFD"))).toBe("ガ.md");
	});
});
