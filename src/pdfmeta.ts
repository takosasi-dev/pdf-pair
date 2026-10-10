// pdf.js を触るのはここだけ(D-4)。本体の pdf.js(loadPdfJs)で PDF の Info の Keywords を読み、文字列か例外を返す。
// loadPdfJs() は d.ts で any を返すので、使う分だけの狭い interface を書き、形を確かめてから呼ぶ。
// pdf.js を外から読み込まない(INV-3)。読むだけで、PDF は書き換えない。
import { loadPdfJs } from "obsidian";

interface PdfDocument {
	getMetadata(): Promise<{ info?: unknown }>;
}

interface PdfLoadingTask {
	promise: Promise<PdfDocument>;
	destroy(): Promise<void>;
}

interface PdfJs {
	version?: unknown;
	getDocument(source: { data: Uint8Array }): PdfLoadingTask;
}

let version: string | null = null;

async function load(): Promise<PdfJs> {
	const lib: unknown = await loadPdfJs();
	if (lib === null || typeof lib !== "object" || typeof (lib as { getDocument?: unknown }).getDocument !== "function") {
		throw new Error("pdf.js を読み込めない");
	}
	const pdfjs = lib as PdfJs;
	version = typeof pdfjs.version === "string" ? pdfjs.version : "不明";
	return pdfjs;
}

/** PDF のバイト列から Info の Keywords を読む。無ければ空文字。壊れた PDF や暗号化された PDF は例外 */
export async function readKeywords(data: ArrayBuffer): Promise<string> {
	const task = (await load()).getDocument({ data: new Uint8Array(data) });
	try {
		const { info } = await (await task.promise).getMetadata();
		const keywords = info !== null && typeof info === "object" ? (info as Record<string, unknown>).Keywords : undefined;
		return typeof keywords === "string" ? keywords : "";
	} finally {
		await task.destroy().catch(() => undefined);      // 文書を捨てる(後始末の失敗で元の例外を隠さない)
	}
}

/** 診断の行に出す pdf.js の版(FR-19)。まだ pdf.js を読み込んでいなければ null */
export function pdfJsVersion(): string | null {
	return version;
}
