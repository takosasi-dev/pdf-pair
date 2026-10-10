// AC-7: 自前の SHA-256 を、決まった値と Node の crypto(テストの中だけで使う)に突き合わせる。
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { sha256 } from "../src/sha256";

const node = (data: Uint8Array): string => createHash("sha256").update(data).digest("hex");
const ascii = (s: string): Uint8Array => Uint8Array.from(s, (c) => c.charCodeAt(0));

/** 毎回同じ並びになる乱数(mulberry32) */
function rng(seed: number): () => number {
	let a = seed;
	return () => {
		a = (a + 0x6d2b79f5) | 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

describe("sha256", () => {
	it("決まった値を返す", () => {
		expect(sha256(new Uint8Array(0))).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
		expect(sha256(ascii("abc"))).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
		expect(sha256(new Uint8Array(1_000_000).fill(0x61))).toBe("cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0");
	});

	it("詰め物の境目の長さで Node の crypto と一致する", () => {
		for (const n of [1, 54, 55, 56, 57, 63, 64, 65, 119, 120, 121, 127, 128, 129]) {
			const data = new Uint8Array(n).map((_, i) => (i * 31 + n) & 0xff);
			expect(sha256(data), `長さ ${n}`).toBe(node(data));
		}
	});

	it("長さ 0〜200000 の乱数の入力 200 個で Node の crypto と一致する", () => {
		const next = rng(20260926);
		for (let k = 0; k < 200; k++) {
			const data = new Uint8Array(k === 0 ? 0 : k === 1 ? 200_000 : Math.floor(next() * 200_001));
			for (let i = 0; i < data.length; i++) data[i] = Math.floor(next() * 256);
			expect(sha256(data), `${k} 個目(長さ ${data.length})`).toBe(node(data));
		}
	});

	it("バッファの途中から切り出した入力でも同じ", () => {
		const whole = new Uint8Array(300).map((_, i) => i & 0xff);
		const part = whole.subarray(7, 207);
		expect(sha256(part)).toBe(node(part));
	});
});
