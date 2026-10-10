// 名前の規則で md と PDF の組の候補を見つける純関数(D-7 の (2) 同じフォルダ・(3) PDF フォルダを1段抜く。FR-4・FR-6・FR-18)。
// 名前は NFC に揃えて比べ、拡張子は大文字小文字を区別しない。印による組(D-7 の (1))は scan.ts が PDF を読んだ後に当てる。
import { cleanPath, dirOf, joinPath, nfc } from "./relpath";

export interface PairRules {
	excludeFolders: string[];
	pdfFolderNames: string[];
}

export interface Candidate {
	pdf: string;                  // 実際のパス(表示用)
	md: string;                   // 実際のパス
	rule: "same" | "mirror";      // 同じフォルダ / PDF フォルダを抜いた場所
	twoCandidates: boolean;       // 両方に候補があった(同じフォルダを採った)
}

/** 比べるための鍵: NFC にして、拡張子だけ小文字にする */
export function fileKey(path: string): string {
	const p = nfc(path);
	const dot = p.lastIndexOf(".");
	return dot > p.lastIndexOf("/") ? p.slice(0, dot) + p.slice(dot).toLowerCase() : p;
}

/** `Foo` は `Foo/` の配下だけに効く(`FooBar/` には効かない) */
export function isExcluded(path: string, excludeFolders: string[]): boolean {
	const p = nfc(path);
	return excludeFolders.some((raw) => {
		const folder = cleanPath(raw);
		return folder !== "" && p.startsWith(folder + "/");
	});
}

export function findCandidates(paths: string[], rules: PairRules): Candidate[] {
	const byKey = new Map(paths.map((p) => [fileKey(p), p]));
	const folderNames = new Set(rules.pdfFolderNames.map(nfc).filter((n) => n !== ""));
	const out: Candidate[] = [];
	for (const pdf of paths) {
		if (!fileKey(pdf).endsWith(".pdf") || isExcluded(pdf, rules.excludeFolders)) continue;
		const key = fileKey(pdf);
		const dir = dirOf(key);
		const mdName = key.slice(dir ? dir.length + 1 : 0, -".pdf".length) + ".md";
		const same = byKey.get(joinPath(dir, mdName));
		let mirror: string | undefined;
		const segs = dir ? dir.split("/") : [];
		for (let k = segs.length - 1; k >= 0 && mirror === undefined; k--) {     // 深い方の PDF フォルダから試す
			if (folderNames.has(segs[k] ?? "")) mirror = byKey.get(joinPath(segs.filter((_, j) => j !== k).join("/"), mdName));
		}
		const md = same ?? mirror;
		if (md === undefined || isExcluded(md, rules.excludeFolders)) continue;
		out.push({ pdf, md, rule: same !== undefined ? "same" : "mirror", twoCandidates: same !== undefined && mirror !== undefined });
	}
	return out;
}
