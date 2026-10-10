// PDF の Keywords の文字列を、印 / 印なし / 形式外 のどれかにする純関数(§9.2・FR-5)。
// JSON.parse の結果は型を確かめてから使い、中身を実行しない(INV-10)。知らないキーは無視する。

export const STAMP_PREFIX = "pdfpair:";

export interface StampInput {
	path: string;      // PDF のフォルダからの相対パス
	sha256: string;    // 64 桁の 16 進(小文字に揃える)
}

export interface Stamp {
	v: 1;
	tool: string;      // 表示だけ
	inputs: [StampInput, ...StampInput[]];   // 先頭が md、続けて図
	built: string;     // 表示だけ
}

export type StampResult =
	| { kind: "stamp"; stamp: Stamp }
	| { kind: "none" }
	| { kind: "malformed"; reason: string };

const HEX64 = /^[0-9a-fA-F]{64}$/;

export function parseStamp(keywords: string | null | undefined): StampResult {
	if (typeof keywords !== "string" || !keywords.startsWith(STAMP_PREFIX)) return { kind: "none" };
	const bad = (reason: string): StampResult => ({ kind: "malformed", reason });
	let raw: unknown;
	try {
		raw = JSON.parse(keywords.slice(STAMP_PREFIX.length));
	} catch {
		return bad("JSON が壊れている");
	}
	if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return bad("JSON がオブジェクトでない");
	const o = raw as Record<string, unknown>;
	if (o.v !== 1) return bad("v が 1 でない");
	if (!Array.isArray(o.inputs) || o.inputs.length === 0) return bad("inputs が空");
	const inputs: StampInput[] = [];
	for (const item of o.inputs as unknown[]) {
		if (item === null || typeof item !== "object") return bad("inputs の中身がオブジェクトでない");
		const { path, sha256 } = item as Record<string, unknown>;
		if (typeof path !== "string") return bad("path が文字列でない");
		if (typeof sha256 !== "string" || !HEX64.test(sha256)) return bad("sha256 が 64 桁の 16 進でない");
		inputs.push({ path, sha256: sha256.toLowerCase() });
	}
	const [first, ...rest] = inputs;
	if (!first) return bad("inputs が空");
	return {
		kind: "stamp",
		stamp: {
			v: 1,
			tool: typeof o.tool === "string" ? o.tool : "",
			inputs: [first, ...rest],
			built: typeof o.built === "string" ? o.built : "",
		},
	};
}
