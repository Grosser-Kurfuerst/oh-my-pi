import { expect, it } from "bun:test";
import type { KeyEvent } from "../src/events";
import { WorkbenchChrome } from "../src/fork/workbench/chrome";
import { ABORT_CONFIRM_MS, SessionSidebar, type SidebarSession } from "../src/fork/workbench/sidebar";
import { stripEscapes } from "../src/text/ansi";
import { PLAIN_THEME } from "../src/theme/plain";

const a: SidebarSession = { path: "a", displayName: "Alpha\uFE0F", modified: new Date(1000) };
const b: SidebarSession = { path: "b", displayName: "Beta", modified: new Date(2000) };
const key = (id: string, text?: string, kind: KeyEvent["kind"] = "press"): KeyEvent => ({
	id,
	text,
	kind,
	raw: text ?? "",
});
const frame = (sidebar: SessionSidebar<SidebarSession>, now = 2500) =>
	sidebar.render(26, 8, true, PLAIN_THEME, now, "f2").map(stripEscapes);

it("sorts by recency, marks the active session and opens the filtered result", async () => {
	const calls: string[] = [];
	const sidebar = new SessionSidebar(
		{
			project: () => "/repo",
			projectName: () => "repo",
			currentPath: () => "a",
			isStreaming: () => false,
			rank: (rows, query) => rows.filter(row => row.displayName.toLowerCase().includes(query)),
			switchTo: async path => {
				calls.push(path);
			},
		},
		{ requestRender() {}, blur() {} },
		[a, b],
	);
	const shown = frame(sidebar);
	expect(shown[2]).toContain("Beta");
	expect(shown[3]).toMatch(/^● Alpha /u);
	sidebar.handleKey(key("/", "/"));
	sidebar.handleKey(key("b", "b"));
	expect(frame(sidebar)[2]).toContain("Beta");
	expect(frame(sidebar).join("\n")).not.toContain("Alpha");
	sidebar.handleKey(key("enter"));
	expect(calls).toEqual(["b"]);
});

it("requires a new press on the same action before the confirmation expires", () => {
	const calls: string[] = [];
	const sidebar = new SessionSidebar(
		{
			project: () => "/repo",
			projectName: () => "repo",
			currentPath: () => "a",
			isStreaming: () => true,
			switchTo: async path => {
				calls.push(path);
			},
			newSession: async () => {
				calls.push("new");
			},
		},
		{ requestRender() {}, blur() {} },
		[a, b],
	);
	frame(sidebar);
	sidebar.click(2, 0);
	expect(frame(sidebar, 1).at(-1)).toContain("再次确认");
	sidebar.handleKey(key("enter", undefined, "repeat"), 100);
	expect(calls).toEqual([]);
	sidebar.click(2, ABORT_CONFIRM_MS);
	expect(calls).toEqual([]);
	sidebar.handleKey(key("n", "n"), ABORT_CONFIRM_MS + 100);
	expect(calls).toEqual([]);
	sidebar.handleKey(key("n", "n"), ABORT_CONFIRM_MS + 101);
	expect(calls).toEqual(["new"]);
});

it("queues one refresh for a visible sidebar and skips scanning while hidden", async () => {
	const calls: number[] = [];
	const first = Promise.withResolvers<SidebarSession[]>();
	let renders = 0;
	const sidebar = new SessionSidebar(
		{
			project: () => "/repo",
			projectName: () => "repo",
			currentPath: () => undefined,
			isStreaming: () => false,
			listSessions: () => {
				calls.push(calls.length);
				return calls.length === 1 ? first.promise : Promise.resolve([b]);
			},
		},
		{ requestRender: () => renders++, blur() {} },
	);
	const chrome = new WorkbenchChrome(sidebar);
	chrome.layout(120);
	sidebar.refresh();
	expect(calls).toEqual([]);
	expect(chrome.toggleSidebar(120)).toBe(true);
	chrome.layout(120);
	sidebar.refresh();
	sidebar.refresh();
	expect(calls).toEqual([0]);
	first.resolve([b]);
	await Bun.sleep(0);
	expect(calls).toEqual([0, 1]);
	expect(renders).toBe(1);
	expect(chrome.toggleSidebar(120)).toBe(true);
	expect(chrome.layout(120).leftCols).toBe(0);
	sidebar.refresh();
	expect(calls).toEqual([0, 1]);
	expect(chrome.toggleSidebar(90)).toBe(true);
	expect(chrome.layout(90).leftCols).toBeGreaterThan(0);
	expect(chrome.sidebarFocused).toBe(true);
	chrome.layout(52);
	expect(chrome.sidebarFocused).toBe(false);
});
