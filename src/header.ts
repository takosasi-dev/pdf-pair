// 開いているビューのヘッダーに自分のアイコンを1つ付ける(FR-10・D-10)。md には組の状態、PDF には「元の md を開く」。
// 触るのは addAction が返した自分の要素だけ(INV-8)。removeAction が無いので、要素を覚えておいて自分で外す(§9.7)。
// 組のメニュー(一覧の行と共用)もここで作る。
import { FileView, getIconIds, Menu } from "obsidian";
import { STATE_LABEL, worstState, type State } from "./judge";
import { fileKey } from "./pairs";
import type { PairResult } from "./scan";
import type PdfPairPlugin from "./main";

export const HEADER_CLASS = "pdf-pair-header-action";

/** 状態ごとのアイコン名。本体に無い名前のときは circle にする(実機の getIconIds() で確かめる) */
export const STATE_ICON: Record<State, string> = {
	stale: "circle-alert", check: "circle-help", unreadable: "circle-x", unknown: "circle-dashed", match: "circle-check",
};

export function safeIcon(name: string): string {
	const ids = new Set(getIconIds());
	return ids.has(name) || ids.has("lucide-" + name) ? name : "circle";
}

/** 確認印を付けられる組: 印が無く、由来不明か要確認(FR-12) */
export function canConfirm(r: PairResult): boolean {
	return !r.hasStamp && (r.verdict.state === "unknown" || r.verdict.state === "check");
}

export function addPairMenuItems(menu: Menu, plugin: PdfPairPlugin, r: PairResult, withOpenPdf: boolean): void {
	if (withOpenPdf) menu.addItem((i) => i.setTitle("PDF を開く").setIcon(safeIcon("file")).onClick(() => void plugin.openPath(r.pdf)));
	if (canConfirm(r)) menu.addItem((i) => i.setTitle("確認済みにする").setIcon(safeIcon("check")).onClick(() => void plugin.confirm(r)));
	if (r.confirmed) menu.addItem((i) => i.setTitle("確認印を外す").setIcon(safeIcon("x")).onClick(() => void plugin.unconfirm(r)));
	menu.addItem((i) => i.setTitle("作り直しの依頼文をコピー").setIcon(safeIcon("copy"))
		.onClick(() => void plugin.copyRequest([r], STATE_LABEL[r.verdict.state])));
}

interface Wanted {
	key: string;        // これが同じなら付け直さない
	icon: string;
	tone: string;
	title: string;
	onClick: (evt: MouseEvent) => void;
}

export class HeaderActions {
	private readonly attached = new Map<FileView, { el: HTMLElement; key: string }>();

	constructor(private readonly plugin: PdfPairPlugin) {}

	/** 全部の leaf を回って、要るビューにだけアイコンをそろえる */
	refresh(): void {
		const seen = new Set<FileView>();
		this.plugin.app.workspace.iterateAllLeaves((leaf) => {
			const view = leaf.view;
			if (!(view instanceof FileView) || !view.file) return;
			seen.add(view);
			const want = this.wanted(view.file.path);
			const cur = this.attached.get(view);
			if (want && cur && cur.key === want.key && cur.el.isConnected) return;
			this.remove(view);
			if (!want) return;
			const el = view.addAction(safeIcon(want.icon), want.title, want.onClick);
			el.addClasses([HEADER_CLASS, "pdf-pair-tone-" + want.tone]);
			this.attached.set(view, { el, key: want.key });
		});
		for (const view of [...this.attached.keys()]) {
			if (!seen.has(view)) this.remove(view);
		}
	}

	/** プラグインを無効にしたとき。leaf は detach しない */
	detachAll(): void {
		for (const view of [...this.attached.keys()]) this.remove(view);
	}

	private remove(view: FileView): void {
		this.attached.get(view)?.el.remove();
		this.attached.delete(view);
	}

	private wanted(path: string): Wanted | null {
		const key = fileKey(path);
		const plugin = this.plugin;
		if (key.endsWith(".pdf")) {
			const r = plugin.results.find((x) => fileKey(x.pdf) === key);
			if (!r) return null;
			return { key: "pdf\n" + r.md, icon: "file-text", tone: "source", title: `元の md を開く: ${r.md}`,
				onClick: () => void plugin.openPath(r.md) };
		}
		const mine = plugin.results.filter((x) => fileKey(x.md) === key);
		const state = worstState(mine.map((x) => x.verdict.state));
		if (!state) return null;
		const title = mine.map((r) => `${STATE_LABEL[r.verdict.state]}: ${r.verdict.reason} — ${r.pdf}`).join(" / ");
		return {
			key: [state, title, ...mine.map((r) => `${r.hasStamp}${r.confirmed}`)].join("\n"),
			icon: STATE_ICON[state], tone: state, title,
			onClick: (evt) => {
				const menu = new Menu();
				for (const r of mine) {
					if (mine.length > 1) menu.addItem((i) => i.setTitle(r.pdf).setIsLabel(true));
					addPairMenuItems(menu, plugin, r, true);
				}
				menu.addSeparator();
				menu.addItem((i) => i.setTitle("一覧を開く").setIcon(safeIcon("list")).onClick(() => void plugin.openList()));
				menu.showAtMouseEvent(evt);
			},
		};
	}
}
