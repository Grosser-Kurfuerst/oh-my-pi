import * as fs from "node:fs";
import * as path from "node:path";
import { WorkbenchChrome } from "@oh-my-pi/pi-tui/fork/workbench/chrome";
import { SessionSidebar } from "@oh-my-pi/pi-tui/fork/workbench/sidebar";
import { getComposerCacheDbPath } from "@oh-my-pi/pi-utils/dirs";
import { isBunTestRuntime } from "@oh-my-pi/pi-utils/env";
import { isEnoent } from "@oh-my-pi/pi-utils/fs-error";
import * as logger from "@oh-my-pi/pi-utils/logger";
import { isRecord } from "@oh-my-pi/pi-utils";
import type { AppFrame } from "../modes/interactive/frame";
import type { SessionSelectorEntry } from "../modes/view-model/overlays/session-selector";
import { writeFileAtomically } from "../utils/atomic-file";

export interface WorkbenchSession extends SessionSelectorEntry {
	readonly displayName: string;
}

const CACHED_SESSIONS = 100;

/** Small speculative cache read synchronously, before settings and the session listing load. */
export class WorkbenchCache {
	readonly #known = new Map<string, string>();
	#settingsWrite = Promise.resolve();

	constructor(readonly directory: string) {}

	#sessionsPath(cwd: string): string {
		return path.join(this.directory, "workbench-sessions", `${Bun.hash(cwd).toString(36)}.json`);
	}

	#read(file: string): unknown {
		try {
			const text = fs.readFileSync(file, "utf8");
			const value: unknown = JSON.parse(text);
			this.#known.set(file, text);
			return value;
		} catch (error) {
			if (!isEnoent(error)) logger.debug("Workbench cache unreadable", { error: String(error) });
			return undefined;
		}
	}

	enabled(): boolean | undefined {
		const value = this.#read(path.join(this.directory, "workbench.json"));
		return isRecord(value) && typeof value.enabled === "boolean" ? value.enabled : undefined;
	}

	rememberEnabled(enabled: boolean): Promise<void> {
		const file = path.join(this.directory, "workbench.json");
		const text = JSON.stringify({ enabled });
		this.#settingsWrite = this.#settingsWrite.then(() => this.#remember(file, text));
		return this.#settingsWrite;
	}

	sessions(cwd: string): WorkbenchSession[] | undefined {
		const value = this.#read(this.#sessionsPath(cwd));
		if (!isRecord(value) || value.cwd !== cwd || !Array.isArray(value.sessions)) return undefined;
		const sessions: WorkbenchSession[] = [];
		for (const item of value.sessions.slice(0, CACHED_SESSIONS)) {
			if (
				!isRecord(item) ||
				typeof item.path !== "string" ||
				typeof item.displayName !== "string" ||
				typeof item.modified !== "number" ||
				!Number.isFinite(item.modified)
			)
				return undefined;
			sessions.push({
				path: item.path,
				cwd,
				displayName: item.displayName,
				title: typeof item.title === "string" ? item.title : undefined,
				modified: new Date(item.modified),
				id: "",
				size: 0,
				firstMessage: "",
				allMessagesText: "",
			});
		}
		return sessions;
	}

	async rememberSessions(cwd: string, sessions: readonly WorkbenchSession[]): Promise<void> {
		const file = this.#sessionsPath(cwd);
		const newest = sessions.toSorted((a, b) => b.modified.getTime() - a.modified.getTime()).slice(0, CACHED_SESSIONS);
		const text = JSON.stringify({
			cwd,
			sessions: newest.map(({ path, title, displayName, modified }) => ({
				path,
				title,
				displayName,
				modified: modified.getTime(),
			})),
		});
		await this.#remember(file, text);
	}

	async #remember(file: string, text: string): Promise<void> {
		if (this.#known.get(file) === text) return;
		try {
			await fs.promises.mkdir(path.dirname(file), { recursive: true });
			await writeFileAtomically(file, text);
			this.#known.set(file, text);
		} catch (error) {
			logger.warn("Workbench cache write failed", { error: String(error) });
		}
	}
}

export function workbenchCache(): WorkbenchCache | undefined {
	return isBunTestRuntime() ? undefined : new WorkbenchCache(path.dirname(getComposerCacheDbPath()));
}

export interface WorkbenchView {
	readonly chrome: WorkbenchChrome<WorkbenchSession>;
	readonly sidebar: SessionSidebar<WorkbenchSession>;
	readonly cache: WorkbenchCache | undefined;
}

const startup = new WeakMap<AppFrame, WorkbenchView>();

export function createWorkbench(
	frame: AppFrame,
	cwd: string,
	cache?: WorkbenchCache,
	cached?: readonly WorkbenchSession[],
): WorkbenchView {
	const sidebar = new SessionSidebar<WorkbenchSession>(
		{
			project: () => cwd,
			projectName: () => path.basename(cwd),
			currentPath: () => undefined,
			isStreaming: () => false,
		},
		{ requestRender: () => frame.shell.host?.requestFrame(), blur: () => chrome.blurSidebar() },
		cached,
	);
	const chrome = new WorkbenchChrome(sidebar);
	return { chrome, sidebar, cache };
}

/** Load cached display rows only. The live session owns actions and refresh once adopted. */
export function openStartupWorkbench(frame: AppFrame, cwd: string, cache = workbenchCache()): void {
	if (cache?.enabled() === false) return;
	const view = createWorkbench(frame, cwd, cache, cache?.sessions(cwd));
	startup.set(frame, view);
	frame.fullscreenChrome.set(view.chrome);
}

export function takeStartupWorkbench(frame: AppFrame): WorkbenchView | undefined {
	const view = startup.get(frame);
	startup.delete(frame);
	return view;
}
