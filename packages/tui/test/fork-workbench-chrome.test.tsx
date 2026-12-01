/** @jsxImportSource @oh-my-pi/pi-tui */
import { afterEach, expect, it } from "bun:test";
import { type SurfaceTemplate, signal } from "@oh-my-pi/pi-tui";
import type { MouseEvent } from "@oh-my-pi/pi-tui/driver/contract";
import { createTestTerminal, type TestTerminal, type TestTerminalOptions } from "@oh-my-pi/pi-tui/testing/terminal";
import { type FullscreenChrome, WorkbenchChrome } from "../src/fork/workbench/chrome";
import { workbenchLayout } from "../src/fork/workbench/layout";

let term: TestTerminal | undefined;
afterEach(() => {
	term?.dispose();
	term = undefined;
});

function mount(template: SurfaceTemplate, options: TestTerminalOptions): TestTerminal {
	return (term = createTestTerminal(() => ({ dock: <rows lines={["> draft"]} />, ...template }), {
		columns: 40,
		rows: 7,
		screen: () => "fullscreen",
		wheelLines: () => 3,
		...options,
	}));
}

/** Stand-in for the left sidebar; route its cells through the same backend as the real rail. */
function withLeftColumn(onLeft = () => {}): FullscreenChrome {
	const rail = new WorkbenchChrome();
	return {
		layout: width => workbenchLayout(width, 6),
		compose: (rows, ctx) => rail.compose(rows, ctx).map(row => `left │${row}`),
		handleMouse(mouse, row, actions) {
			if (mouse.col >= 6) return rail.handleMouse(mouse, row, actions);
			if (mouse.action === "press") onLeft();
			return true;
		},
	};
}

function mouse(
	t: TestTerminal,
	row: number,
	col: number,
	action: MouseEvent["action"] = "press",
	button: MouseEvent["button"] = "left",
): void {
	t.mouse({ row, col, action, button, mods: [] });
}

it("replaces the native scrollbar only while the rail is attached and fits", () => {
	const chrome = signal<FullscreenChrome | undefined>(undefined);
	const t = mount(
		{ main: <rows lines={Array.from({ length: 25 }, (_, i) => `line ${i}`)} /> },
		{
			fullscreenChrome: chrome,
			isPrompt: () => true,
		},
	);
	const native = t.screen();
	chrome.set(new WorkbenchChrome());
	t.render();
	expect(t.screen().some(row => row.endsWith("━"))).toBe(true);
	t.resize(21, 7);
	expect(t.screen().some(row => row.endsWith("━"))).toBe(false);
	t.resize(40, 7);
	chrome.set(undefined);
	t.render();
	expect(t.screen()).toEqual(native);
});

it("scrolls the transcript with the wheel over either column of the turn rail", () => {
	const chrome = withLeftColumn();
	const t = mount(
		{ main: <rows lines={Array.from({ length: 25 }, (_, i) => `line ${i}`)} /> },
		{ fullscreenChrome: () => chrome },
	);
	const tail = t.screen();
	expect(tail.some(row => row.includes("line 24"))).toBe(true);
	mouse(t, 2, 38, "press", "wheel-up");
	expect(t.screen().some(row => row.includes("line 24"))).toBe(false);
	mouse(t, 2, 39, "press", "wheel-down");
	expect(t.screen()).toEqual(tail);
});

it("offsets widget hits and the caret once, while a transcript drag can cross either chrome column", () => {
	const copied: string[] = [];
	const clicks: string[] = [];
	const chrome = withLeftColumn();
	const t = mount(
		{
			main: [<rows lines={["ABCDE"]} />, <button text="Open" onAction={action => clicks.push(action)} />],
			dock: <input text="draft" cursor={3} />,
		},
		{ fullscreenChrome: () => chrome, separator: () => 0, copySelection: value => copied.push(value) },
	);
	t.focus(t.surface.dock()[0]!);
	expect(t.cursor()).toMatchObject({ row: 6, col: 9 });
	mouse(t, 1, 7);
	expect(clicks).toEqual(["click"]);
	mouse(t, 0, 8);
	mouse(t, 0, 0, "drag");
	mouse(t, 0, 0, "release", "none");
	mouse(t, 0, 8);
	mouse(t, 0, 39, "drag");
	mouse(t, 0, 39, "release", "none");
	expect(copied).toEqual(["ABC", "CDE"]);
});

it.each([false, true])("keeps overlaid rows above chrome hits (modal=%s)", modal => {
	const left: string[] = [];
	const clicks: string[] = [];
	const show = signal(true);
	const chrome = withLeftColumn(() => left.push("sidebar"));
	const t = mount(
		{
			main: <rows lines={["main"]} />,
			layer: () =>
				show() ? (
					<overlay modal={modal} term={{ width: "full" }}>
						<button text="Overlay" onAction={action => clicks.push(action)} />
					</overlay>
				) : null,
		},
		{ fullscreenChrome: () => chrome },
	);
	const row = t.screen().findIndex(line => line.includes("Overlay"));
	mouse(t, row, 2);
	mouse(t, row, 39);
	expect(clicks).toEqual(["click"]);
	expect(left).toEqual([]);
	expect(t.fullscreen()).toBeDefined();
	show.set(false);
	t.render();
	mouse(t, row, 2);
	expect(left).toEqual(["sidebar"]);
});

it("keeps search aligned, scrolls from the rail, and ignores rail clicks and sidebar wheels during search", () => {
	let left = 0;
	const chrome = withLeftColumn(() => left++);
	const t = mount(
		{ main: <rows lines={Array.from({ length: 30 }, (_, i) => `line ${i}`)} /> },
		{ fullscreenChrome: () => chrome, isPrompt: () => true },
	);
	expect(t.backend.openSearch()).toBe(true);
	t.type("line 12");
	expect(t.screen().at(-1)).toMatch(/^left │Find:.*1\/1/);
	expect(t.screen().at(-1)!.length).toBeLessThanOrEqual(38);
	expect(t.cursor()).toMatchObject({ row: 6 });
	expect(t.cursor()!.col).toBeGreaterThan(6);
	const before = t.screen();
	mouse(t, 2, 2, "press", "wheel-up");
	mouse(t, 0, 39);
	expect(left).toBe(1);
	expect(t.screen()).toEqual(before);
	mouse(t, 2, 39, "press", "wheel-up");
	expect(t.screen()[0]).toStartWith("left │line 7");
	expect(t.screen().at(-1)).toMatch(/^left │Find:.*1\/1/);
	mouse(t, 2, 7, "press", "wheel-down");
	expect(t.screen()[0]).toStartWith("left │line 10");
	t.press("escape");
	expect(t.screen().some(row => row.includes("line 29"))).toBe(true);
});

it("keeps a non-modal overlay button clickable above the search viewport", () => {
	const chrome = withLeftColumn();
	const show = signal(false);
	const actions: string[] = [];
	const t = mount(
		{
			main: <rows lines={["found"]} />,
			layer: () =>
				show() ? (
					<overlay modal={false} term={{ width: 28 }}>
						<button text="Overlay" onAction={action => actions.push(action)} />
					</overlay>
				) : null,
		},
		{ fullscreenChrome: () => chrome },
	);
	expect(t.backend.openSearch()).toBe(true);
	t.type("found");
	show.set(true);
	t.render();
	const row = t.screen().findIndex(line => line.includes("Overlay"));
	mouse(t, row, 10);
	expect(actions).toEqual(["click"]);
	expect(t.screen().at(-1)).toContain("1/1");
});

it("clips an oversized dock before adding chrome and never gives dock rows a rail", () => {
	const chrome = withLeftColumn();
	const t = mount(
		{
			main: <rows lines={["prompt"]} />,
			dock: <rows lines={Array.from({ length: 9 }, (_, i) => `dock ${i}`)} />,
		},
		{ fullscreenChrome: () => chrome, isPrompt: () => true },
	);
	expect(t.screen()).toEqual(Array.from({ length: 7 }, (_, i) => `left │dock ${i + 2}`));
});

it("clicks the painted prompt tick to put the prompt itself above its replies, across a width change", () => {
	const chrome = new WorkbenchChrome();
	const lines = (label: string) => Array.from({ length: 20 }, (_, i) => `${label} ${i}`);
	const t = mount(
		{
			main: [<rows lines={lines("old")} />, <rows key="prompt" lines={["prompt"]} />, <rows lines={lines("new")} />],
		},
		{ fullscreenChrome: () => chrome, separator: () => 2, isPrompt: node => node.key() === "prompt" },
	);
	for (const width of [40, 28]) {
		t.resize(width, 7);
		t.backend.scroll("end");
		t.render();
		const tick = t.screen().findIndex(line => line.endsWith("━"));
		expect(tick).toBeGreaterThanOrEqual(0);
		mouse(t, tick, width - 1);
		expect(t.screen()[0]).toStartWith("prompt ");
	}
});
