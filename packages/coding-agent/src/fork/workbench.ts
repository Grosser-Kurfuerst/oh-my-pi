import * as path from "node:path";
import { createRoot, effect } from "@oh-my-pi/pi-tui/reactive";
import { getKeybindings } from "../config/keybindings/keybindings";
import type { InteractiveMode } from "../modes/interactive-mode";
import { SessionSearch } from "../modes/view-model/overlays/session-selector";
import { sessionDisplayName } from "../session/session-listing";
import { SessionManager } from "../session/session-manager";
import { cfgSessionWorktreeScope } from "../session/settings";
import { cfgWorkbenchEnabled } from "./workbench-settings";
import { createWorkbench, takeStartupWorkbench, type WorkbenchSession, workbenchCache } from "./workbench-startup";

type WorkbenchMode = Pick<
	InteractiveMode,
	"frame" | "settings" | "handleResumeSession" | "handleNewCommand" | "showError"
> & {
	readonly session: Pick<InteractiveMode["session"], "isStreaming" | "subscribe">;
	readonly sessionManager: Pick<
		SessionManager,
		"getCwd" | "getSessionDir" | "getSessionFile" | "onSessionNameChanged"
	>;
};

function reportChange(mode: WorkbenchMode, action: () => Promise<void>): Promise<void> {
	return action().catch((error: unknown) => {
		mode.showError(error instanceof Error ? error.message : String(error));
		throw error;
	});
}

function rankSessions(rows: readonly WorkbenchSession[], query: string): readonly WorkbenchSession[] {
	const search = new SessionSearch([...rows], query);
	const scan = search.fuzzyMatches();
	for (;;) {
		const result = scan.next();
		if (result.done) return search.rank([], result.value);
	}
}

const REFRESH_MS = 30_000;

/** Attach to an already running frame, whether the CLI prepainted it or started it during init. */
export function installWorkbench(mode: WorkbenchMode, cache = workbenchCache()): () => void {
	const { frame } = mode;
	const { shell } = frame;
	const project = () => mode.sessionManager.getCwd();
	const startup = takeStartupWorkbench(frame);
	if (!cfgWorkbenchEnabled.get(mode.settings)) {
		frame.fullscreenChrome.set(undefined);
		return () => {};
	}
	const focusKey = () => getKeybindings().keysFor("fork.workbench.sidebar")[0] ?? "";
	const view = startup ?? createWorkbench(frame, project(), cache, focusKey);
	const { chrome, sidebar } = view;
	chrome.focusKey = focusKey;
	sidebar.rebind({
		project,
		projectName: () => path.basename(project()),
		currentPath: () => mode.sessionManager.getSessionFile(),
		isStreaming: () => mode.session.isStreaming,
		async listSessions() {
			const cwd = project();
			const listing = await SessionManager.listForPicker(
				cwd,
				mode.sessionManager.getSessionDir(),
				undefined,
				cfgSessionWorktreeScope.get(mode.settings),
				mode.settings,
			);
			const sessions = (await listing.complete).map(info => ({ ...info, displayName: sessionDisplayName(info) }));
			if (cwd === project()) await view.cache?.rememberSessions(cwd, sessions);
			return sessions;
		},
		rank: rankSessions,
		switchTo: file => reportChange(mode, () => mode.handleResumeSession(file)),
		newSession: () => reportChange(mode, () => mode.handleNewCommand()),
	});
	frame.fullscreenChrome.set(chrome);
	const requestFrame = () => shell.host?.requestFrame();
	requestFrame();

	const stopFocus = createRoot(dispose => {
		effect(() => {
			if (frame.screen() !== "fullscreen" || shell.native()) chrome.hideSidebar();
			else if (shell.overlays.open()) chrome.blurSidebar();
		});
		return dispose;
	});
	const stopInput = shell.interceptInput(event => {
		if (shell.native() || frame.screen.peek() !== "fullscreen" || shell.overlays.open()) return false;
		if (event.type === "paste" && chrome.sidebarFocused) {
			sidebar.paste(event.paste.text);
			return true;
		}
		if (event.type !== "key" || event.key.kind === "release") return false;
		if (getKeybindings().matches(event.key, "fork.workbench.sidebar")) {
			if (event.key.kind === "press") chrome.toggleSidebar(shell.size().columns);
			requestFrame();
			return true;
		}
		return chrome.sidebarFocused && sidebar.handleKey(event.key);
	});
	const stopEvents = mode.session.subscribe(event => {
		if (event.type === "agent_end") sidebar.refresh();
		if (event.type === "agent_start" || event.type === "agent_end") requestFrame();
	});
	const stopName = mode.sessionManager.onSessionNameChanged(() => sidebar.refresh());
	const timer = setInterval(() => sidebar.refresh(), REFRESH_MS);
	timer.unref();

	return () => {
		clearInterval(timer);
		stopInput();
		stopFocus();
		stopEvents();
		stopName();
		chrome.hideSidebar();
		frame.fullscreenChrome.set(undefined);
	};
}
