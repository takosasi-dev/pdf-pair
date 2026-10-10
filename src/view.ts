// 右サイドバーの一覧(FR-9・§9.7)。状態ごとの件数と、状態ごとに畳める組の一覧。行を押すと md、ボタンで PDF を開く。
// 要素は自分の contentEl の中に createEl で作るだけ(INV-6・INV-8)。データが変わったら plugin が render() を呼ぶ。
import { ItemView, Menu, setIcon, type WorkspaceLeaf } from "obsidian";
import { addPairMenuItems, safeIcon, STATE_ICON } from "./header";
import { STATE_LABEL, STATE_ORDER, type State } from "./judge";
import { formatMinute } from "./request";
import type { PairResult } from "./scan";
import type PdfPairPlugin from "./main";

export const LIST_VIEW = "pdf-pair-list";

export class PairListView extends ItemView {
	private readonly folded = new Map<State, boolean>();      // 開け閉めを描き直しても保つ

	constructor(leaf: WorkspaceLeaf, private readonly plugin: PdfPairPlugin) {
		super(leaf);
	}

	getViewType(): string { return LIST_VIEW; }
	getDisplayText(): string { return "PDF の組"; }
	getIcon(): string { return safeIcon("files"); }

	async onOpen(): Promise<void> {
		this.render();
		// 起動時の走査が OFF でも、一覧を開いたら全件を判定する(FR-16)
		this.app.workspace.onLayoutReady(() => {
			if (!this.plugin.fullScanned) void this.plugin.judgeNow("full");
		});
	}

	render(): void {
		const plugin = this.plugin;
		const root = this.contentEl;
		root.empty();
		root.addClass("pdf-pair-list");

		const head = root.createDiv({ cls: "pdf-pair-head" });
		const count = (s: State): number => plugin.results.filter((r) => r.verdict.state === s).length;
		head.createDiv({ cls: "pdf-pair-counts", text: STATE_ORDER.map((s) => `${STATE_LABEL[s]} ${count(s)}`).join(" / ") });
		head.createDiv({ cls: "pdf-pair-note", text: plugin.judgedAt
			? `最後の判定 ${formatMinute(plugin.judgedAt)}${plugin.fullScanned ? "" : "(開いたノートの組だけ)"}`
			: "まだ判定していません" });
		const buttons = head.createDiv({ cls: "pdf-pair-buttons" });
		buttons.createEl("button", { text: "判定し直す" }).addEventListener("click", () => void plugin.rescan());
		buttons.createEl("button", { text: "古い物の依頼文をコピー" }).addEventListener("click", () => void plugin.copyStaleRequest());

		if (plugin.judgedAt && !plugin.results.length) root.createDiv({ cls: "pdf-pair-note", text: "md と PDF の組がありません" });
		for (const state of STATE_ORDER) {
			const rows = plugin.results.filter((r) => r.verdict.state === state).sort((a, b) => a.md.localeCompare(b.md));
			if (!rows.length) continue;
			const group = root.createEl("details", { cls: `pdf-pair-group pdf-pair-tone-${state}` });
			group.open = !(this.folded.get(state) ?? state === "match");      // 「一致」は最初は畳んでおく
			group.addEventListener("toggle", () => this.folded.set(state, !group.open));
			const summary = group.createEl("summary");
			setIcon(summary.createSpan({ cls: "pdf-pair-icon" }), safeIcon(STATE_ICON[state]));
			summary.createSpan({ text: STATE_LABEL[state] });
			summary.createSpan({ cls: "pdf-pair-count", text: String(rows.length) });
			for (const r of rows) this.row(group, r);
		}
	}

	private row(parent: HTMLElement, r: PairResult): void {
		const plugin = this.plugin;
		const row = parent.createDiv({ cls: "pdf-pair-row" });
		const text = row.createDiv({ cls: "pdf-pair-row-text" });
		text.createDiv({ cls: "pdf-pair-name", text: r.md.slice(r.md.lastIndexOf("/") + 1) });
		text.createDiv({ cls: "pdf-pair-path", text: r.pdf });
		text.createDiv({ cls: "pdf-pair-reason",
			text: `${STATE_LABEL[r.verdict.state]}: ${r.verdict.reason}${r.twoCandidates ? " / 候補が2つ(同じフォルダの md を採った)" : ""}` });
		const menu = (evt: MouseEvent): void => {
			evt.preventDefault();
			evt.stopPropagation();
			const m = new Menu();
			addPairMenuItems(m, plugin, r, false);
			m.showAtMouseEvent(evt);
		};
		row.addEventListener("click", () => void plugin.openPath(r.md));
		row.addEventListener("contextmenu", menu);
		row.createEl("button", { cls: "pdf-pair-button", text: "PDF" }).addEventListener("click", (evt) => {
			evt.stopPropagation();
			void plugin.openPath(r.pdf);
		});
		row.createEl("button", { cls: "pdf-pair-button", text: "…", attr: { "aria-label": "この組のメニュー" } }).addEventListener("click", menu);
	}
}
