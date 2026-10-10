// AC-3〜AC-6・AC-21: src/ を文字で探して、書き込み・HTML の差し込み・Node や通信・日時による判定が無いことを確かめる。
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const SRC = fileURLToPath(new URL("../src", import.meta.url));
const files = readdirSync(SRC).filter((f) => f.endsWith(".ts")).map((name) => ({ name, text: readFileSync(join(SRC, name), "utf8") }));
const hits = (needle: string | RegExp): string[] =>
	files.filter((f) => (typeof needle === "string" ? f.text.includes(needle) : needle.test(f.text))).map((f) => f.name);

describe("src/ の grep", () => {
	it("§9.9 のファイルがそろっている", () => {
		expect(files.map((f) => f.name).sort()).toEqual(["cache.ts", "confirm.ts", "header.ts", "judge.ts", "main.ts", "pairs.ts", "pdfmeta.ts",
			"relpath.ts", "request.ts", "scan.ts", "settings-tab.ts", "settings.ts", "sha256.ts", "stamp.ts", "view.ts"]);
	});

	it.each(["vault.modify", "vault.create", "vault.delete", "vault.trash", "vault.rename", "vault.process", "vault.append", "adapter.", "fileManager"])(
		"AC-3(INV-1): %s が 0 件", (needle) => {
			expect(hits(needle)).toEqual([]);
		});

	it.each(["innerHTML", "outerHTML", "insertAdjacentHTML", "eval(", "new Function", ".style."])("AC-4(INV-6・INV-10): %s が 0 件", (needle) => {
		expect(hits(needle)).toEqual([]);
	});

	it.each(["require(", "fetch(", "requestUrl", "XMLHttpRequest", "WebSocket"])("AC-5(INV-2・INV-3): %s が 0 件", (needle) => {
		expect(hits(needle)).toEqual([]);
	});

	it("AC-5: fs・path・electron・child_process からの import が 0 件", () => {
		expect(hits(/from\s+['"](node:)?(fs|path|electron|child_process)(\/[^'"]*)?['"]/)).toEqual([]);
		expect(hits(/import\s*\(/)).toEqual([]);
	});

	it("AC-6(INV-4): mtime・ctime が当たるのは cache.ts だけ", () => {
		expect(hits("mtime")).toEqual(["cache.ts"]);
		expect(hits("ctime")).toEqual([]);
	});

	it("AC-21(INV-11): settings.ts に利用者固有の値が無い", () => {
		const settings = files.find((f) => f.name === "settings.ts")?.text ?? "";
		for (const needle of ["レポート", "FPS", "調査", "E:"]) expect(settings.includes(needle), needle).toBe(false);
	});

	it("共通の決まり: 後読みの正規表現・console.log が無く、各ファイルの先頭に責務のコメントがある", () => {
		expect(hits("(?<")).toEqual([]);
		expect(hits("console.log")).toEqual([]);
		expect(files.filter((f) => !f.text.startsWith("// ")).map((f) => f.name)).toEqual([]);
	});

	it("§9.6: コマンドは3つで、既定のホットキーを付けていない(AC-22 の仕組み)", () => {
		const main = files.find((f) => f.name === "main.ts")?.text ?? "";
		expect([...main.matchAll(/addCommand\(\{ id: "([^"]+)", name: "([^"]+)"/g)].map((m) => [m[1], m[2]])).toEqual([
			["open-list", "PDF の組の一覧を開く"], ["rescan", "PDF の組を判定し直す"], ["copy-rebuild-request", "古い PDF の作り直しの依頼文をコピー"]]);
		expect(hits("hotkeys")).toEqual([]);
	});
});
