// 設定画面(getSettingDefinitions の宣言型。minAppVersion が 1.13.0 以上なので display() は書かない。D-16)。
// 末尾に確認印の件数(FR-13)と診断の行(FR-19。iPhone の値を画面で採るため)を出す。保存は plugin の saveData() だけ(INV-1)。
import { App, normalizePath, PluginSettingTab, type SettingDefinitionItem } from "obsidian";
import { orphanConfirmations } from "./confirm";
import { pdfJsVersion } from "./pdfmeta";
import type PdfPairPlugin from "./main";

const MB = 1024 * 1024;

export class PdfPairSettingTab extends PluginSettingTab {
	constructor(app: App, private readonly owner: PdfPairPlugin) {
		super(app, owner);
	}

	getSettingDefinitions(): SettingDefinitionItem[] {
		const p = this.owner;
		const confirmations = p.settings.confirmations;
		const orphans = p.fullScanned ? orphanConfirmations(confirmations, p.results).length : null;
		const d = p.diag;
		const ms = (n: number): string => `${Math.round(n)} ms`;
		return [
			{ type: "group", items: [
				{ name: "除外フォルダ", desc: "1行に1つ。vault からの相対パス。md か PDF のどちらかが配下にある組を出しません。",
					control: { type: "textarea", key: "excludeFolders", rows: 3 } },
				{ name: "PDF を入れるフォルダの名前", desc: "1行に1つ。PDF のパスからこの名前のフォルダを1段抜いた場所の、同名の md を組にします。",
					control: { type: "textarea", key: "pdfFolderNames", rows: 2 } },
				{ name: "起動時に全部の組を判定する", desc: "切ると、開いたノートの組だけをその場で判定し、全部は一覧を開いたときとコマンドのときに判定します。",
					control: { type: "toggle", key: "scanOnStartup" } },
				{ name: "変化をまとめて受ける時間(ミリ秒)", desc: "ファイルの変化がこの時間おさまってから判定し直します。",
					control: { type: "number", key: "debounceMs", min: 0, step: 100 } },
				{ name: "読む PDF の大きさの上限(MB)", desc: "これを超える PDF は読まずに「読めない(大きすぎ)」にします。",
					control: { type: "number", key: "maxPdfMb", min: 1, step: 1 } },
			] },
			{ type: "group", heading: "確認印", items: [
				{ name: "確認印の数", desc: `${confirmations.length} 件。どの組にも当たらない物: ${orphans === null ? "全部の組を判定すると分かります" : `${orphans} 件`}` },
				{ name: "どの組にも当たらない確認印をまとめて外す", desc: "md の名前を変えた後などに残った確認印を外します。",
					disabled: () => !orphans, action: () => void p.removeOrphanConfirmations().then(() => this.update()) },
			] },
			{ type: "group", heading: "診断", items: [
				{ name: "pdf.js の版", desc: pdfJsVersion() ?? "まだ読み込んでいません(PDF の組を1つ判定すると出ます)" },
				{ name: "最後に全部の組を判定したとき", desc: d
					? `${d.pairs} 組 / ${ms(d.totalMs)} / PDF 1本の最長 ${ms(d.maxPdfMs)} / md 1本のハッシュの最長 ${ms(d.maxMdHashMs)}`
					: "まだ判定していません" },
				{ name: "読めなかった組", desc: d ? `${d.unreadable} 件` : "—" },
				{ name: "形式外の印", desc: d ? `${d.malformed} 件` : "—" },
			] },
		];
	}

	/** 配列は1行に1つの文字にして見せ、大きさの上限は MB で見せる */
	getControlValue(key: string): unknown {
		const s = this.owner.settings;
		if (key === "excludeFolders" || key === "pdfFolderNames") return s[key].join("\n");
		if (key === "maxPdfMb") return Math.round(s.maxPdfBytes / MB);
		if (key === "scanOnStartup" || key === "debounceMs") return s[key];
		return undefined;
	}

	async setControlValue(key: string, value: unknown): Promise<void> {
		const s = this.owner.settings;
		const lines = (): string[] => String(value).split(/\r?\n/).map((x) => x.trim()).filter((x) => x !== "");
		const num = (fallback: number): number => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : fallback);
		if (key === "excludeFolders") s.excludeFolders = lines().map((x) => normalizePath(x));
		else if (key === "pdfFolderNames") s.pdfFolderNames = lines();
		else if (key === "scanOnStartup") s.scanOnStartup = value === true;
		else if (key === "debounceMs") s.debounceMs = Math.floor(num(s.debounceMs));
		else if (key === "maxPdfMb") s.maxPdfBytes = Math.max(1, Math.floor(num(s.maxPdfBytes / MB))) * MB;
		else return;
		await this.owner.settingsChanged();
	}
}
