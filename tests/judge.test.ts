// AC-9: §9.5 の表の全行に例を持ち、材料の全組み合わせで「ハッシュが全部合ったときだけ一致」になるかを見る(INV-5)。
import { describe, expect, it } from "vitest";
import { judge, STATE_LABEL, STATE_ORDER, worstState, type ImageFact, type JudgeInput } from "../src/judge";
import type { Confirmation } from "../src/settings";
import type { Stamp } from "../src/stamp";

const MD = "1".repeat(64), MD2 = "2".repeat(64);
const IMG = "3".repeat(64), IMG2 = "4".repeat(64);
const PDF = "5".repeat(64), PDF2 = "6".repeat(64);

const stamp = (images = 0): Stamp => ({
	v: 1, tool: "ja-pdf-build", built: "2026-09-26T15:00:00+09:00",
	inputs: [{ path: "x.md", sha256: MD }, ...Array.from({ length: images }, (_, i) => ({ path: `fig/${i}.svg`, sha256: IMG }))],
});
const conf: Confirmation = { md: "A/x.md", pdf: "A/x.pdf", mdSha256: MD, pdfSize: 100, pdfSha256: PDF, at: "2026-09-26T21:00:00+09:00" };
const img = (actual: string | null, i = 0): ImageFact => ({ path: `A/fig/${i}.svg`, expected: IMG, actual });
const base: JudgeInput = { error: null, stamp: null, stampMd: null, mdSha: MD, images: [], confirmation: null, pdfSize: 100, pdfSha: null };
const stamped = (over: Partial<JudgeInput> = {}, images = 0): JudgeInput =>
	({ ...base, stamp: stamp(images), stampMd: { path: "A/x.md", found: true }, images: Array.from({ length: images }, (_, i) => img(IMG, i)), ...over });

describe("judge: §9.5 の表の各行", () => {
	it("読めない: pdf.js の例外・大きすぎ・md か図が読めない(印や確認印があっても先に当たる)", () => {
		expect(judge({ ...base, error: "pdf.js: Invalid PDF structure" })).toEqual({ state: "unreadable", reason: "pdf.js: Invalid PDF structure", basis: null });
		expect(judge({ ...base, error: "大きすぎ" }).state).toBe("unreadable");
		expect(judge(stamped({ error: "読めない: A/x.md" })).reason).toBe("読めない: A/x.md");
		expect(judge({ ...base, confirmation: conf, pdfSha: PDF, error: "読めない: A/x.md" }).state).toBe("unreadable");
	});

	it("要確認: 印あり、inputs[0] の md が見つからず、名前の規則で組にした", () => {
		expect(judge(stamped({ stampMd: { path: "A/old.md", found: false }, mdSha: null })))
			.toEqual({ state: "check", reason: "印の md が見つからない: A/old.md", basis: null });
	});

	it("古い: 印あり、md の sha256 が違う", () => {
		expect(judge(stamped({ mdSha: MD2 }))).toEqual({ state: "stale", reason: "md が変わった", basis: null });
	});

	it("古い: 印あり、md は同じ、図のどれかが違う(見つからない図があっても「古い」が先)", () => {
		expect(judge(stamped({ images: [img(IMG, 0), img(IMG2, 1)] }, 2))).toEqual({ state: "stale", reason: "図が変わった: A/fig/1.svg", basis: null });
		expect(judge(stamped({ images: [img(null, 0), img(IMG2, 1)] }, 2)).state).toBe("stale");
	});

	it("要確認: 印あり、図のどれかが見つからない", () => {
		expect(judge(stamped({ images: [img(IMG, 0), img(null, 1)] }, 2))).toEqual({ state: "check", reason: "図が見つからない: A/fig/1.svg", basis: null });
	});

	it("一致(印): inputs がすべて同じ", () => {
		expect(judge(stamped())).toEqual({ state: "match", reason: "印 2026-09-26T15:00:00+09:00", basis: "stamp" });
		expect(judge(stamped({}, 2)).state).toBe("match");
	});

	it("印があれば確認印は見ない", () => {
		expect(judge(stamped({ mdSha: MD2, confirmation: { ...conf, mdSha256: MD2 }, pdfSha: PDF })).state).toBe("stale");
	});

	it("古い: 印なし、確認印あり、md が確認印と違う", () => {
		expect(judge({ ...base, confirmation: conf, mdSha: MD2, pdfSha: PDF })).toEqual({ state: "stale", reason: "確認の後に md が変わった", basis: null });
	});

	it("要確認: 印なし、確認印あり、PDF のサイズか SHA-256 が違う", () => {
		expect(judge({ ...base, confirmation: conf, pdfSize: 101, pdfSha: null })).toEqual({ state: "check", reason: "確認の後に PDF が変わった", basis: null });
		expect(judge({ ...base, confirmation: conf, pdfSha: PDF2 }).state).toBe("check");
	});

	it("一致(確認印): md と PDF が確認印と同じ", () => {
		expect(judge({ ...base, confirmation: conf, pdfSha: PDF })).toEqual({ state: "match", reason: "確認印 2026-09-26T21:00:00+09:00", basis: "confirm" });
	});

	it("由来不明: 印なし、確認印なし", () => {
		expect(judge(base)).toEqual({ state: "unknown", reason: "印なし", basis: null });
	});
});

describe("judge: 全組み合わせ(INV-5)", () => {
	it("ハッシュが全部合ったときだけ「一致」になる", () => {
		const errors = [null, "pdf.js: x"];
		const mdShas = [MD, MD2, null];
		const imageSets: (string | null)[][] = [[], [IMG], [IMG2], [null], [IMG, IMG], [IMG, IMG2], [IMG, null], [IMG2, null]];
		const pdfs: [number, string | null][] = [[100, PDF], [100, PDF2], [100, null], [101, PDF], [101, null]];
		let total = 0, matches = 0;
		for (const error of errors) for (const mdSha of mdShas) for (const [pdfSize, pdfSha] of pdfs) {
			for (const confirmation of [null, conf]) {
				// 印なし
				const plain = judge({ ...base, error, mdSha, confirmation, pdfSize, pdfSha });
				const plainOk = error === null && confirmation !== null && mdSha === MD && pdfSize === 100 && pdfSha === PDF;
				expect(plain.state === "match", JSON.stringify({ error, mdSha, confirmation: !!confirmation, pdfSize, pdfSha })).toBe(plainOk);
				if (plain.state === "match") expect(plain.basis).toBe("confirm");
				total++;
				matches += plainOk ? 1 : 0;
				// 印あり
				for (const found of [true, false]) for (const actual of imageSets) for (const listed of [actual.length, actual.length + 1]) {
					const x: JudgeInput = { error, stamp: stamp(listed), stampMd: { path: "A/x.md", found }, mdSha,
						images: actual.map((a, i) => img(a, i)), confirmation, pdfSize, pdfSha };
					const got = judge(x);
					const ok = error === null && found && mdSha === MD && listed === actual.length && actual.every((a) => a === IMG);
					expect(got.state === "match", JSON.stringify({ error, found, mdSha, actual, listed })).toBe(ok);
					if (got.state === "match") expect(got.basis).toBe("stamp");
					total++;
					matches += ok ? 1 : 0;
				}
			}
		}
		expect(total).toBeGreaterThan(1500);
		expect(matches).toBeGreaterThan(0);
	});

	it("印も確認印も無ければ、何がそろっていても「一致」にならない(AC-15)", () => {
		for (const mdSha of [MD, MD2, null]) for (const pdfSha of [PDF, null]) {
			expect(judge({ ...base, mdSha, pdfSha }).state).toBe("unknown");
		}
	});
});

describe("状態の並び", () => {
	it("一覧の順は 古い・要確認・読めない・由来不明・一致", () => {
		expect(STATE_ORDER.map((s) => STATE_LABEL[s])).toEqual(["古い", "要確認", "読めない", "由来不明", "一致"]);
	});

	it("worstState は一覧で上に来る状態を返す", () => {
		expect(worstState(["match", "unknown", "stale"])).toBe("stale");
		expect(worstState(["match", "unknown"])).toBe("unknown");
		expect(worstState([])).toBeNull();
	});
});
