import type { MouseEvent } from "../../driver/contract";
import { SGR_RESET } from "../../driver/output/ansi";
import type { UiNode } from "../../node";
import type { TranscriptDocument } from "../../term/transcript-document";
import { padTo } from "../../text/width";
import type { Theme } from "../../theme/contract";
import { type FullscreenChromeLayout, workbenchLayout } from "./layout";
import { nearestTurn, railTargets, renderRail } from "./rail";
import { promptRows } from "./turn-index";

export interface FullscreenChromeContext {
	readonly layout: FullscreenChromeLayout;
	readonly screenWidth: number;
	readonly screenHeight: number;
	readonly mainWidth: number;
	readonly transcriptRows: number;
	readonly main: readonly UiNode[];
	readonly doc: TranscriptDocument;
	readonly top: number;
	readonly isPrompt?: (node: UiNode) => boolean;
	readonly theme: Theme;
	readonly now: number;
}

export interface FullscreenChromeActions {
	scrollToRow(row: number): void;
	requestRender(): void;
	readonly searching: boolean;
}

export interface FullscreenChrome {
	layout(screenWidth: number, screenHeight: number): FullscreenChromeLayout;
	compose(mainRows: string[], ctx: FullscreenChromeContext): string[];
	/** Handle a report in screen coordinates after captures, overlays and widget hits. */
	handleMouse(mouse: MouseEvent, viewportRow: number, actions: FullscreenChromeActions): boolean;
}

/** Optional fullscreen UI outside the upstream transcript and composer. */
export class WorkbenchChrome implements FullscreenChrome {
	#doc: TranscriptDocument | undefined;
	#turns: readonly number[] = [];
	#targets: ReadonlyMap<number, number> = new Map();
	#height = 0;
	#railStart: number | undefined;

	layout(screenWidth: number): FullscreenChromeLayout {
		return workbenchLayout(screenWidth);
	}

	compose(mainRows: string[], ctx: FullscreenChromeContext): string[] {
		this.#railStart = ctx.layout.rightCols ? ctx.layout.leftCols + ctx.mainWidth : undefined;
		if (!ctx.layout.rightCols) return mainRows;

		const height = ctx.transcriptRows;
		if (this.#doc !== ctx.doc) {
			this.#doc = ctx.doc;
			this.#turns = promptRows(ctx.doc, ctx.main, ctx.isPrompt);
			this.#height = -1;
		}
		if (height !== this.#height) {
			this.#height = height;
			this.#targets = height > 0 ? railTargets(this.#turns, height, ctx.doc.rows) : new Map();
		}
		const rail = renderRail(this.#turns, this.#targets, height, ctx.doc.rows, ctx.top, ctx.theme);
		return mainRows.map((row, i) => (i < height ? `${padTo(row, ctx.mainWidth)}${SGR_RESET} ${rail[i]}` : row));
	}

	handleMouse(mouse: MouseEvent, viewportRow: number, actions: FullscreenChromeActions): boolean {
		if (this.#railStart === undefined || mouse.col < this.#railStart) return false;
		if (
			!actions.searching &&
			mouse.action === "press" &&
			mouse.button === "left" &&
			mouse.mods.length === 0 &&
			viewportRow >= 0 &&
			viewportRow < this.#height
		) {
			const target = nearestTurn(this.#targets, viewportRow);
			if (target !== undefined) actions.scrollToRow(target);
		}
		return true;
	}
}
