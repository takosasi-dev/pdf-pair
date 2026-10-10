// vault を読んで組ごとの材料をそろえ、judge に渡す(FR-5・FR-7・FR-17)。Vault API で読むのはここだけで、読むだけ(INV-1)。
// 1つの PDF・md・図が読めなくても、その組を「読めない」にして他の組は続ける(INV-7)。
// 読み取りと pdf.js は引数で受けるので、テストでは合成の物に差し替えられる(obsidian は型だけを import する)。
import type { Vault } from "obsidian";
import { Cache, versionOf } from "./cache";
import { findConfirmation } from "./confirm";
import { judge, type ImageFact, type Verdict } from "./judge";
import { fileKey, findCandidates, isExcluded, type Candidate, type PairRules } from "./pairs";
import { resolveRel } from "./relpath";
import type { Confirmation } from "./settings";
import { sha256 } from "./sha256";
import { parseStamp } from "./stamp";

export interface FileEntry {
	path: string;
	size: number;
	version: string;     // cache.ts の versionOf()
}

export interface ScanIo {
	files(): FileEntry[];
	read(path: string): Promise<ArrayBuffer>;
	keywords(data: ArrayBuffer): Promise<string>;     // pdfmeta.ts。例外は「読めない」になる
	cache: Cache;
}

export interface ScanOptions extends PairRules {
	maxPdfBytes: number;
	confirmations: Confirmation[];
}

export interface PairResult {
	md: string;
	pdf: string;
	twoCandidates: boolean;       // 同じフォルダと PDF フォルダを抜いた場所の両方に md があった
	hasStamp: boolean;            // 正しい形の印がある
	confirmed: boolean;           // この組の確認印がある
	verdict: Verdict;
}

/** 設定画面の診断の行に出す値(FR-19) */
export interface Diagnostics {
	pairs: number;
	totalMs: number;
	maxPdfMs: number;
	maxMdHashMs: number;
	unreadable: number;
	malformed: number;
}

export function vaultIo(vault: Vault, keywords: ScanIo["keywords"], cache: Cache): ScanIo {
	return {
		files: () => vault.getFiles().map((f) => ({ path: f.path, size: f.stat.size, version: versionOf(f.stat) })),
		read: async (path) => {
			const file = vault.getFileByPath(path);
			if (!file) throw new Error("ファイルが無い");
			return vault.readBinary(file);
		},
		keywords,
		cache,
	};
}

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** 組の候補を判定する。only を渡すと、その候補だけを見る(起動時の走査が OFF のとき) */
export async function scanPairs(io: ScanIo, opts: ScanOptions, only?: (c: Candidate) => boolean):
Promise<{ results: PairResult[]; diag: Diagnostics }> {
	const started = performance.now();
	const files = io.files();
	const byKey = new Map(files.map((f) => [fileKey(f.path), f]));
	const diag: Diagnostics = { pairs: 0, totalMs: 0, maxPdfMs: 0, maxMdHashMs: 0, unreadable: 0, malformed: 0 };

	const read = async (path: string): Promise<ArrayBuffer> => {
		try {
			return await io.read(path);
		} catch {
			throw new Error(`読めない: ${path}`);
		}
	};
	const hashOf = (f: FileEntry, isMd: boolean): Promise<string> => io.cache.get("sha256", f.path, f.version, async () => {
		const data = new Uint8Array(await read(f.path));
		const t = performance.now();
		const hex = sha256(data);
		if (isMd) diag.maxMdHashMs = Math.max(diag.maxMdHashMs, performance.now() - t);
		return hex;
	});
	const keywordsOf = (f: FileEntry): Promise<string> => io.cache.get("keywords", f.path, f.version, async () => {
		const data = await read(f.path);
		const t = performance.now();
		try {
			return await io.keywords(data);
		} catch (e) {
			throw new Error(`pdf.js: ${message(e)}`);
		} finally {
			diag.maxPdfMs = Math.max(diag.maxPdfMs, performance.now() - t);
		}
	});

	const judgeOne = async (c: Candidate): Promise<PairResult | null> => {
		const pair = { md: c.md, pdf: c.pdf, twoCandidates: c.twoCandidates, hasStamp: false, confirmed: false };
		try {
			const pdf = byKey.get(fileKey(c.pdf));
			if (!pdf) throw new Error(`読めない: ${c.pdf}`);
			if (pdf.size > opts.maxPdfBytes) throw new Error("大きすぎ");
			const parsed = parseStamp(await keywordsOf(pdf));
			if (parsed.kind === "malformed") diag.malformed++;
			const stamp = parsed.kind === "stamp" ? parsed.stamp : null;
			pair.hasStamp = stamp !== null;

			// D-7 の (1): 印の inputs[0] が指す md があれば、名前の規則よりそれを採る
			let stampMd: { path: string; found: boolean } | null = null;
			if (stamp) {
				const rel = resolveRel(c.pdf, stamp.inputs[0].path);
				const hit = rel === null ? undefined : byKey.get(fileKey(rel));
				stampMd = { path: rel ?? stamp.inputs[0].path, found: hit !== undefined };
				if (hit) pair.md = hit.path;
			}
			if (isExcluded(pair.md, opts.excludeFolders)) return null;
			const confirmation = findConfirmation(opts.confirmations, pair);      // 印があれば判定には使わない(外せるように有無だけ持つ)
			pair.confirmed = confirmation !== null;

			let mdSha: string | null = null;
			if (!stamp || stampMd?.found) {
				const md = byKey.get(fileKey(pair.md));
				if (!md) throw new Error(`読めない: ${pair.md}`);
				mdSha = await hashOf(md, true);
			}
			const images: ImageFact[] = [];
			if (stamp && mdSha === stamp.inputs[0].sha256) {            // md が変わっていれば図は読まない(どちらにせよ「古い」)
				for (const input of stamp.inputs.slice(1)) {
					const rel = resolveRel(c.pdf, input.path);
					const hit = rel === null ? undefined : byKey.get(fileKey(rel));
					images.push({ path: hit?.path ?? rel ?? input.path, expected: input.sha256, actual: hit ? await hashOf(hit, false) : null });
				}
			}
			// PDF の SHA-256 は、確認印があって md もサイズも同じときだけ計算する(§9.5)
			const pdfSha = !stamp && confirmation && confirmation.mdSha256 === mdSha && confirmation.pdfSize === pdf.size
				? await hashOf(pdf, false) : null;
			return { ...pair, verdict: judge({ error: null, stamp, stampMd, mdSha, images, confirmation, pdfSize: pdf.size, pdfSha }) };
		} catch (e) {
			return { ...pair, verdict: judge({ error: message(e), stamp: null, stampMd: null, mdSha: null, images: [],
				confirmation: null, pdfSize: 0, pdfSha: null }) };
		}
	};

	const results: PairResult[] = [];
	for (const c of findCandidates(files.map((f) => f.path), opts)) {
		if (only && !only(c)) continue;
		const r = await judgeOne(c);      // 1本ずつ読む(PDF を同時にいくつもメモリに載せない)
		if (r) results.push(r);
	}
	diag.pairs = results.length;
	diag.unreadable = results.filter((r) => r.verdict.state === "unreadable").length;
	diag.totalMs = performance.now() - started;
	return { results, diag };
}

/** 確認印に残す今の値(FR-12)。md と PDF を読んでハッシュを取る */
export async function currentHashes(io: ScanIo, pair: { md: string; pdf: string }):
Promise<{ mdSha256: string; pdfSize: number; pdfSha256: string }> {
	const byKey = new Map(io.files().map((f) => [fileKey(f.path), f]));
	const md = byKey.get(fileKey(pair.md)), pdf = byKey.get(fileKey(pair.pdf));
	if (!md || !pdf) throw new Error("md か PDF が見つからない");
	const hash = (f: FileEntry): Promise<string> =>
		io.cache.get("sha256", f.path, f.version, async () => sha256(new Uint8Array(await io.read(f.path))));
	return { mdSha256: await hash(md), pdfSize: pdf.size, pdfSha256: await hash(pdf) };
}
