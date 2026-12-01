import type { Theme } from "../../theme/contract";
import { currentPrompt } from "./turn-index";

/** A rail cell for a document row, clamped to the painted track. */
function railRow(row: number, height: number, total: number): number {
	return Math.min(height - 1, Math.max(0, Math.floor((row * height) / Math.max(1, total))));
}

/** First prompt landing on each rail row. A shared tick targets the earlier prompt. */
export function railTargets(turns: readonly number[], height: number, total: number): ReadonlyMap<number, number> {
	const targets = new Map<number, number>();
	for (const turn of turns) {
		const row = railRow(turn, height, total);
		if (!targets.has(row)) targets.set(row, turn);
	}
	return targets;
}

export function renderRail(
	turns: readonly number[],
	targets: ReadonlyMap<number, number>,
	height: number,
	total: number,
	top: number,
	theme: Theme,
): string[] {
	const current = currentPrompt(turns, top);
	const active = current === undefined ? -1 : railRow(current, height, total);
	const first = railRow(top, height, total);
	const last = railRow(Math.min(total, top + height) - 1, height, total);
	return Array.from({ length: height }, (_, row) => {
		if (row === active) return theme.fg("accent", "━");
		if (targets.has(row)) return theme.fg("muted", "━");
		return row >= first && row <= last ? theme.fg("muted", "┃") : theme.fg("dim", "│");
	});
}

/** Nearest painted tick, preferring the earlier one in a tie. */
export function nearestTurn(targets: ReadonlyMap<number, number>, row: number): number | undefined {
	let nearest: number | undefined;
	let distance = Number.POSITIVE_INFINITY;
	for (const [tick, turn] of targets) {
		const delta = Math.abs(tick - row);
		if (delta < distance) {
			nearest = turn;
			distance = delta;
		}
	}
	return nearest;
}
