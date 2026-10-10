// ハッシュと Keywords の控え(メモリだけ。D-12)。鍵は (パス, サイズ, 更新日時) で、変わっていれば読み直す。
// 更新日時(mtime)を見るのはこのファイルだけで、「読み直すか」の鍵にしか使わない。判定にも画面にも出さない(INV-4)。

/** ファイルの版。中身が変わったかもしれないときに変わる文字列 */
export function versionOf(stat: { size: number; mtime: number }): string {
	return `${stat.size}:${stat.mtime}`;
}

export class Cache {
	// ponytail: 消えたファイルの控えは残る(1件 100 バイトほど)。気になる数になったら走査のたびに掃く
	private readonly map = new Map<string, { version: string; value: string }>();

	/** 控えがあって版が同じならそれを返す。無ければ compute して控える(失敗は控えない) */
	async get(kind: string, path: string, version: string, compute: () => Promise<string>): Promise<string> {
		const key = kind + "\n" + path;
		const hit = this.map.get(key);
		if (hit && hit.version === version) return hit.value;
		const value = await compute();
		this.map.set(key, { version, value });
		return value;
	}

	clear(): void {
		this.map.clear();
	}
}
