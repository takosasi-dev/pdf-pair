// 設定と確認印の型・既定値・読み込みの補い(§9.4)。obsidian を import しない(テストで読むため。設定画面は settings-tab.ts)。
// 欠けた項目は既定値で埋める。schemaVersion が違う・形が壊れているときは既定値を返し、呼び手が上書きを止めて知らせる。
// 既定値に利用者固有の値(vault のフォルダ名)を入れない(INV-11)。

export interface Confirmation {
	md: string;          // vault からの相対パス(NFC)
	pdf: string;
	mdSha256: string;
	pdfSize: number;
	pdfSha256: string;
	at: string;          // ISO 8601。表示だけ
}

export interface Settings {
	schemaVersion: 1;
	excludeFolders: string[];
	pdfFolderNames: string[];
	scanOnStartup: boolean;
	debounceMs: number;
	maxPdfBytes: number;
	confirmations: Confirmation[];
}

export const DEFAULTS: Settings = {
	schemaVersion: 1,
	excludeFolders: [],
	pdfFolderNames: ["PDF"],
	scanOnStartup: true,             // 仮決め(NOTES の仮決め一覧)
	debounceMs: 1000,                // 仮決め
	maxPdfBytes: 20 * 1024 * 1024,   // 仮決め
	confirmations: [],
};

const HEX64 = /^[0-9a-f]{64}$/;

function isConfirmation(x: unknown): x is Confirmation {
	if (x === null || typeof x !== "object") return false;
	const c = x as Record<string, unknown>;
	return typeof c.md === "string" && typeof c.pdf === "string" && typeof c.at === "string"
		&& typeof c.mdSha256 === "string" && HEX64.test(c.mdSha256)
		&& typeof c.pdfSha256 === "string" && HEX64.test(c.pdfSha256)
		&& typeof c.pdfSize === "number" && Number.isFinite(c.pdfSize);
}

/** data.json の中身を Settings にする。problem があれば呼び手は data.json を上書きしない */
export function normalizeSettings(raw: unknown): { settings: Settings; problem: string | null } {
	const base: Settings = { ...DEFAULTS, excludeFolders: [], pdfFolderNames: [...DEFAULTS.pdfFolderNames], confirmations: [] };
	if (raw === null || raw === undefined) return { settings: base, problem: null };            // まだ保存していない
	if (typeof raw !== "object" || Array.isArray(raw)) return { settings: base, problem: "data.json の形が壊れています" };
	const r = raw as Record<string, unknown>;
	if (r.schemaVersion !== undefined && r.schemaVersion !== 1) {
		return { settings: base, problem: "data.json の schemaVersion が違います" };
	}
	const list = (v: unknown, fallback: string[]): string[] =>
		Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.trim() !== "") : fallback;
	const count = (v: unknown, fallback: number): number =>
		typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.floor(v) : fallback;
	return {
		settings: {
			schemaVersion: 1,
			excludeFolders: list(r.excludeFolders, base.excludeFolders),
			pdfFolderNames: list(r.pdfFolderNames, base.pdfFolderNames),
			scanOnStartup: typeof r.scanOnStartup === "boolean" ? r.scanOnStartup : base.scanOnStartup,
			debounceMs: count(r.debounceMs, base.debounceMs),
			maxPdfBytes: count(r.maxPdfBytes, base.maxPdfBytes),
			confirmations: Array.isArray(r.confirmations) ? r.confirmations.filter(isConfirmation) : [],
		},
		problem: null,
	};
}
