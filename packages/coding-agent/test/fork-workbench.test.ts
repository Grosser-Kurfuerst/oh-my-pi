import { afterEach, beforeAll, beforeEach, expect, it, spyOn, vi } from "bun:test";
import * as path from "node:path";
import { jsx } from "@oh-my-pi/pi-tui/jsx-runtime";
import { TempDir } from "@oh-my-pi/pi-utils";
import { getKeybindings, KeybindingsManager, setKeybindings } from "../src/config/keybindings/keybindings";
import { resetSettingsForTest, Settings } from "../src/config/settings";
import { installWorkbench } from "../src/fork/workbench";
import { cfgWorkbenchEnabled } from "../src/fork/workbench-settings";
import { openStartupWorkbench, WorkbenchCache } from "../src/fork/workbench-startup";
import { cfgTuiScreen } from "../src/modes/settings";
import type { SessionInfo } from "../src/session/session-listing";
import { SessionManager } from "../src/session/session-manager";
import { initTheme } from "../src/ui/theme/service";
import { createModeTerminal, type ModeTerminal } from "./helpers/mode-terminal";

const cwd = "/tmp/fork-sidebar-project";
const other: SessionInfo = {
	path: "/other.jsonl",
	cwd,
	id: "other",
	title: "Live database",
	created: new Date(900),
	modified: new Date(1000),
	size: 100,
	messageCount: 1,
	firstMessage: "db",
	allMessagesText: "db query",
};

let terminal: ModeTerminal | undefined;
let uninstall: (() => void) | undefined;
let savedBindings: KeybindingsManager;
let tmp: TempDir;

beforeAll(() => initTheme());
beforeEach(async () => {
	resetSettingsForTest();
	savedBindings = getKeybindings();
	setKeybindings(KeybindingsManager.inMemory());
	tmp = await TempDir.create("fork-workbench-test-");
});
afterEach(async () => {
	uninstall?.();
	uninstall = undefined;
	await terminal?.frame.shell.stop();
	terminal?.dispose();
	terminal = undefined;
	await tmp.remove();
	setKeybindings(savedBindings);
	resetSettingsForTest();
	vi.restoreAllMocks();
});

async function setup(columns = 120) {
	await Settings.init({ inMemory: true });
	const settings = Settings.instance;
	const term = (terminal = createModeTerminal({ columns, rows: 12, settings }));
	term.frame.screen.set("fullscreen");
	const opened: string[] = [];
	let streaming = false;
	let project = cwd;
	const f2 = () => term.feed("\x1bOQ");
	const attach = (cache?: WorkbenchCache) => {
		uninstall = installWorkbench(
			{
				frame: term.frame,
				settings,
				session: {
					get isStreaming() {
						return streaming;
					},
					subscribe: () => () => {},
				},
				sessionManager: {
					getCwd: () => project,
					getSessionDir: () => project,
					getSessionFile: () => "/current.jsonl",
					onSessionNameChanged: () => () => {},
				},
				handleResumeSession: async file => {
					opened.push(file);
				},
				handleNewCommand: async () => {
					opened.push("new");
				},
				showError: message => {
					throw new Error(message);
				},
			},
			cache,
		);
	};
	return {
		term,
		settings,
		opened,
		attach,
		f2,
		setStreaming: (active: boolean) => {
			streaming = active;
		},
		moveTo: (directory: string) => {
			project = directory;
			term.frame.shell.host?.requestFrame();
		},
	};
}

function liveSessions(complete = Promise.resolve([other])) {
	return spyOn(SessionManager, "listForPicker").mockResolvedValue({ sessions: [], complete });
}

const shows = (text: string) => (rows: string[]) => rows.some(row => row.includes(text));

it("keeps the sidebar closed on startup and shows cached sessions until live rows arrive on f2", async () => {
	const { term, attach, f2 } = await setup();
	const cache = new WorkbenchCache(tmp.path());
	await cache.rememberSessions(cwd, [{ ...other, title: "Cached draft", displayName: "Cached draft" }]);
	const live = Promise.withResolvers<SessionInfo[]>();
	const list = liveSessions(live.promise);
	openStartupWorkbench(term.frame, cwd, new WorkbenchCache(tmp.path()));
	await term.start();
	await term.settle();
	expect(shows("Cached draft")(term.screen())).toBe(false);
	expect(list).not.toHaveBeenCalled();
	const chrome = term.frame.fullscreenChrome.peek();
	attach();
	await term.settle();
	expect(term.frame.fullscreenChrome.peek()).toBe(chrome);
	expect(shows("Cached draft")(term.screen())).toBe(false);
	expect(list).not.toHaveBeenCalled();
	f2();
	await term.waitFor(shows("Cached draft"));
	expect(list).toHaveBeenCalledTimes(1);
	live.resolve([other]);
	await term.waitFor(shows(other.title!));
	expect(new WorkbenchCache(tmp.path()).sessions(cwd)?.[0]?.displayName).toBe(other.title!);
});

it("attaches after start and supports f2 open/focus/close, filtering, session switch, and new session", async () => {
	const { term, attach, f2, opened, setStreaming } = await setup();
	liveSessions();
	await term.start();
	attach();
	await term.settle();
	expect(shows("fork-sidebar-project")(term.screen())).toBe(false);
	f2();
	await term.waitFor(shows(other.title!));
	term.type("/database");
	await term.waitFor(shows("/database"));
	setStreaming(true);
	term.press("enter");
	await term.waitFor(shows("再次确认"));
	expect(opened).toEqual([]);
	term.press("enter");
	await term.waitFor(shows("f2 选择"));
	expect(opened).toEqual([other.path]);
	setStreaming(false);
	f2();
	await term.waitFor(shows("/ 过滤"));
	term.type("n");
	await term.waitFor(shows("f2 选择"));
	expect(opened).toEqual([other.path, "new"]);
	f2();
	await term.waitFor(shows("/ 过滤"));
	f2();
	await term.waitFor(rows => !shows("fork-sidebar-project")(rows));
});

it("discards the old project's cached and pending rows when resuming in another project", async () => {
	const { term, attach, moveTo, f2, opened } = await setup();
	const cache = new WorkbenchCache(tmp.path());
	await cache.rememberSessions(cwd, [{ ...other, displayName: "Old cached" }]);
	const pendingOld = Promise.withResolvers<SessionInfo[]>();
	const pendingNew = Promise.withResolvers<SessionInfo[]>();
	const destination = "/tmp/resumed-project";
	const list = spyOn(SessionManager, "listForPicker").mockImplementation(async directory => ({
		sessions: [],
		complete: directory === cwd ? pendingOld.promise : pendingNew.promise,
	}));
	openStartupWorkbench(term.frame, cwd, cache);
	await term.start();
	attach();
	f2();
	await term.waitFor(shows("Old cached"));
	moveTo(destination);
	await term.waitFor(shows("resumed-project"));
	expect(shows("Old cached")(term.screen())).toBe(false);
	f2();
	term.press("enter");
	expect(opened).toEqual([]);
	pendingOld.resolve([other]);
	await term.settle();
	expect(list.mock.calls.map(([directory]) => directory)).toEqual([cwd, destination]);
	expect(shows(other.title!)(term.screen())).toBe(false);
	pendingNew.resolve([{ ...other, cwd: destination, path: "/target.jsonl", title: "New session" }]);
	await term.waitFor(shows("New session"));
	term.press("down");
	term.press("enter");
	await term.waitFor(shows("f2 选择"));
	expect(opened).toEqual(["/target.jsonl"]);
});

it("keeps the active session marker still when the TUI spinner cadence is zero", async () => {
	const { term, attach, f2, setStreaming } = await setup();
	liveSessions(Promise.resolve([{ ...other, path: "/current.jsonl" }]));
	term.frame.spinnerInterval.set(0);
	setStreaming(true);
	await term.start();
	attach();
	f2();
	await term.waitFor(shows(other.title!));
	await term.settle();
	const activeRow = () => term.screen().find(row => row.includes(other.title!));
	const row = activeRow();
	const bytes = term.memory.bytes();
	await Bun.sleep(250);
	expect(activeRow()).toBe(row);
	expect(term.memory.bytes()).toBe(bytes);
});

it("keeps a disabled prepaint and live frame on the upstream fullscreen renderer", async () => {
	const { term, settings, attach } = await setup();
	await Bun.write(path.join(tmp.path(), "workbench.json"), '{"enabled":false}');
	cfgWorkbenchEnabled.override(settings, false);
	liveSessions();
	openStartupWorkbench(term.frame, cwd, new WorkbenchCache(tmp.path()));
	term.frame.shell.transcript.append(() => jsx("rows", { lines: Array.from({ length: 20 }, (_, i) => `line ${i}`) }));
	await term.start();
	await term.waitFor(shows("line 19"));
	const expectUpstreamFullscreen = () => {
		expect(term.engine.isMainScreen).toBe(false);
		expect(term.screen().some(row => row.endsWith("┃"))).toBe(true);
		expect(shows("fork-sidebar-project")(term.screen())).toBe(false);
	};
	expectUpstreamFullscreen();
	attach();
	await term.settle();
	expectUpstreamFullscreen();
});

it("updates fullscreen chrome, input ownership and the next startup cache as the setting changes", async () => {
	const { term, settings, attach, f2 } = await setup();
	const cache = new WorkbenchCache(tmp.path());
	const cached = new WorkbenchCache(tmp.path());
	const hasSidebar = shows("fork-sidebar-project");
	liveSessions();
	term.frame.shell.transcript.append(() => jsx("rows", { lines: Array.from({ length: 20 }, (_, i) => `line ${i}`) }));
	await term.start();
	attach(cache);
	await term.waitFor(() => cached.enabled() === true);
	expect(hasSidebar(term.screen())).toBe(false);
	f2();
	await term.waitFor(rows => hasSidebar(rows) && shows("/ 过滤")(rows));

	cfgWorkbenchEnabled.set(settings, false);
	await term.waitFor(rows => !hasSidebar(rows) && cached.enabled() === false);
	expect(term.engine.isMainScreen).toBe(false);
	expect(term.screen().some(row => row.endsWith("┃"))).toBe(true);
	term.press("ctrl+n");
	f2();
	term.type("draft");
	expect(term.frame.composer.text()).toBe("draft");
	expect(term.frame.screen.peek()).toBe("fullscreen");

	cfgWorkbenchEnabled.set(settings, true);
	await term.waitFor(rows => hasSidebar(rows) && cached.enabled() === true);
	expect(term.frame.composer.text()).toBe("draft");
	expect(shows("f2 选择")(term.screen())).toBe(true);
});

it("delivers the latest cached enablement after consecutive changes", async () => {
	const cache = new WorkbenchCache(tmp.path());
	await Promise.all([cache.rememberEnabled(true), cache.rememberEnabled(false), cache.rememberEnabled(true)]);
	expect(new WorkbenchCache(tmp.path()).enabled()).toBe(true);
	await Promise.all([cache.rememberEnabled(true), cache.rememberEnabled(false)]);
	expect(new WorkbenchCache(tmp.path()).enabled()).toBe(false);
});

it("hot-switches the running frame without changing its startup preference, and gives overlays and search priority", async () => {
	const { term, settings, attach, f2 } = await setup();
	cfgTuiScreen.set(settings, "fullscreen");
	liveSessions();
	await term.start();
	attach();
	await term.settle();

	const sheet = term.frame.shell.overlays.show(() =>
		jsx("overlay", { modal: true, children: jsx("rows", { lines: ["modal"] }) }),
	);
	await term.waitFor(shows("modal"));
	term.press("ctrl+n");
	expect(term.frame.screen.peek()).toBe("fullscreen");
	sheet.close();
	await term.waitFor(rows => !shows("modal")(rows));
	term.feed("\x1b/");
	await term.waitFor(shows("Find:"));
	term.press("ctrl+n");
	expect(term.frame.screen.peek()).toBe("fullscreen");
	term.press("escape");
	await term.waitFor(rows => !shows("Find:")(rows));

	f2();
	await term.waitFor(rows => shows(other.title!)(rows) && shows("/ 过滤")(rows));
	term.press("ctrl+n");
	await term.waitFor(() => term.engine.isMainScreen);
	term.feed("\x1b[110;5:2u");
	expect(term.frame.screen.peek()).toBe("inline");
	expect(cfgTuiScreen.get(settings)).toBe("fullscreen");
	term.type("draft");
	term.press("ctrl+n");
	await term.waitFor(shows("f2 选择"));
	expect(term.engine.isMainScreen).toBe(false);
	expect(term.frame.composer.text()).toBe("draft");
});

it("keeps plain editing keys in the focused sidebar and lets modified shortcuts through", async () => {
	const { term, attach, f2 } = await setup();
	liveSessions();
	await term.start();
	attach();
	await term.settle();
	term.type("draft");
	term.press("left");
	term.press("left");
	const composer = term.frame.composer;
	expect(composer.cursor()).toBe(3);
	f2();
	await term.waitFor(rows => shows(other.title!)(rows) && shows("/ 过滤")(rows));

	for (const key of ["backspace", "delete", "tab", "left", "right", "shift+left"]) {
		term.press(key);
		expect(composer.text()).toBe("draft");
		expect(composer.cursor()).toBe(3);
	}
	term.press("ctrl+b");
	expect(composer.cursor()).toBe(2);
	term.press("escape");
	await term.waitFor(shows("f2 选择"));
	term.type("x");
	expect(composer.text()).toBe("drxaft");
});

it("hands the keyboard back after search, an overlay or a main-column press", async () => {
	const { term, attach, f2 } = await setup();
	liveSessions();
	await term.start();
	attach();
	f2();
	await term.waitFor(rows => shows(other.title!)(rows) && shows("/ 过滤")(rows));
	term.feed("\x1b/");
	await term.waitFor(shows("Find:"));
	term.press("escape");
	await term.waitFor(rows => !shows("Find:")(rows) && shows("f2 选择")(rows), 2000);
	term.type("a");
	expect(term.frame.composer.text()).toBe("a");

	f2();
	await term.waitFor(shows("/ 过滤"));
	const sheet = term.frame.shell.overlays.show(() =>
		jsx("overlay", { modal: true, children: jsx("rows", { lines: ["modal"] }) }),
	);
	await term.waitFor(shows("modal"));
	sheet.close();
	await term.waitFor(shows("f2 选择"));
	term.type("b");
	expect(term.frame.composer.text()).toBe("ab");

	f2();
	await term.waitFor(shows("/ 过滤"));
	term.feed("\x1b[<0;60;3M");
	await term.waitFor(shows("f2 选择"));
	term.type("c");
	expect(term.frame.composer.text()).toBe("abc");
});
