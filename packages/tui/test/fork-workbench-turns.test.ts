import { afterEach, expect, it, spyOn, vi } from "bun:test";
import type { UiNode } from "../src/node";
import { WorkbenchChrome } from "../src/fork/workbench/chrome";
import * as rail from "../src/fork/workbench/rail";
import { createSurface } from "../src/surface";
import { TranscriptDocument } from "../src/term/transcript-document";
import { PLAIN_THEME } from "../src/theme/plain";
import { jsx } from "../src/jsx-runtime";

afterEach(() => vi.restoreAllMocks());

it("indexes only painted prompts after separators and reuses the track until its document or height changes", () => {
	const buildTrack = spyOn(rail, "railTargets");
	const main = createSurface(() => ({
		main: [
			jsx("rows", { lines: ["synthetic"] }),
			jsx("rows", { lines: ["prompt"] }),
			jsx("rows", { lines: ["reply"] }),
		],
	})).main();
	let checks = 0;
	const prompt = main[1];
	const isPrompt = (node: UiNode) => {
		checks++;
		return node === prompt;
	};
	const doc = (firstHeight: number) =>
		new TranscriptDocument(
			main.map((node, i) => ({ node, height: () => (i === 0 ? firstHeight : 1) })),
			() => [],
			() => 2,
		);
	const chrome = new WorkbenchChrome();
	const original = doc(3);
	const width = 38;
	const paint = (document: TranscriptDocument, height: number, top = 0) =>
		chrome.compose(
			Array.from({ length: height }, () => "row"),
			{
				layout: chrome.layout(40),
				screenWidth: 40,
				screenHeight: height,
				mainWidth: width,
				doc: document,
				main,
				top,
				transcriptRows: height,
				isPrompt,
				theme: PLAIN_THEME,
				now: 0,
			},
		);
	const click = (row: number) => {
		let seek: number | undefined;
		chrome.handleMouse({ col: 39, row, action: "press", button: "left", mods: [] }, row, {
			scrollToRow: target => (seek = target),
			requestRender() {},
			searching: false,
		});
		return seek;
	};
	expect(paint(original, 6)[3]?.endsWith("━")).toBe(true);
	expect(click(3)).toBe(5);
	expect(paint(original, 6, 1)[3]?.endsWith("━")).toBe(true);
	expect(checks).toBe(3);
	expect(buildTrack).toHaveBeenCalledTimes(1);
	expect(paint(original, 4)[2]?.endsWith("━")).toBe(true);
	expect(checks).toBe(3);
	expect(buildTrack).toHaveBeenCalledTimes(2);
	expect(paint(doc(9), 6)[4]?.endsWith("━")).toBe(true);
	expect(click(4)).toBe(11);
	expect(checks).toBe(6);
	expect(buildTrack).toHaveBeenCalledTimes(3);
});
