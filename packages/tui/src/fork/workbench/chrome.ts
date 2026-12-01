import type { MouseEvent } from "../../driver/contract";
import { SGR_RESET } from "../../driver/output/ansi";
import type { UiNode } from "../../node";
import type { TranscriptDocument } from "../../term/transcript-document";
import { padTo } from "../../text/width";
import type { Theme } from "../../theme/contract";
import { type FullscreenChromeLayout, SIDEBAR_AUTO_WIDTH, sidebarColumns, workbenchLayout } from "./layout";
import { nearestTurn, railTargets, renderRail } from "./rail";
import type { SessionSidebar, SidebarSession } from "./sidebar";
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
	/** Render the configured spinner, subscribing to the backend clock when animation is enabled. */
	readonly spinner?: () => string;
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
	/** Main-column interaction or transcript search takes the keyboard. */
	blurSidebar?(): void;
}

/** Optional fullscreen UI outside the upstream transcript and composer. */
export class WorkbenchChrome<Row extends SidebarSession = SidebarSession> implements FullscreenChrome {
	#doc: TranscriptDocument | undefined;
	#turns: readonly number[] = [];
	#targets: ReadonlyMap<number, number> = new Map();
	#height = 0;
	#railStart: number | undefined;
	#left = 0;
	#manual: boolean | undefined;
	#focused = false;
	focusKey: () => string;

	constructor(
		readonly sidebar?: SessionSidebar<Row>,
		focusKey: () => string = () => "",
	) {
		this.focusKey = focusKey;
	}

	get sidebarFocused(): boolean {
		return this.#focused;
	}

	blurSidebar(): void {
		this.#focused = false;
		this.sidebar?.blur();
	}

	toggleSidebar(width: number): boolean {
		if (!this.sidebar || !sidebarColumns(width)) return false;
		if (this.#focused) {
			this.#manual = false;
			this.blurSidebar();
		} else {
			if (!(this.#manual ?? width >= SIDEBAR_AUTO_WIDTH)) this.#manual = true;
			this.#focused = true;
			this.sidebar.reveal();
		}
		return true;
	}

	hideSidebar(): void {
		this.blurSidebar();
		this.sidebar?.setVisible(false);
	}

	layout(screenWidth: number): FullscreenChromeLayout {
		const show = this.sidebar && (this.#manual ?? screenWidth >= SIDEBAR_AUTO_WIDTH);
		this.#left = show ? sidebarColumns(screenWidth) : 0;
		if (!this.#left) this.blurSidebar();
		this.sidebar?.setVisible(this.#left > 0);
		return workbenchLayout(screenWidth, this.#left);
	}

	compose(mainRows: string[], ctx: FullscreenChromeContext): string[] {
		this.#railStart = ctx.layout.rightCols ? ctx.layout.leftCols + ctx.mainWidth : undefined;
		const height = ctx.layout.rightCols ? ctx.transcriptRows : 0;
		if (height && this.#doc !== ctx.doc) {
			this.#doc = ctx.doc;
			this.#turns = promptRows(ctx.doc, ctx.main, ctx.isPrompt);
			this.#height = -1;
		}
		if (height !== this.#height) {
			this.#height = height;
			this.#targets = height > 0 ? railTargets(this.#turns, height, ctx.doc.rows) : new Map();
		}
		const rail = renderRail(this.#turns, this.#targets, height, ctx.doc.rows, ctx.top, ctx.theme);
		const left = this.sidebar ? ctx.layout.leftCols : 0;
		const side =
			left && this.sidebar
				? this.sidebar.render(
						left - 3,
						ctx.screenHeight,
						this.#focused,
						ctx.theme,
						ctx.now,
						this.focusKey(),
						this.sidebar.animating ? ctx.spinner?.() : undefined,
					)
				: [];
		const divider = left ? ` ${ctx.theme.fg("dim", "│")} ${SGR_RESET}` : "";
		return mainRows.map((row, i) => {
			const main = i < height ? `${padTo(row, ctx.mainWidth)}${SGR_RESET} ${rail[i]}` : row;
			return left ? `${padTo(side[i] ?? "", left - 3)}${SGR_RESET}${divider}${main}` : main;
		});
	}

	handleMouse(mouse: MouseEvent, viewportRow: number, actions: FullscreenChromeActions): boolean {
		if (mouse.col < this.#left && this.sidebar) {
			if (mouse.action === "press") {
				if (mouse.button === "wheel-up" || mouse.button === "wheel-down")
					this.sidebar.scroll(mouse.button === "wheel-up" ? -1 : 1);
				else if (mouse.button === "left" && mouse.mods.length === 0) this.sidebar.click(viewportRow);
			}
			return true;
		}
		if (this.#railStart === undefined || mouse.col < this.#railStart) return false;
		if (mouse.button === "wheel-up" || mouse.button === "wheel-down") return false;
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
