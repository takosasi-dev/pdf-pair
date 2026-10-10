// PDF Pair の入口: 設定・一覧のビュー・コマンド・ヘッダーのアイコン・変化への追従(FR-11・FR-15・FR-16)。
// vault のファイルは読むだけ。書くのは saveData() の自分の data.json(設定と確認印)だけ(INV-1)。
// イベントは onLayoutReady の中で登録する(起動直後の create の洪水を受けない)。
import { debounce, FileView, Notice, Plugin, type Debouncer } from "obsidian";
import { Cache } from "./cache";
import { isoLocal, orphanConfirmations, withConfirmation, withoutConfirmation } from "./confirm";
import { HeaderActions } from "./header";
import { STATE_LABEL } from "./judge";
import { fileKey, type Candidate } from "./pairs";
import { readKeywords } from "./pdfmeta";
import { rebuildRequest } from "./request";
import { currentHashes, scanPairs, vaultIo, type Diagnostics, type PairResult, type ScanIo } from "./scan";
import { normalizeSettings, type Settings } from "./settings";
import { PdfPairSettingTab } from "./settings-tab";
import { LIST_VIEW, PairListView } from "./view";

type Mode = "full" | "follow";      // 全部の組 / 今見ている範囲だけ

export default class PdfPairPlugin extends Plugin {
	settings!: Settings;
	results: PairResult[] = [];
	diag: Diagnostics | null = null;        // 最後に全部の組を判定したときの値(FR-19)
	judgedAt: Date | null = null;
	fullScanned = false;
	private locked: string | null = null;   // data.json が読めなかった理由。あるあいだは上書きしない(§9.4)
	private readonly cache = new Cache();
	private io!: ScanIo;
	private header!: HeaderActions;
	private follow: Debouncer<[], void> | null = null;
	private running = false;
	private pending: Mode | null = null;
	private unloaded = false;
	private readonly seenOpen = new Set<string>();      // 開いたことのある md・PDF(起動時の走査が OFF のときの範囲)

	async onload(): Promise<void> {
		await this.loadSettings();
		this.io = vaultIo(this.app.vault, readKeywords, this.cache);
		this.header = new HeaderActions(this);
		this.makeDebouncer();
		this.registerView(LIST_VIEW, (leaf) => new PairListView(leaf, this));
		this.addSettingTab(new PdfPairSettingTab(this.app, this));
		this.addCommand({ id: "open-list", name: "PDF の組の一覧を開く", callback: () => void this.openList() });
		this.addCommand({ id: "rescan", name: "PDF の組を判定し直す", callback: () => void this.rescan() });
		this.addCommand({ id: "copy-rebuild-request", name: "古い PDF の作り直しの依頼文をコピー", callback: () => void this.copyStaleRequest() });

		this.app.workspace.onLayoutReady(() => {
			const changed = (): void => { this.follow?.(); };
			this.registerEvent(this.app.vault.on("create", changed));
			this.registerEvent(this.app.vault.on("modify", changed));
			this.registerEvent(this.app.vault.on("delete", changed));
			this.registerEvent(this.app.vault.on("rename", changed));
			const layout = (): void => this.onLayout();
			this.registerEvent(this.app.workspace.on("file-open", layout));
			this.registerEvent(this.app.workspace.on("active-leaf-change", layout));
			this.registerEvent(this.app.workspace.on("layout-change", layout));
			if (this.settings.scanOnStartup) void this.judgeNow("full");
			else this.onLayout();
		});
	}

	onunload(): void {
		this.unloaded = true;
		this.follow?.cancel();
		this.header?.detachAll();      // addAction の要素は自分で外す。leaf は detach しない
	}

	/** 変化を間引いて受ける(D-12)。続くあいだは待ち、おさまってから1回だけ判定する */
	private makeDebouncer(): void {
		this.follow?.cancel();
		this.follow = debounce(() => void this.judgeNow("follow"), this.settings.debounceMs, true);
	}

	/** タブの切り替えなど。アイコンをそろえ、起動時の走査が OFF なら開いた md・PDF の組だけを判定する(FR-16) */
	private onLayout(): void {
		this.header.refresh();
		if (this.fullScanned) return;
		let fresh = false;
		this.app.workspace.iterateAllLeaves((leaf) => {
			if (!(leaf.view instanceof FileView) || !leaf.view.file) return;
			const key = fileKey(leaf.view.file.path);
			if (!this.seenOpen.has(key)) {
				this.seenOpen.add(key);
				fresh = true;
			}
		});
		if (fresh) void this.judgeNow("follow");
	}

	/** 判定する。判定中に来た分は、終わった後に1回だけやり直す(§10) */
	async judgeNow(mode: Mode): Promise<void> {
		if (this.running) {
			this.pending = mode === "full" ? "full" : this.pending ?? "follow";
			return;
		}
		this.running = true;
		try {
			if (mode === "full") this.fullScanned = true;
			// ponytail: 範囲の組を毎回ぜんぶ判定し直す。読み直しは cache が止めるので、読むのは変わったファイルだけ。組が数千になったら変わったパスで絞る
			const only = this.fullScanned ? undefined
				: (c: Candidate): boolean => this.seenOpen.has(fileKey(c.pdf)) || this.seenOpen.has(fileKey(c.md));
			const out = await scanPairs(this.io, this.settings, only);
			this.results = out.results;
			this.judgedAt = new Date();
			if (mode === "full") this.diag = out.diag;
		} catch (e) {
			console.error("PDF Pair: 判定に失敗しました", e);
		} finally {
			this.running = false;
		}
		if (this.unloaded) return;      // 判定の途中で無効にされた。アイコンを付け直さない
		this.header.refresh();
		for (const leaf of this.app.workspace.getLeavesOfType(LIST_VIEW)) {
			if (leaf.view instanceof PairListView) leaf.view.render();
		}
		const next = this.pending;
		this.pending = null;
		if (next) await this.judgeNow(next);
	}

	/** コマンドと一覧のボタン。控えを捨てて、全部の組を読み直す */
	async rescan(): Promise<void> {
		this.cache.clear();
		await this.judgeNow("full");
		const stale = this.results.filter((r) => r.verdict.state === "stale").length;
		this.notify(`${this.results.length} 組を判定しました(${STATE_LABEL.stale} ${stale} 件)`);
	}

	async openList(): Promise<void> {
		await this.app.workspace.ensureSideLeaf(LIST_VIEW, "right", { active: true, reveal: true });
	}

	async openPath(path: string): Promise<void> {
		const file = this.app.vault.getFileByPath(path);
		if (!file) {
			this.notify(`見つかりません: ${path}`);
			return;
		}
		await this.app.workspace.getLeaf(false).openFile(file);
	}

	/** 作り直しの依頼文をクリップボードに入れる(FR-14)。押したときだけ呼ばれる */
	async copyRequest(items: PairResult[], label: string): Promise<void> {
		if (!items.length) {
			this.notify(`「${label}」の組はありません`);
			return;
		}
		const text = rebuildRequest(items.map((r) => ({ md: r.md, pdf: r.pdf, reason: r.verdict.reason })), this.judgedAt ?? new Date(), label);
		try {
			await navigator.clipboard.writeText(text);
			this.notify(`依頼文をコピーしました(${items.length} 件)`);
		} catch {
			this.notify("クリップボードに書けませんでした");
		}
	}

	async copyStaleRequest(): Promise<void> {
		if (!this.fullScanned) await this.judgeNow("full");
		await this.copyRequest(this.results.filter((r) => r.verdict.state === "stale"), STATE_LABEL.stale);
	}

	/** 確認済みにする(FR-12): 今の md のハッシュ・PDF のサイズとハッシュ・日時を data.json に残す */
	async confirm(r: PairResult): Promise<void> {
		try {
			const now = await currentHashes(this.io, r);
			this.settings.confirmations = withConfirmation(this.settings.confirmations, { md: r.md, pdf: r.pdf, ...now, at: isoLocal(new Date()) });
		} catch (e) {
			this.notify(`確認済みにできません(${e instanceof Error ? e.message : String(e)})`);
			return;
		}
		await this.saveSettings();
		await this.judgeNow("follow");
	}

	async unconfirm(r: PairResult): Promise<void> {
		this.settings.confirmations = withoutConfirmation(this.settings.confirmations, r);
		await this.saveSettings();
		await this.judgeNow("follow");
	}

	/** どの組にも当たらない確認印をまとめて外す(FR-13)。全部の組を判定した後だけ */
	async removeOrphanConfirmations(): Promise<void> {
		if (!this.fullScanned) return;
		const orphans = orphanConfirmations(this.settings.confirmations, this.results);
		this.settings.confirmations = this.settings.confirmations.filter((c) => !orphans.includes(c));
		await this.saveSettings();
		this.notify(`確認印を ${orphans.length} 件外しました`);
	}

	/** 設定画面で値が変わった。保存して、新しい決まりで判定し直す */
	async settingsChanged(): Promise<void> {
		await this.saveSettings();
		this.makeDebouncer();
		this.follow?.();
	}

	private notify(text: string, ms?: number): void {
		new Notice(`PDF Pair: ${text}`, ms);
	}

	private async loadSettings(): Promise<void> {
		let raw: unknown = null;
		let problem: string | null = null;
		try {
			raw = await this.loadData();
		} catch {
			problem = "data.json を読めません";
		}
		const loaded = normalizeSettings(raw);
		this.settings = loaded.settings;
		this.locked = problem ?? loaded.problem;
		if (this.locked) this.notify(`${this.locked}。既定値で動かします(data.json は上書きしません)`, 10000);
	}

	private async saveSettings(): Promise<void> {
		if (this.locked) {
			this.notify(`${this.locked}。設定と確認印は保存しません(data.json を直すか消してから読み込み直してください)`, 10000);
			return;
		}
		await this.saveData(this.settings);
	}
}
