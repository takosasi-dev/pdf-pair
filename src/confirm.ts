// 確認印(FR-12・FR-13)の出し入れ。配列を作り直して返す純関数で、保存は呼び手(main.ts の saveData)がする。
// 組は md と PDF のパス(NFC)で見分ける。どの組にも当たらない確認印も数えられる。
import { nfc } from "./relpath";
import type { Confirmation } from "./settings";

interface PairPaths { md: string; pdf: string; }

const same = (c: Confirmation, p: PairPaths): boolean => nfc(c.md) === nfc(p.md) && nfc(c.pdf) === nfc(p.pdf);

export function findConfirmation(list: Confirmation[], pair: PairPaths): Confirmation | null {
	return list.find((c) => same(c, pair)) ?? null;
}

/** 同じ組の確認印があれば置き換える */
export function withConfirmation(list: Confirmation[], c: Confirmation): Confirmation[] {
	return [...withoutConfirmation(list, c), { ...c, md: nfc(c.md), pdf: nfc(c.pdf) }];
}

export function withoutConfirmation(list: Confirmation[], pair: PairPaths): Confirmation[] {
	return list.filter((c) => !same(c, pair));
}

/** どの組にも当たらない確認印(md のリネームや PDF の移動の後に残った物) */
export function orphanConfirmations(list: Confirmation[], pairs: PairPaths[]): Confirmation[] {
	return list.filter((c) => !pairs.some((p) => same(c, p)));
}

/** 端末の時刻で、時差つきの ISO 8601(例 2026-10-10T12:00:00+09:00) */
export function isoLocal(d: Date): string {
	const p = (n: number): string => String(Math.trunc(Math.abs(n))).padStart(2, "0");
	const off = -d.getTimezoneOffset();
	return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
		+ `${off < 0 ? "-" : "+"}${p(off / 60)}:${p(off % 60)}`;
}
