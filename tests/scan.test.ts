// AC-10 ほか: 合成の vault で scanPairs を通す。pdf.js が1本だけ例外を投げても他の組は判定される(INV-7・FR-17)。
// 合成の PDF は「中身の文字 = Keywords」とし、BROKEN で始まれば pdf.js の代役が例外を投げる。
import { describe, expect, it } from "vitest";
import { Cache } from "../src/cache";
import { fileKey } from "../src/pairs";
import { currentHashes, scanPairs, type FileEntry, type ScanIo, type ScanOptions } from "../src/scan";
import type { Confirmation } from "../src/settings";
import { sha256 } from "../src/sha256";
import { STAMP_PREFIX } from "../src/stamp";

const enc = new TextEncoder(), dec = new TextDecoder();
const hash = (text: string): string => sha256(enc.encode(text));
const stampOf = (inputs: [string, string][]): string =>
	STAMP_PREFIX + JSON.stringify({ v: 1, tool: "ja-pdf-build", inputs: inputs.map(([path, sha]) => ({ path, sha256: sha })), built: "2026-09-26T15:00:00+09:00" });

class FakeVault {
	readonly files = new Map<string, { text: string; rev: number }>();
	readonly reads: string[] = [];
	readonly unreadable = new Set<string>();
	readonly cache = new Cache();

	set(path: string, text: string): this {
		this.files.set(path, { text, rev: (this.files.get(path)?.rev ?? 0) + 1 });
		return this;
	}

	io(): ScanIo {
		return {
			files: (): FileEntry[] => [...this.files].map(([path, f]) => ({ path, size: enc.encode(f.text).length, version: String(f.rev) })),
			read: async (path) => {
				this.reads.push(path);
				const f = this.files.get(path);
				if (!f || this.unreadable.has(path)) throw new Error("EIO");
				return enc.encode(f.text).buffer;
			},
			keywords: async (data) => {
				const text = dec.decode(data);
				if (text.startsWith("BROKEN")) throw new Error("Invalid PDF structure");
				return text;
			},
			cache: this.cache,
		};
	}
}

const opts = (over: Partial<ScanOptions> = {}): ScanOptions =>
	({ excludeFolders: [], pdfFolderNames: ["PDF"], maxPdfBytes: 10_000, confirmations: [], ...over });
const scan = async (v: FakeVault, over: Partial<ScanOptions> = {}) => {
	const out = await scanPairs(v.io(), opts(over));
	return { ...out, by: new Map(out.results.map((r) => [r.pdf, r])) };
};

function sampleVault(): FakeVault {
	return new FakeVault()
		.set("A/ok.md", "ok").set("A/ok.pdf", stampOf([["ok.md", hash("ok")]]))
		.set("A/old.md", "new text").set("A/old.pdf", stampOf([["old.md", hash("old text")]]))
		.set("A/broken.md", "x").set("A/broken.pdf", "BROKEN")
		.set("A/plain.md", "plain").set("A/plain.pdf", "")
		.set("B/fig.md", "fig").set("B/img/a.svg", "<svg/>")
		.set("B/PDF/fig.pdf", stampOf([["../fig.md", hash("fig")], ["../img/a.svg", hash("<svg/>")]]));
}

describe("scanPairs", () => {
	it("AC-10: pdf.js が1本だけ例外を投げても、他の組はそれぞれの状態になる", async () => {
		const { by, diag } = await scan(sampleVault());
		expect(by.get("A/broken.pdf")?.verdict).toEqual({ state: "unreadable", reason: "pdf.js: Invalid PDF structure", basis: null });
		expect(by.get("A/ok.pdf")?.verdict.state).toBe("match");
		expect(by.get("A/ok.pdf")?.verdict.basis).toBe("stamp");
		expect(by.get("A/old.pdf")?.verdict).toEqual({ state: "stale", reason: "md が変わった", basis: null });
		expect(by.get("A/plain.pdf")?.verdict).toEqual({ state: "unknown", reason: "印なし", basis: null });
		expect(by.get("B/PDF/fig.pdf")?.verdict.state).toBe("match");
		expect(by.get("B/PDF/fig.pdf")?.md).toBe("B/fig.md");
		expect(diag).toMatchObject({ pairs: 5, unreadable: 1, malformed: 0 });
	});

	it("md・図・PDF が読めなければ、その組だけ「読めない」(FR-17)", async () => {
		const v = sampleVault();
		v.unreadable.add("A/ok.md").add("B/img/a.svg").add("A/plain.pdf");
		const { by } = await scan(v);
		expect(by.get("A/ok.pdf")?.verdict).toEqual({ state: "unreadable", reason: "読めない: A/ok.md", basis: null });
		expect(by.get("B/PDF/fig.pdf")?.verdict.reason).toBe("読めない: B/img/a.svg");
		expect(by.get("A/plain.pdf")?.verdict.reason).toBe("読めない: A/plain.pdf");
		expect(by.get("A/old.pdf")?.verdict.state).toBe("stale");
	});

	it("大きさの上限を超える PDF は読まない(FR-20)", async () => {
		const v = sampleVault();
		const { by } = await scan(v, { maxPdfBytes: 5 });
		expect(by.get("A/ok.pdf")?.verdict).toEqual({ state: "unreadable", reason: "大きすぎ", basis: null });
		expect(by.get("A/plain.pdf")?.verdict.state).toBe("unknown");      // 0 バイトは上限の内
		expect(v.reads).not.toContain("A/ok.pdf");
	});

	it("図が変われば「古い」、図が無くなれば「要確認」", async () => {
		const v = sampleVault().set("B/img/a.svg", "<svg>2</svg>");
		expect((await scan(v)).by.get("B/PDF/fig.pdf")?.verdict).toEqual({ state: "stale", reason: "図が変わった: B/img/a.svg", basis: null });
		v.files.delete("B/img/a.svg");
		expect((await scan(v)).by.get("B/PDF/fig.pdf")?.verdict).toEqual({ state: "check", reason: "図が見つからない: B/img/a.svg", basis: null });
	});

	it("md を直すと「古い」、同じ中身に戻すと「一致」に戻る(D-1・AC-14 の仕組み)", async () => {
		const v = sampleVault();
		expect((await scan(v)).by.get("A/ok.pdf")?.verdict.state).toBe("match");
		v.set("A/ok.md", "ok!");
		expect((await scan(v)).by.get("A/ok.pdf")?.verdict.state).toBe("stale");
		v.set("A/ok.md", "ok");
		expect((await scan(v)).by.get("A/ok.pdf")?.verdict.state).toBe("match");
	});

	it("変わっていないファイルは読み直さない(D-12)", async () => {
		const v = sampleVault();
		await scan(v);
		v.reads.length = 0;
		await scan(v);
		expect(v.reads).toEqual(["A/broken.pdf"]);      // 失敗は控えないので、読めなかった物だけ読み直す
		v.set("A/old.md", "newer text");
		v.reads.length = 0;
		await scan(v);
		expect(v.reads.sort()).toEqual(["A/broken.pdf", "A/old.md"]);
	});

	it("D-7 の (1): 印の inputs[0] が指す md があれば、名前の規則よりそれを採る", async () => {
		const v = new FakeVault().set("C/x.md", "name rule").set("D/y.md", "real source")
			.set("C/x.pdf", stampOf([["../D/y.md", hash("real source")]]));
		const { results } = await scan(v);
		expect(results).toHaveLength(1);
		expect(results[0]).toMatchObject({ md: "D/y.md", pdf: "C/x.pdf", hasStamp: true, verdict: { state: "match" } });
	});

	it("印の md が見つからなければ、名前の規則の md と組にして「要確認」", async () => {
		const v = new FakeVault().set("E/z.md", "renamed").set("E/z.pdf", stampOf([["gone.md", hash("renamed")]]));
		const { results } = await scan(v);
		expect(results[0]).toMatchObject({ md: "E/z.md", verdict: { state: "check", reason: "印の md が見つからない: E/gone.md" } });
		// vault の根を越える path も「見つからない」
		v.set("E/z.pdf", stampOf([["../../z.md", hash("renamed")]]));
		expect((await scan(v)).results[0]?.verdict).toEqual({ state: "check", reason: "印の md が見つからない: ../../z.md", basis: null });
	});

	it("形式外の印は印なしと同じに扱い、件数を数える(FR-5)", async () => {
		const v = new FakeVault().set("A/a.md", "a").set("A/a.pdf", STAMP_PREFIX + "{broken")
			.set("A/b.md", "b").set("A/b.pdf", STAMP_PREFIX + JSON.stringify({ v: 2, inputs: [] }))
			.set("A/c.md", "c").set("A/c.pdf", "keyword1, keyword2");
		const { results, diag } = await scan(v);
		expect(results.map((r) => r.verdict.state)).toEqual(["unknown", "unknown", "unknown"]);
		expect(results.every((r) => !r.hasStamp)).toBe(true);
		expect(diag.malformed).toBe(2);
	});

	it("確認印: 付けると一致(確認印)、md を直すと古い、PDF が変わると要確認(FR-12・AC-18 の仕組み)", async () => {
		const v = new FakeVault().set("A/plain.md", "plain").set("A/plain.pdf", "");
		const now = await currentHashes(v.io(), { md: "A/plain.md", pdf: "A/plain.pdf" });
		expect(now).toEqual({ mdSha256: hash("plain"), pdfSize: 0, pdfSha256: hash("") });
		const confirmations: Confirmation[] = [{ md: "A/plain.md", pdf: "A/plain.pdf", ...now, at: "2026-09-26T21:00:00+09:00" }];
		let r = (await scan(v, { confirmations })).results[0];
		expect(r).toMatchObject({ confirmed: true, hasStamp: false, verdict: { state: "match", basis: "confirm", reason: "確認印 2026-09-26T21:00:00+09:00" } });
		v.set("A/plain.md", "plain!");
		r = (await scan(v, { confirmations })).results[0];
		expect(r?.verdict).toEqual({ state: "stale", reason: "確認の後に md が変わった", basis: null });
		v.set("A/plain.md", "plain").set("A/plain.pdf", "x");      // サイズが違う
		expect((await scan(v, { confirmations })).results[0]?.verdict.reason).toBe("確認の後に PDF が変わった");
		v.set("A/plain.pdf", " ");
		const sameSize: Confirmation[] = [{ ...confirmations[0]!, pdfSize: 1 }];      // サイズは同じで中身が違う
		expect((await scan(v, { confirmations: sameSize })).results[0]?.verdict.reason).toBe("確認の後に PDF が変わった");
		expect((await scan(v)).results[0]?.verdict.state).toBe("unknown");      // 確認印を外すと由来不明
	});

	it("除外フォルダ: 印が指す md が配下にある組も出さない(FR-18)", async () => {
		const v = new FakeVault().set("C/x.md", "n").set("Skip/y.md", "s").set("C/x.pdf", stampOf([["../Skip/y.md", hash("s")]]));
		expect((await scan(v, { excludeFolders: ["Skip"] })).results).toEqual([]);
		expect((await scan(v)).results).toHaveLength(1);
	});

	it("only を渡すと、その候補だけを判定する(起動時の走査が OFF のとき。FR-16)", async () => {
		const v = sampleVault();
		const out = await scanPairs(v.io(), opts(), (c) => fileKey(c.md) === "A/ok.md");
		expect(out.results.map((r) => r.pdf)).toEqual(["A/ok.pdf"]);
		expect(v.reads.sort()).toEqual(["A/ok.md", "A/ok.pdf"]);
	});

	it("NFD の名前の md でも、印の path(NFC)から見つかる", async () => {
		const md = "レポ/ガイド.md".normalize("NFD");
		const v = new FakeVault().set(md, "g").set("レポ/PDF/ガイド.pdf", stampOf([["../ガイド.md", hash("g")]]));
		expect((await scan(v)).results[0]).toMatchObject({ md, verdict: { state: "match" } });
	});
});
