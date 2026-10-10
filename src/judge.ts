// 組ごとの状態を決める純関数(§9.5 の表を上から順に見る。FR-8)。根拠はハッシュだけで、日時は使わない(INV-4)。
// 「一致」は、印か確認印のハッシュが全部合ったときだけ返す。分からない値(null)はどのハッシュとも等しくならない(INV-5)。
import type { Confirmation } from "./settings";
import type { Stamp } from "./stamp";

export type State = "stale" | "check" | "unreadable" | "unknown" | "match";

/** 一覧に並べる順(FR-9): 古い・要確認・読めない・由来不明・一致 */
export const STATE_ORDER: readonly State[] = ["stale", "check", "unreadable", "unknown", "match"];

export const STATE_LABEL: Record<State, string> = {
	stale: "古い", check: "要確認", unreadable: "読めない", unknown: "由来不明", match: "一致",
};

export interface Verdict {
	state: State;
	reason: string;                        // 行に出す理由
	basis: "stamp" | "confirm" | null;     // 「一致」の根拠(印 / 確認印)
}

export interface ImageFact {
	path: string;              // vault のパス(見つからないときは解いたパスか印の path)
	expected: string;          // 印の sha256
	actual: string | null;     // 今の sha256。見つからなければ null
}

export interface JudgeInput {
	error: string | null;                                   // 読めない理由(PDF・pdf.js・大きさ・md・図)
	stamp: Stamp | null;                                    // 形式外の印は null(印なしと同じ)
	stampMd: { path: string; found: boolean } | null;       // 印の inputs[0] を解いた先
	mdSha: string | null;                                   // 今の md
	images: ImageFact[];                                    // 印の inputs の2つ目以降
	confirmation: Confirmation | null;
	pdfSize: number;
	pdfSha: string | null;                                  // 確認印があり、サイズが同じときだけ計算する
}

export function judge(x: JudgeInput): Verdict {
	const v = (state: State, reason: string, basis: Verdict["basis"] = null): Verdict => ({ state, reason, basis });
	if (x.error !== null) return v("unreadable", x.error);
	if (x.stamp) {
		const md = x.stamp.inputs[0];
		if (!x.stampMd?.found) return v("check", `印の md が見つからない: ${x.stampMd?.path ?? md.path}`);
		if (x.mdSha !== md.sha256) return v("stale", "md が変わった");
		const changed = x.images.find((i) => i.actual !== null && i.actual !== i.expected);
		if (changed) return v("stale", `図が変わった: ${changed.path}`);
		const missing = x.images.find((i) => i.actual === null);
		if (missing) return v("check", `図が見つからない: ${missing.path}`);
		if (x.images.length !== x.stamp.inputs.length - 1) return v("check", "図を確かめられなかった");
		return v("match", `印 ${x.stamp.built}`.trim(), "stamp");
	}
	const c = x.confirmation;
	if (c) {
		if (x.mdSha !== c.mdSha256) return v("stale", "確認の後に md が変わった");
		if (x.pdfSize !== c.pdfSize || x.pdfSha !== c.pdfSha256) return v("check", "確認の後に PDF が変わった");
		return v("match", `確認印 ${c.at}`.trim(), "confirm");
	}
	return v("unknown", "印なし");
}

/** いくつかの状態のうち、一覧で上に来る物(1つの md に PDF が2つあるときのアイコンに使う) */
export function worstState(states: State[]): State | null {
	return STATE_ORDER.find((s) => states.includes(s)) ?? null;
}
