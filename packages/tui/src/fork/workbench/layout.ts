export interface FullscreenChromeLayout {
	/** Number of columns occupied by the left rail, including its separator. */
	readonly leftCols: number;
	/** Number of columns occupied by the right rail, including its gap. */
	readonly rightCols: number;
}

const RAIL_COLS = 2;
const MIN_MAIN_WITH_RAIL = 20;

export const SIDEBAR_AUTO_WIDTH = 100;

/** The sidebar still leaves 40 main columns when manually expanded. */
export function sidebarColumns(width: number): number {
	const cols = Math.max(24, Math.min(36, Math.floor(width * 0.22))) + 3;
	return width - cols - RAIL_COLS >= 40 ? cols : 0;
}

export function workbenchLayout(screenWidth: number, leftCols = 0): FullscreenChromeLayout {
	return { leftCols, rightCols: screenWidth - leftCols >= MIN_MAIN_WITH_RAIL + RAIL_COLS ? RAIL_COLS : 0 };
}
