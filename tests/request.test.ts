// §9.8・AC-19 の仕組み: 作り直しの依頼文の形。確認印の出し入れ(AC-18 の仕組み)と設定の読み込み(§9.4)もここで見る。
import { describe, expect, it } from "vitest";
import { findConfirmation, isoLocal, orphanConfirmations, withConfirmation, withoutConfirmation } from "../src/confirm";
import { formatMinute, rebuildRequest } from "../src/request";
import { DEFAULTS, normalizeSettings, type Confirmation } from "../src/settings";

describe("rebuildRequest(§9.8)", () => {
	const at = new Date(2026, 8, 26, 21, 0, 30);
	const items = [
		{ md: "ノート/調べ物/2026-01-15_ABCまとめ.md", pdf: "ノート/調べ物/2026-01-15_ABCまとめ.pdf", reason: "md が変わった" },
		{ md: "ノート/資料/00_INDEX.md", pdf: "ノート/資料/PDF/00_INDEX.pdf", reason: "確認の後に md が変わった" },
	];

	it("古い 2 件: → を含む行がちょうど2行", () => {
		const text = rebuildRequest(items, at, "古い");
		expect(text.split("\n")).toEqual([
			"次の PDF を、スキル ja-pdf-build で md から作り直してください(PdfPair の判定 2026-09-26 21:00、古い 2 件)。",
			"- ノート/調べ物/2026-01-15_ABCまとめ.md → ノート/調べ物/2026-01-15_ABCまとめ.pdf(md が変わった)",
			"- ノート/資料/00_INDEX.md → ノート/資料/PDF/00_INDEX.pdf(確認の後に md が変わった)",
			"PDF は同じパスに上書きし、作り直した後に PdfPair の一覧で「一致」になることを確かめてください。",
		]);
		expect(text.split("\n").filter((line) => line.includes("→"))).toHaveLength(2);
	});

	it("1組のときは1行だけ", () => {
		const lines = rebuildRequest(items.slice(0, 1), at, "由来不明").split("\n");
		expect(lines).toHaveLength(3);
		expect(lines[0]).toContain("由来不明 1 件");
	});

	it("時刻は端末の時刻で、分まで", () => {
		expect(formatMinute(new Date(2026, 0, 2, 3, 4))).toBe("2026-01-02 03:04");
	});
});

describe("確認印(FR-12・FR-13)", () => {
	const c = (md: string, pdf: string, mdSha256 = "a".repeat(64)): Confirmation =>
		({ md, pdf, mdSha256, pdfSize: 1, pdfSha256: "b".repeat(64), at: "2026-09-26T21:00:00+09:00" });

	it("付ける → 付け直す → 外す で 1 件 → 1 件 → 0 件", () => {
		let list = withConfirmation([], c("A/x.md", "A/x.pdf"));
		expect(list).toHaveLength(1);
		list = withConfirmation(list, c("A/x.md", "A/x.pdf", "c".repeat(64)));
		expect(list).toHaveLength(1);
		expect(findConfirmation(list, { md: "A/x.md", pdf: "A/x.pdf" })?.mdSha256).toBe("c".repeat(64));
		list = withoutConfirmation(list, { md: "A/x.md", pdf: "A/x.pdf" });
		expect(list).toEqual([]);
	});

	it("組は md と PDF の両方で見分け、NFC に揃えて比べる", () => {
		const list = [c("A/x.md", "A/x.pdf"), c("A/x.md", "A/PDF/x.pdf")];
		expect(findConfirmation(list, { md: "A/x.md", pdf: "A/PDF/x.pdf" })).toBe(list[1]);
		expect(findConfirmation(list, { md: "A/y.md", pdf: "A/x.pdf" })).toBeNull();
		const nfd = "ガ/x.md".normalize("NFD");
		const saved = withConfirmation([], c(nfd, "ガ/x.pdf"));
		expect(saved[0]?.md).toBe("ガ/x.md");
		expect(findConfirmation(saved, { md: nfd, pdf: "ガ/x.pdf" })).not.toBeNull();
	});

	it("どの組にも当たらない確認印を数える", () => {
		const list = [c("A/x.md", "A/x.pdf"), c("A/old.md", "A/x.pdf"), c("B/y.md", "B/y.pdf")];
		expect(orphanConfirmations(list, [{ md: "A/x.md", pdf: "A/x.pdf" }])).toEqual([list[1], list[2]]);
		expect(orphanConfirmations(list, [])).toHaveLength(3);
	});

	it("日時は時差つきの ISO 8601", () => {
		expect(isoLocal(new Date(2026, 8, 26, 21, 0, 5))).toMatch(/^2026-09-26T21:00:05[+-]\d\d:\d\d$/);
	});
});

describe("normalizeSettings(§9.4)", () => {
	it("まだ保存していなければ既定値", () => {
		expect(normalizeSettings(null)).toEqual({ settings: DEFAULTS, problem: null });
		expect(normalizeSettings(undefined).problem).toBeNull();
		expect(DEFAULTS).toMatchObject({ schemaVersion: 1, excludeFolders: [], pdfFolderNames: ["PDF"], confirmations: [] });
	});

	it("欠けた項目・型の違う項目は既定値で埋める", () => {
		const { settings, problem } = normalizeSettings({ excludeFolders: ["Foo", 1, " "], scanOnStartup: "yes", debounceMs: -5, maxPdfBytes: 1024.9 });
		expect(problem).toBeNull();
		expect(settings).toEqual({ ...DEFAULTS, excludeFolders: ["Foo"], maxPdfBytes: 1024 });
	});

	it("schemaVersion が違う・形が壊れているときは既定値を返して問題を知らせる(呼び手は上書きしない)", () => {
		expect(normalizeSettings({ schemaVersion: 2, excludeFolders: ["Foo"] })).toEqual({ settings: DEFAULTS, problem: "data.json の schemaVersion が違います" });
		expect(normalizeSettings([1, 2]).problem).toBe("data.json の形が壊れています");
		expect(normalizeSettings("x").problem).toBe("data.json の形が壊れています");
	});

	it("確認印は形の合う物だけを読む", () => {
		const good: Confirmation = { md: "A/x.md", pdf: "A/x.pdf", mdSha256: "a".repeat(64), pdfSize: 10, pdfSha256: "b".repeat(64), at: "2026-09-26T21:00:00+09:00" };
		const { settings } = normalizeSettings({ schemaVersion: 1, confirmations: [good, { ...good, mdSha256: "zz" }, { ...good, pdfSize: "10" }, null, "x"] });
		expect(settings.confirmations).toEqual([good]);
	});

	it("既定値を書き換えても、次の読み込みに漏れない", () => {
		normalizeSettings(null).settings.pdfFolderNames.push("X");
		expect(normalizeSettings(null).settings.pdfFolderNames).toEqual(["PDF"]);
	});
});
