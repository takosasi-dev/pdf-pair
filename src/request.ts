// 作り直しの依頼文を作る純関数(§9.8・FR-14)。クリップボードに入れるのは呼び手(main.ts)で、私が押したときだけ。
// パスは vault からの相対。プラグインは PDF を作り直さない(D-14)。

export interface RequestItem {
	md: string;
	pdf: string;
	reason: string;
}

/** 端末の時刻で `2026-09-26 21:00` の形 */
export function formatMinute(d: Date): string {
	const p = (n: number): string => String(n).padStart(2, "0");
	return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** label は並べた組の状態(「古い」など)。1組のときは `- ` の行が1行だけになる */
export function rebuildRequest(items: RequestItem[], judgedAt: Date, label: string): string {
	return [
		`次の PDF を、スキル ja-pdf-build で md から作り直してください(PdfPair の判定 ${formatMinute(judgedAt)}、${label} ${items.length} 件)。`,
		...items.map((i) => `- ${i.md} → ${i.pdf}(${i.reason})`),
		"PDF は同じパスに上書きし、作り直した後に PdfPair の一覧で「一致」になることを確かめてください。",
	].join("\n");
}
