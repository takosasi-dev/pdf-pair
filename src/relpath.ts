// パスの扱い(純関数)。印の相対パスを vault のパスに解く(§9.2): PDF のフォルダにつなぎ、. と .. を畳み、NFC にする。
// vault の根を越える .. は null(見つからない)。区切り・前後の /・NBSP の扱いは本体の normalizePath() と同じにしてある。

export const nfc = (s: string): string => s.normalize("NFC");

/** `a/b/c.md` → `a/b`。根の直下なら空文字 */
export function dirOf(path: string): string {
	const i = path.lastIndexOf("/");
	return i < 0 ? "" : path.slice(0, i);
}

export function joinPath(dir: string, name: string): string {
	return dir ? dir + "/" + name : name;
}

/** vault からの相対パスを揃える: 区切りは /、前後の / は無し、NBSP は空白、NFC */
export function cleanPath(path: string): string {
	return nfc(path.replace(/[\u00A0\u202F]/g, " ").split(/[\\/]+/).filter((s) => s !== "").join("/"));
}

/** 印の `path`(PDF のフォルダからの相対)を vault のパスにする。根を越えたら null */
export function resolveRel(pdfPath: string, rel: string): string | null {
	const segs = cleanPath(dirOf(pdfPath)).split("/").filter((s) => s !== "");
	for (const part of cleanPath(rel).split("/")) {
		if (part === "" || part === ".") continue;
		if (part !== "..") segs.push(part);
		else if (segs.pop() === undefined) return null;
	}
	return segs.length ? segs.join("/") : null;
}
