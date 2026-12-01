import type { UiNode } from "../../node";
import type { TranscriptDocument } from "../../term/transcript-document";

/** Ordered document rows where real prompts begin, after the separator rows. */
export function promptRows(
	doc: TranscriptDocument,
	main: readonly UiNode[],
	isPrompt: ((node: UiNode) => boolean) | undefined,
): number[] {
	const rows: number[] = [];
	if (!isPrompt) return rows;
	for (const node of main) {
		if (!isPrompt(node)) continue;
		const entry = doc.entry(node);
		if (entry) rows.push(entry.top + entry.lead);
	}
	return rows;
}

/** The latest prompt at or above the top of the viewport. */
export function currentPrompt(rows: readonly number[], top: number): number | undefined {
	let lo = 0;
	let hi = rows.length;
	while (lo < hi) {
		const mid = (lo + hi) >>> 1;
		if (rows[mid]! <= top) lo = mid + 1;
		else hi = mid;
	}
	return rows[lo - 1];
}
