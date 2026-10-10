// main.ts・header.ts・view.ts・settings-tab.ts・pdfmeta.ts のつなぎを、偽の obsidian で通しで確かめる。
// obsidian は型だけのパッケージでテストから読めないので、src/main.ts を esbuild で束ね、require("obsidian") に d.ts の形の代役を渡す。
// AC-14・AC-17・AC-18・AC-19 の論理の部分。実機での確かめ(本物の画面・pdf.js・iPhone)は NOTES.md の「実機で確かめること」。
import { setImmediate as tick } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { runInThisContext } from "node:vm";
import { build } from "esbuild";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { sha256 } from "../src/sha256";
import { STAMP_PREFIX } from "../src/stamp";

const enc = new TextEncoder(), dec = new TextDecoder();
const hash = (text: string): string => sha256(enc.encode(text));
const stampOf = (md: string, text: string): string =>
	STAMP_PREFIX + JSON.stringify({ v: 1, tool: "ja-pdf-build", inputs: [{ path: md, sha256: hash(text) }], built: "2026-09-26T15:00:00+09:00" });

// ---- 偽の DOM(createEl 系と addEventListener だけ) ----

class FakeEvent {
	stopped = false;
	stopPropagation(): void { this.stopped = true; }
	preventDefault(): void {}
}
type Listener = (evt: FakeEvent) => unknown;
interface ElOptions { cls?: string; text?: string; attr?: Record<string, string>; }

class FakeEl {
	children: FakeEl[] = [];
	classes = new Set<string>();
	text = "";
	attrs: Record<string, string> = {};
	parent: FakeEl | null = null;
	open = false;
	private readonly listeners = new Map<string, Listener[]>();

	constructor(readonly tag = "div") {}

	private add(tag: string, o: ElOptions = {}): FakeEl {
		const el = new FakeEl(tag);
		for (const c of (o.cls ?? "").split(" ").filter((x) => x !== "")) el.classes.add(c);
		el.text = o.text ?? "";
		Object.assign(el.attrs, o.attr);
		el.parent = this;
		this.children.push(el);
		return el;
	}
	createEl(tag: string, o?: ElOptions): FakeEl { return this.add(tag, o); }
	createDiv(o?: ElOptions): FakeEl { return this.add("div", o); }
	createSpan(o?: ElOptions): FakeEl { return this.add("span", o); }
	empty(): void {
		for (const c of this.children) c.parent = null;
		this.children = [];
	}
	addClass(c: string): void { this.classes.add(c); }
	addClasses(cs: string[]): void { for (const c of cs) this.classes.add(c); }
	addEventListener(type: string, fn: Listener): void { this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]); }
	remove(): void {
		if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this);
		this.parent = null;
	}
	get isConnected(): boolean { return this.parent !== null; }

	/** イベントを起こす。stopPropagation されなければ親にも伝える */
	fire(type: string, evt = new FakeEvent()): FakeEvent {
		for (const fn of this.listeners.get(type) ?? []) fn(evt);
		if (!evt.stopped) this.parent?.fire(type, evt);
		return evt;
	}
	all(): FakeEl[] { return [this, ...this.children.flatMap((c) => c.all())]; }
	find(cls: string): FakeEl[] { return this.all().filter((e) => e.classes.has(cls)); }
	withText(text: string): FakeEl {
		const el = this.all().find((e) => e.text === text);
		if (!el) throw new Error(`「${text}」の要素が無い`);
		return el;
	}
}

// ---- 偽の obsidian ----

class FakeFile {
	readonly stat: { size: number; mtime: number; ctime: number };
	constructor(readonly path: string, readonly data: Uint8Array, mtime: number) {
		this.stat = { size: data.length, mtime, ctime: 0 };
	}
}

class FakeMenuItem {
	title = "";
	label = false;
	run: () => unknown = () => undefined;
	setTitle(t: string): this { this.title = t; return this; }
	setIcon(): this { return this; }
	setIsLabel(b: boolean): this { this.label = b; return this; }
	onClick(cb: () => unknown): this { this.run = cb; return this; }
}
class FakeMenu {
	static last: FakeMenu | null = null;
	items: FakeMenuItem[] = [];
	addItem(cb: (item: FakeMenuItem) => unknown): this {
		const item = new FakeMenuItem();
		cb(item);
		this.items.push(item);
		return this;
	}
	addSeparator(): this { return this; }
	showAtMouseEvent(): this { FakeMenu.last = this; return this; }
	titles(): string[] { return this.items.map((i) => i.title); }
	async pick(title: string): Promise<void> {
		const item = this.items.find((i) => i.title === title);
		if (!item) throw new Error(`メニューに「${title}」が無い: ${this.titles().join(" / ")}`);
		await item.run();
		await settle();
	}
}

class FakeFileView {
	file: FakeFile | null = null;
	readonly actionsEl = new FakeEl();
	addAction(icon: string, title: string, cb: Listener): FakeEl {
		const el = this.actionsEl.createEl("a", { attr: { icon, title } });
		el.addEventListener("click", cb);
		return el;
	}
}

interface FakeLeaf { app: unknown; view: unknown; }

class FakeItemView {
	readonly app: unknown;
	readonly contentEl = new FakeEl();
	constructor(readonly leaf: FakeLeaf) { this.app = leaf.app; }
	getViewType(): string { return ""; }
	async onOpen(): Promise<void> {}
}

const notices: string[] = [];
const ICONS = ["circle", "circle-alert", "circle-help", "circle-x", "circle-dashed", "circle-check", "file-text", "files", "file", "check", "x", "copy", "list"];

class FakePlugin {
	stored: unknown = null;                 // data.json の中身
	loadFails = false;
	saved: unknown[] = [];
	commands: { id: string; name: string; hotkeys?: unknown; callback: () => unknown }[] = [];
	tabs: unknown[] = [];
	constructor(readonly app: World["app"]) {}
	async loadData(): Promise<unknown> {
		if (this.loadFails) throw new SyntaxError("Unexpected token");
		return this.stored === null ? null : JSON.parse(JSON.stringify(this.stored)) as unknown;
	}
	async saveData(data: unknown): Promise<void> {
		this.stored = JSON.parse(JSON.stringify(data)) as unknown;
		this.saved.push(this.stored);
	}
	addCommand(c: FakePlugin["commands"][number]): void { this.commands.push(c); }
	registerView(type: string, factory: (leaf: FakeLeaf) => FakeItemView): void { this.app.factories.set(type, factory); }
	addSettingTab(tab: unknown): void { this.tabs.push(tab); }
	private readonly refs: { off: () => void }[] = [];
	registerEvent(ref: { off: () => void }): void { this.refs.push(ref); }
	onunload(): void {}
	/** 本体が無効にするときと同じく、onunload の後に登録したイベントを外す */
	unload(): void {
		this.onunload();
		for (const ref of this.refs) ref.off();
	}
}

const fakeObsidian = {
	Plugin: FakePlugin,
	FileView: FakeFileView,
	ItemView: FakeItemView,
	Menu: FakeMenu,
	Notice: class { constructor(message: string) { notices.push(message); } },
	PluginSettingTab: class {
		updates = 0;
		constructor(readonly app: unknown, readonly plugin: unknown) {}
		update(): void { this.updates++; }
	},
	debounce: (cb: () => void) => Object.assign(() => { cb(); }, { cancel: () => undefined }),      // 待たずにすぐ呼ぶ
	getIconIds: () => ICONS.map((i) => "lucide-" + i),
	setIcon: (el: FakeEl, icon: string) => { el.attrs.icon = icon; },
	normalizePath: (p: string) => p.split("/").filter((s) => s !== "").join("/"),
	loadPdfJs: async () => ({
		version: "9.9.9",
		getDocument: (source: { data: Uint8Array }) => {
			const text = dec.decode(source.data);
			return {
				promise: text.startsWith("BROKEN") ? Promise.reject(new Error("Invalid PDF structure"))
					: Promise.resolve({ getMetadata: async () => ({ info: { Keywords: text, Producer: "fake" } }) }),
				destroy: async () => undefined,
			};
		},
	}),
};

type PluginClass = (typeof import("../src/main"))["default"];
const bundle = await build({ entryPoints: [fileURLToPath(new URL("../src/main.ts", import.meta.url))], bundle: true,
	external: ["obsidian"], format: "cjs", target: "es2021", write: false, logLevel: "silent" });
const mod = { exports: {} as { default?: PluginClass } };
const wrapper = runInThisContext(`(function (module, exports, require) {${bundle.outputFiles[0]?.text ?? ""}\n})`) as
	(module: typeof mod, exports: typeof mod.exports, require: (id: string) => unknown) => void;
wrapper(mod, mod.exports, (id) => {
	if (id !== "obsidian") throw new Error(`外の部品を読もうとした: ${id}`);
	return fakeObsidian;
});
const PdfPairPlugin = mod.exports.default as PluginClass;
const HEADER_CLASS = "pdf-pair-header-action";      // §9.7 の <id>-header-action
const LIST_VIEW = "pdf-pair-list";                  // §9.7 の <id>-list
type Tab = InstanceType<(typeof import("../src/settings-tab"))["PdfPairSettingTab"]>;
type Plugin = InstanceType<PluginClass> & Pick<FakePlugin, "stored" | "saved" | "commands" | "tabs" | "loadFails">;

/** 判定(読み取りはメモリの中だけ)が終わるまで待つ */
async function settle(): Promise<void> {
	for (let i = 0; i < 5; i++) await tick();
}

class World {
	readonly files = new Map<string, FakeFile>();
	readonly leaves: FakeLeaf[] = [];
	readonly opened: string[] = [];
	readonly factories = new Map<string, (leaf: FakeLeaf) => FakeItemView>();
	private readonly handlers = new Map<string, (() => void)[]>();
	private clock = 0;
	readonly app = {
		factories: this.factories,
		vault: {
			getFiles: () => [...this.files.values()],
			getFileByPath: (path: string) => this.files.get(path) ?? null,
			readBinary: async (f: FakeFile) => f.data.slice().buffer,
			on: (event: string, h: () => void) => this.on("vault:" + event, h),
		},
		workspace: {
			onLayoutReady: (cb: () => void) => cb(),
			on: (event: string, h: () => void) => this.on("ws:" + event, h),
			iterateAllLeaves: (cb: (leaf: FakeLeaf) => void) => this.leaves.forEach(cb),
			getLeavesOfType: (type: string) => this.leaves.filter((l) => l.view instanceof FakeItemView && l.view.getViewType() === type),
			getLeaf: () => ({ openFile: async (f: FakeFile) => { this.opened.push(f.path); } }),
			ensureSideLeaf: async (type: string) => {
				const leaf: FakeLeaf = { app: this.app, view: null };
				const view = this.factories.get(type)?.(leaf);
				if (!view) throw new Error(`ビュー ${type} が登録されていない`);
				leaf.view = view;
				this.leaves.push(leaf);
				await view.onOpen();
				return leaf;
			},
		},
	};

	private on(key: string, h: () => void): { off: () => void } {
		this.handlers.set(key, [...(this.handlers.get(key) ?? []), h]);
		return { off: () => this.handlers.set(key, (this.handlers.get(key) ?? []).filter((x) => x !== h)) };
	}
	private fire(key: string): void { for (const h of this.handlers.get(key) ?? []) h(); }

	/** ファイルを作るか書き換える(create か modify が飛ぶ) */
	put(path: string, text: string): this {
		const existed = this.files.has(path);
		this.files.set(path, new FakeFile(path, enc.encode(text), ++this.clock));
		this.fire(existed ? "vault:modify" : "vault:create");
		return this;
	}
	/** 新しいタブで開く */
	openTab(path: string): FakeFileView {
		const view = new FakeFileView();
		this.leaves.push({ app: this.app, view });
		this.show(view, path);
		return view;
	}
	/** 同じタブで別のファイルに切り替える */
	show(view: FakeFileView, path: string): void {
		view.file = this.files.get(path) ?? null;
		this.fire("ws:file-open");
	}
	listEl(): FakeEl {
		const leaf = this.app.workspace.getLeavesOfType(LIST_VIEW)[0];
		if (!(leaf?.view instanceof FakeItemView)) throw new Error("一覧が開いていない");
		return leaf.view.contentEl;
	}
}

function sampleWorld(): World {
	return new World()
		.put("A/ok.md", "ok").put("A/ok.pdf", stampOf("ok.md", "ok"))
		.put("A/old.md", "new text").put("A/PDF/old.pdf", stampOf("../old.md", "old text"))
		.put("A/plain.md", "plain").put("A/plain.pdf", "")
		.put("A/none.md", "no pdf");
}

async function start(w: World, data: unknown = null, loadFails = false): Promise<Plugin> {
	const plugin = new PdfPairPlugin(w.app as never, undefined as never) as Plugin;
	plugin.stored = data;
	plugin.loadFails = loadFails;
	await plugin.onload();
	await settle();
	return plugin;
}

const states = (p: Plugin): Record<string, string> => Object.fromEntries(p.results.map((r) => [r.pdf, r.verdict.state]));
const actions = (v: FakeFileView): FakeEl[] => v.actionsEl.find(HEADER_CLASS);
const tone = (v: FakeFileView): string[] => actions(v).flatMap((a) => [...a.classes].filter((c) => c.startsWith("pdf-pair-tone-")));
const confirmationsIn = (data: unknown): unknown[] => (data as { confirmations: unknown[] }).confirmations;

let copied: string[] = [];
let clipboardFails = false;

beforeEach(() => {
	notices.length = 0;
	copied = [];
	clipboardFails = false;
	FakeMenu.last = null;
	vi.stubGlobal("navigator", { clipboard: { writeText: async (text: string) => {
		if (clipboardFails) throw new Error("NotAllowedError");
		copied.push(text);
	} } });
});

describe("起動とコマンド", () => {
	it("起動時に全部の組を判定する。コマンドは3つで、既定のホットキーは無い(FR-15・FR-16)", async () => {
		const p = await start(sampleWorld());
		expect(states(p)).toEqual({ "A/ok.pdf": "match", "A/PDF/old.pdf": "stale", "A/plain.pdf": "unknown" });
		expect(p.fullScanned).toBe(true);
		expect(p.diag).toMatchObject({ pairs: 3, unreadable: 0, malformed: 0 });
		expect(p.commands.map((c) => c.id)).toEqual(["open-list", "rescan", "copy-rebuild-request"]);
		expect(p.commands.every((c) => c.hotkeys === undefined)).toBe(true);
		expect(p.saved).toEqual([]);      // 読むだけ。設定を変えるまで data.json も書かない
	});

	it("pdf.js が読めない PDF は、その組だけ「読めない」(pdfmeta.ts を通る。INV-7)", async () => {
		const p = await start(sampleWorld().put("A/bad.md", "x").put("A/bad.pdf", "BROKEN"));
		expect(p.results.find((r) => r.pdf === "A/bad.pdf")?.verdict).toEqual({ state: "unreadable", reason: "pdf.js: Invalid PDF structure", basis: null });
		expect(states(p)["A/ok.pdf"]).toBe("match");
		expect(p.diag?.unreadable).toBe(1);
	});

	it("起動時の走査が OFF なら、開いた md の組だけを判定し、一覧を開くと全部を判定する(FR-16)", async () => {
		const w = sampleWorld();
		const p = await start(w, { schemaVersion: 1, scanOnStartup: false });
		expect(p.results).toEqual([]);
		expect(p.fullScanned).toBe(false);
		const view = w.openTab("A/old.md");
		await settle();
		expect(states(p)).toEqual({ "A/PDF/old.pdf": "stale" });
		expect(tone(view)).toEqual(["pdf-pair-tone-stale"]);
		await p.openList();
		await settle();
		expect(Object.keys(states(p)).sort()).toEqual(["A/PDF/old.pdf", "A/ok.pdf", "A/plain.pdf"]);
		expect(p.fullScanned).toBe(true);
	});
});

describe("ヘッダーのアイコン(FR-10・AC-17 の仕組み)", () => {
	it("組のある md に1つだけ付き、組の無い md では消え、10 回行き来しても1つを超えない", async () => {
		const w = sampleWorld();
		const p = await start(w);
		const view = w.openTab("A/ok.md");
		expect(actions(view)).toHaveLength(1);
		expect(tone(view)).toEqual(["pdf-pair-tone-match"]);
		expect(actions(view)[0]?.attrs).toEqual({ icon: "circle-check", title: "一致: 印 2026-09-26T15:00:00+09:00 — A/ok.pdf" });
		w.show(view, "A/none.md");
		expect(actions(view)).toHaveLength(0);
		for (let i = 0; i < 10; i++) {
			w.show(view, i % 2 ? "A/ok.md" : "A/old.md");
			expect(actions(view)).toHaveLength(1);
			expect(tone(view)).toEqual([i % 2 ? "pdf-pair-tone-match" : "pdf-pair-tone-stale"]);
		}
		expect(view.actionsEl.children).toHaveLength(1);      // 外した要素が残っていない
		void p.judgeNow("full");      // 判定の途中で無効にされても、アイコンを付け直さない
		p.unload();
		expect(actions(view)).toHaveLength(0);
		w.put("A/ok.md", "after unload");
		await settle();
		expect(actions(view)).toHaveLength(0);
	});

	it("押すとメニュー: PDF を開く / 確認済みにする(印が無い組だけ)/ 依頼文をコピー / 一覧を開く", async () => {
		const w = sampleWorld();
		await start(w);
		actions(w.openTab("A/plain.md"))[0]?.fire("click");
		expect(FakeMenu.last?.titles()).toEqual(["PDF を開く", "確認済みにする", "作り直しの依頼文をコピー", "一覧を開く"]);
		await FakeMenu.last?.pick("PDF を開く");
		expect(w.opened).toEqual(["A/plain.pdf"]);
		actions(w.openTab("A/old.md"))[0]?.fire("click");
		expect(FakeMenu.last?.titles()).toEqual(["PDF を開く", "作り直しの依頼文をコピー", "一覧を開く"]);
		await FakeMenu.last?.pick("作り直しの依頼文をコピー");
		expect(copied[0]?.split("\n")[1]).toBe("- A/old.md → A/PDF/old.pdf(md が変わった)");
		await FakeMenu.last?.pick("一覧を開く");
		expect(w.app.workspace.getLeavesOfType(LIST_VIEW)).toHaveLength(1);
	});

	it("PDF を開いているビューには「元の md を開く」が付く", async () => {
		const w = sampleWorld().put("A/lone.pdf", "");
		await start(w);
		const view = w.openTab("A/PDF/old.pdf");
		expect(actions(view).map((a) => a.attrs.title)).toEqual(["元の md を開く: A/old.md"]);
		actions(view)[0]?.fire("click");
		await settle();
		expect(w.opened).toEqual(["A/old.md"]);
		w.show(view, "A/lone.pdf");
		expect(actions(view)).toHaveLength(0);
	});

	it("1つの md に PDF が2つあれば、アイコンは1つで、悪い方の状態を出す", async () => {
		const w = sampleWorld().put("A/PDF/ok.pdf", stampOf("../ok.md", "older"));
		await start(w);
		const view = w.openTab("A/ok.md");
		expect(tone(view)).toEqual(["pdf-pair-tone-stale"]);
		actions(view)[0]?.fire("click");
		expect(FakeMenu.last?.items.filter((i) => i.label).map((i) => i.title)).toEqual(["A/ok.pdf", "A/PDF/ok.pdf"]);
	});
});

describe("変化への追従(FR-11・AC-14 の仕組み)", () => {
	it("md に1文字足すと「古い」、その1文字を消すと「一致」に戻る。アイコンも変わる", async () => {
		const w = sampleWorld();
		const p = await start(w);
		const view = w.openTab("A/ok.md");
		w.put("A/ok.md", "ok!");
		await settle();
		expect(states(p)["A/ok.pdf"]).toBe("stale");
		expect(tone(view)).toEqual(["pdf-pair-tone-stale"]);
		w.put("A/ok.md", "ok");
		await settle();
		expect(states(p)["A/ok.pdf"]).toBe("match");
		expect(tone(view)).toEqual(["pdf-pair-tone-match"]);
		expect(actions(view)).toHaveLength(1);
	});

	it("判定中に続けて来た変化は、終わった後にやり直して最後の中身で決まる(§10)", async () => {
		const w = sampleWorld();
		const p = await start(w);
		w.put("A/ok.md", "1").put("A/ok.md", "2").put("A/ok.md", "ok").put("A/new.md", "n").put("A/new.pdf", stampOf("new.md", "n"));
		await settle();
		expect(states(p)).toMatchObject({ "A/ok.pdf": "match", "A/new.pdf": "match" });
	});
});

describe("確認印(FR-12・FR-13・AC-18 の仕組み)", () => {
	it("確認済みにする → 一致(確認印)。読み込み直しても同じ。md を直すと古い。外すと由来不明。data.json は 1 件 → 1 件 → 0 件", async () => {
		const w = sampleWorld();
		let p = await start(w);
		const view = w.openTab("A/plain.md");
		actions(view)[0]?.fire("click");
		await FakeMenu.last?.pick("確認済みにする");
		expect(p.results.find((r) => r.pdf === "A/plain.pdf")?.verdict).toMatchObject({ state: "match", basis: "confirm" });
		expect(confirmationsIn(p.stored)).toEqual([{ md: "A/plain.md", pdf: "A/plain.pdf", mdSha256: hash("plain"), pdfSize: 0,
			pdfSha256: hash(""), at: expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d\d:\d\d$/) as unknown }]);
		expect(tone(view)).toEqual(["pdf-pair-tone-match"]);

		p.unload();
		p = await start(w, p.stored);      // Obsidian の再起動にあたる
		expect(states(p)["A/plain.pdf"]).toBe("match");
		expect(confirmationsIn(p.stored)).toHaveLength(1);

		w.put("A/plain.md", "plain!");
		await settle();
		expect(p.results.find((r) => r.pdf === "A/plain.pdf")?.verdict).toEqual({ state: "stale", reason: "確認の後に md が変わった", basis: null });
		expect(confirmationsIn(p.stored)).toHaveLength(1);

		actions(view)[0]?.fire("click");
		expect(FakeMenu.last?.titles()).toEqual(["PDF を開く", "確認印を外す", "作り直しの依頼文をコピー", "一覧を開く"]);
		await FakeMenu.last?.pick("確認印を外す");
		expect(states(p)["A/plain.pdf"]).toBe("unknown");
		expect(confirmationsIn(p.stored)).toEqual([]);
	});

	it("どの組にも当たらない確認印は、設定画面で数えて、まとめて外せる", async () => {
		const w = sampleWorld();
		const c = { mdSha256: hash("plain"), pdfSize: 0, pdfSha256: hash(""), at: "2026-09-26T21:00:00+09:00" };
		const p = await start(w, { schemaVersion: 1, confirmations: [{ md: "A/plain.md", pdf: "A/plain.pdf", ...c }, { md: "A/renamed.md", pdf: "A/plain.pdf", ...c }] });
		expect(states(p)["A/plain.pdf"]).toBe("match");
		const tab = p.tabs[0] as Tab;
		expect(rows(tab)["確認印の数"]).toBe("2 件。どの組にも当たらない物: 1 件");
		await p.removeOrphanConfirmations();
		expect(confirmationsIn(p.stored)).toEqual([{ md: "A/plain.md", pdf: "A/plain.pdf", ...c }]);
		expect(rows(tab)["確認印の数"]).toBe("1 件。どの組にも当たらない物: 0 件");
	});
});

describe("作り直しの依頼文(FR-14・AC-19 の仕組み)", () => {
	it("「古い」が2組あると、→ を含む行がちょうど2行", async () => {
		const w = sampleWorld().put("B/x.md", "x2").put("B/x.pdf", stampOf("x.md", "x1"));
		const p = await start(w);
		await p.commands.find((c) => c.id === "copy-rebuild-request")?.callback();
		await settle();
		expect(copied).toHaveLength(1);
		const lines = copied[0]?.split("\n") ?? [];
		expect(lines.filter((l) => l.includes("→"))).toEqual(["- A/old.md → A/PDF/old.pdf(md が変わった)", "- B/x.md → B/x.pdf(md が変わった)"]);
		expect(lines[0]).toMatch(/^次の PDF を、スキル ja-pdf-build で md から作り直してください\(PdfPair の判定 \d{4}-\d\d-\d\d \d\d:\d\d、古い 2 件\)。$/);
		expect(lines).toHaveLength(4);
	});

	it("古い組が無ければコピーしない。クリップボードに書けなければ知らせる(§10)", async () => {
		const p = await start(new World().put("A/ok.md", "ok").put("A/ok.pdf", stampOf("ok.md", "ok")));
		await p.copyStaleRequest();
		expect(copied).toEqual([]);
		expect(notices.at(-1)).toBe("PDF Pair: 「古い」の組はありません");
		clipboardFails = true;
		await p.copyRequest(p.results, "一致");
		expect(notices.at(-1)).toBe("PDF Pair: クリップボードに書けませんでした");
	});
});

describe("一覧(FR-9・§9.7)", () => {
	it("件数と、古い・要確認・読めない・由来不明・一致の順の組。行で md、ボタンで PDF を開く", async () => {
		const w = sampleWorld().put("A/bad.md", "x").put("A/bad.pdf", "BROKEN");
		const p = await start(w);
		await p.openList();
		await settle();
		const el = w.listEl();
		expect(el.find("pdf-pair-counts")[0]?.text).toBe("古い 1 / 要確認 0 / 読めない 1 / 由来不明 1 / 一致 1");
		expect(el.find("pdf-pair-group").map((g) => [...g.classes][1])).toEqual(
			["pdf-pair-tone-stale", "pdf-pair-tone-unreadable", "pdf-pair-tone-unknown", "pdf-pair-tone-match"]);
		expect(el.find("pdf-pair-group").map((g) => g.open)).toEqual([true, true, true, false]);      // 一致は畳んでおく
		const row = el.find("pdf-pair-row")[0];
		expect(row?.all().map((e) => e.text).filter((t) => t !== "")).toEqual(["old.md", "A/PDF/old.pdf", "古い: md が変わった", "PDF", "…"]);
		row?.fire("click");
		await settle();
		expect(w.opened).toEqual(["A/old.md"]);
		row?.withText("PDF").fire("click");
		await settle();
		expect(w.opened).toEqual(["A/old.md", "A/PDF/old.pdf"]);      // ボタンは行のクリックを起こさない
		row?.withText("…").fire("click");
		expect(FakeMenu.last?.titles()).toEqual(["作り直しの依頼文をコピー"]);
		expect(w.opened).toHaveLength(2);
	});

	it("変化があると描き直す。「判定し直す」で全部を読み直す", async () => {
		const w = sampleWorld();
		const p = await start(w);
		await p.openList();
		await settle();
		w.put("A/ok.md", "changed");
		await settle();
		expect(w.listEl().find("pdf-pair-counts")[0]?.text).toBe("古い 2 / 要確認 0 / 読めない 0 / 由来不明 1 / 一致 0");
		w.listEl().withText("判定し直す").fire("click");
		await settle();
		expect(notices.at(-1)).toBe("PDF Pair: 3 組を判定しました(古い 2 件)");
		w.listEl().withText("古い物の依頼文をコピー").fire("click");
		await settle();
		expect(copied).toHaveLength(1);
	});
});

/** 設定画面の「名前 → 説明」の表 */
function rows(tab: Tab): Record<string, string> {
	const out: Record<string, string> = {};
	for (const group of tab.getSettingDefinitions()) {
		if (!("items" in group)) continue;
		for (const item of group.items ?? []) {
			if ("name" in item && typeof item.desc === "string") out[item.name] = item.desc;
		}
	}
	return out;
}

describe("設定(§9.4・FR-18・FR-19)", () => {
	it("診断の行に pdf.js の版と走査の値が出る", async () => {
		const p = await start(sampleWorld().put("A/bad.md", "x").put("A/bad.pdf", STAMP_PREFIX + "{"));
		const r = rows(p.tabs[0] as Tab);
		expect(r["pdf.js の版"]).toBe("9.9.9");
		expect(r["最後に全部の組を判定したとき"]).toMatch(/^4 組 \/ \d+ ms \/ PDF 1本の最長 \d+ ms \/ md 1本のハッシュの最長 \d+ ms$/);
		expect(r["読めなかった組"]).toBe("0 件");
		expect(r["形式外の印"]).toBe("1 件");
	});

	it("除外フォルダを変えると保存して判定し直す。大きさの上限は MB で出し入れする", async () => {
		const w = sampleWorld().put("B/x.md", "x").put("B/x.pdf", "");
		const p = await start(w);
		const tab = p.tabs[0] as Tab;
		expect(tab.getControlValue("excludeFolders")).toBe("");
		expect(tab.getControlValue("pdfFolderNames")).toBe("PDF");
		await tab.setControlValue("excludeFolders", "/A/\n\n");
		await settle();
		expect(Object.keys(states(p))).toEqual(["B/x.pdf"]);
		expect(p.stored).toMatchObject({ schemaVersion: 1, excludeFolders: ["A"] });
		expect(tab.getControlValue("maxPdfMb")).toBe(20);
		await tab.setControlValue("maxPdfMb", 1);
		expect(p.settings.maxPdfBytes).toBe(1024 * 1024);
		await tab.setControlValue("scanOnStartup", false);
		await tab.setControlValue("debounceMs", 250.7);
		expect(p.stored).toMatchObject({ scanOnStartup: false, debounceMs: 250 });
	});

	it.each([
		["schemaVersion が違う", { schemaVersion: 2, confirmations: [] }, false, "data.json の schemaVersion が違います"],
		["data.json が読めない", null, true, "data.json を読めません"],
	])("%s ときは既定値で動かし、data.json を上書きしない(§9.4)", async (_name, data, loadFails, reason) => {
		const w = sampleWorld();
		const p = await start(w, data, loadFails);
		expect(notices[0]).toBe(`PDF Pair: ${reason}。既定値で動かします(data.json は上書きしません)`);
		expect(states(p)["A/ok.pdf"]).toBe("match");
		actions(w.openTab("A/plain.md"))[0]?.fire("click");
		await FakeMenu.last?.pick("確認済みにする");
		await (p.tabs[0] as Tab).setControlValue("excludeFolders", "A");
		expect(p.saved).toEqual([]);
		expect(p.stored).toEqual(data);
		expect(notices.at(-1)).toContain("設定と確認印は保存しません");
	});
});
