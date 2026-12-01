import * as logger from "@oh-my-pi/pi-utils/logger";
import { sanitizeText } from "@oh-my-pi/pi-utils/sanitize-text";
import type { KeyEvent } from "../../events";
import { replaceTabs, truncate, visibleWidth } from "../../text/width";
import type { Theme } from "../../theme/contract";

export interface SidebarSession {
	readonly path: string;
	readonly displayName: string;
	readonly title?: string;
	readonly modified: Date;
}

export interface SidebarDeps<Row extends SidebarSession> {
	project(): string;
	projectName(): string;
	currentPath(): string | undefined;
	isStreaming(): boolean;
	listSessions?(): Promise<readonly Row[]>;
	rank?(sessions: readonly Row[], query: string): readonly Row[];
	switchTo?(path: string): Promise<void>;
	newSession?(): Promise<void>;
}

interface SidebarEvents {
	requestRender(): void;
	blur(): void;
}

export const ABORT_CONFIRM_MS = 3000;
const HEADER_ROWS = 2;
const FOOTER_ROWS = 1;
const NEW_SESSION = "\0new";

function relativeTime(date: Date, now: number): string {
	const minutes = Math.floor((now - date.getTime()) / 60_000);
	if (!Number.isFinite(minutes) || minutes < 1) return "now";
	if (minutes < 60) return `${minutes}m`;
	if (minutes < 1440) return `${Math.floor(minutes / 60)}h`;
	return `${Math.floor(minutes / 1440)}d`;
}

function label(text: string): string {
	return replaceTabs(sanitizeText(text))
		.replaceAll("\uFE0F", "")
		.replace(/[\r\n]/g, " ");
}

export class SessionSidebar<Row extends SidebarSession> {
	#project: string;
	#sessions: readonly Row[] | undefined;
	#paths = new Set<string>();
	#visible = false;
	#dirty = true;
	#loading = false;
	#failed = false;
	#selected: string | undefined;
	#top = 0;
	#rows = 0;
	#reveal = false;
	#query: string | undefined;
	#matches: readonly Row[] | undefined;
	#armed: { key: string; until: number } | undefined;
	#busy = false;

	constructor(
		private deps: SidebarDeps<Row>,
		private readonly events: SidebarEvents,
		cached?: readonly Row[],
	) {
		this.#project = deps.project();
		if (cached) this.#setSessions(cached);
	}

	rebind(deps: SidebarDeps<Row>): void {
		this.deps = deps;
		this.#syncProject();
		this.#matches = undefined;
		this.refresh();
	}

	setVisible(visible: boolean): void {
		if (this.#visible === visible) return;
		this.#visible = visible;
		if (visible) this.refresh();
		else this.blur();
	}

	refresh(): void {
		this.#syncProject();
		this.#dirty = true;
		if (this.#visible && !this.#loading && this.deps.listSessions) void this.#load();
	}

	#syncProject(): boolean {
		const project = this.deps.project();
		if (project === this.#project) return false;
		this.#project = project;
		this.#sessions = undefined;
		this.#paths.clear();
		this.#failed = false;
		this.blur();
		this.events.blur();
		this.#selected = undefined;
		this.#top = 0;
		this.#dirty = true;
		return true;
	}

	#setSessions(sessions: readonly Row[]): boolean {
		const sorted = sessions.toSorted((a, b) => b.modified.getTime() - a.modified.getTime());
		const previous = this.#sessions;
		const changed =
			this.#failed ||
			!previous ||
			previous.length !== sorted.length ||
			sorted.some((s, i) => {
				const old = previous[i]!;
				return (
					s.path !== old.path ||
					s.displayName !== old.displayName ||
					s.title !== old.title ||
					s.modified.getTime() !== old.modified.getTime()
				);
			});
		this.#failed = false;
		this.#sessions = sorted;
		if (changed) this.#paths = new Set(sorted.map(row => row.path));
		const matches = this.#matches;
		this.#matches = undefined;
		if (changed || !matches || !this.#query) return changed;
		const ranked = (this.#matches = this.deps.rank?.(sorted, this.#query) ?? []);
		return ranked.length !== matches.length || ranked.some((row, i) => row.path !== matches[i]?.path);
	}

	async #load(): Promise<void> {
		this.#loading = true;
		try {
			while (this.#visible && this.#dirty) {
				this.#dirty = false;
				const deps = this.deps;
				const project = this.#project;
				if (!deps.listSessions) break;
				try {
					const rows = await deps.listSessions();
					if (this.#syncProject()) this.events.requestRender();
					if (this.deps === deps && this.#project === project && this.#setSessions(rows))
						this.events.requestRender();
				} catch (error) {
					logger.warn("Workbench failed to list sessions", { error: String(error) });
					if (this.#syncProject()) this.events.requestRender();
					if (this.deps === deps && this.#project === project && !this.#failed) {
						this.#failed = true;
						this.events.requestRender();
					}
				}
			}
		} finally {
			this.#loading = false;
		}
	}

	blur(): void {
		if (this.#query !== undefined) {
			this.#query = undefined;
			this.#matches = undefined;
			this.#selected = undefined;
		}
		this.#armed = undefined;
	}

	reveal(): void {
		this.#reveal = true;
	}

	#setQuery(query: string): void {
		this.#query = query;
		this.#matches = undefined;
		this.#selected = undefined;
		this.#top = 0;
		this.reveal();
	}

	handleKey(key: KeyEvent, now = Date.now()): boolean {
		if (key.kind === "release" || /(?:^|\+)(?:ctrl|alt|super)\+/u.test(key.id)) return false;
		const query = this.#query;
		const text = key.text;
		if (key.id === "escape") this.events.blur();
		else if (key.id === "enter") {
			if (key.kind === "press") {
				const list = this.#list();
				this.#open(list[this.#selectedIndex(list)], now);
			}
		} else if (key.id === "up" || key.id === "down" || key.id === "pageUp" || key.id === "pageDown") {
			const list = this.#list();
			const step = key.id.startsWith("page") ? Math.max(1, this.#rows) : 1;
			const delta = key.id === "up" || key.id === "pageUp" ? -step : step;
			this.#selected = list[Math.min(list.length - 1, Math.max(0, this.#selectedIndex(list) + delta))]?.path;
			this.reveal();
		} else if (query !== undefined && key.id === "backspace") this.#setQuery(Array.from(query).slice(0, -1).join(""));
		else if (text === undefined) return true;
		else if (query !== undefined) this.#setQuery(query + text);
		else if (text === "/") this.#setQuery("");
		else if (text === "n" && key.kind === "press" && this.deps.newSession)
			this.#confirm(NEW_SESSION, this.deps.newSession, now);
		this.events.requestRender();
		return true;
	}

	paste(text: string): void {
		if (this.#query === undefined) return;
		this.#setQuery(this.#query + label(text));
		this.events.requestRender();
	}

	click(row: number, now = Date.now()): void {
		const index = row - HEADER_ROWS;
		if (index < 0 || index >= this.#rows) return;
		const session = this.#list()[this.#top + index];
		if (!session) return;
		this.#selected = session.path;
		this.#open(session, now);
		this.events.requestRender();
	}

	scroll(direction: number): void {
		this.#top = Math.max(0, Math.min(this.#top + direction * 3, this.#list().length - this.#rows));
		this.#reveal = false;
		this.events.requestRender();
	}

	#open(session: SidebarSession | undefined, now: number): void {
		if (!session || !this.deps.switchTo) return;
		if (session.path === this.deps.currentPath()) {
			this.events.blur();
			return;
		}
		const switchTo = this.deps.switchTo;
		this.#confirm(session.path, () => switchTo(session.path), now);
	}

	#confirm(key: string, action: () => Promise<void>, now: number): void {
		if (this.#busy) return;
		const armed = this.#armed;
		if (this.deps.isStreaming() && !(armed?.key === key && now < armed.until)) {
			this.#armed = { key, until: now + ABORT_CONFIRM_MS };
			return;
		}
		this.#armed = undefined;
		this.#busy = true;
		void action()
			.then(
				() => this.events.blur(),
				error => logger.warn("Workbench failed to change the session", { error: String(error) }),
			)
			.finally(() => {
				this.#busy = false;
				this.refresh();
				this.events.requestRender();
			});
	}

	get animating(): boolean {
		return this.deps.isStreaming();
	}

	render(
		width: number,
		height: number,
		focused: boolean,
		theme: Theme,
		now: number,
		focusKey: string,
		spinner?: string,
	): string[] {
		const list = this.#list();
		this.#rows = Math.max(0, height - HEADER_ROWS - FOOTER_ROWS);
		const selected = focused || this.#reveal ? this.#selectedIndex(list) : -1;
		if (this.#reveal && this.#rows > 0) {
			this.#reveal = false;
			if (selected < this.#top) this.#top = selected;
			else if (selected >= this.#top + this.#rows) this.#top = selected - this.#rows + 1;
		}
		this.#top = Math.max(0, Math.min(this.#top, list.length - this.#rows));

		const project = theme.style("strong", label(this.deps.projectName()));
		const lines = [
			truncate(`${project} ${theme.fg("dim", String(list.length))}`, width),
			theme.fg("dim", "─".repeat(width)),
		];
		const current = this.deps.currentPath();
		for (let i = 0; i < this.#rows; i++) {
			const row = list[this.#top + i];
			if (!row) {
				const empty = this.#failed
					? "会话列表加载失败"
					: !this.#sessions
						? "加载中…"
						: this.#query
							? "无匹配会话"
							: "暂无会话";
				lines.push(i === 0 ? theme.fg("dim", empty) : "");
				continue;
			}
			const time = relativeTime(row.modified, now);
			const active = row.path === current;
			const marker = active ? spinner || "●" : " ";
			const nameWidth = Math.max(1, width - visibleWidth(marker) - visibleWidth(time) - 2);
			const name = truncate(label(row.displayName), nameWidth, "…", true);
			const text = `${active ? theme.fg("accent", marker) : marker} ${name} ${theme.fg("dim", time)}`;
			lines.push(focused && this.#top + i === selected ? theme.style("inverse", text) : text);
		}
		const armed = this.#armed;
		const footer =
			armed && now < armed.until
				? theme.fg("warning", "再次确认将中止当前回合")
				: this.#query !== undefined
					? `/${this.#query}`
					: theme.fg("dim", focused ? "/ 过滤  n 新建" : focusKey ? `${focusKey} 选择` : "");
		lines.push(truncate(footer, width));
		return lines.slice(0, height);
	}

	#list(): readonly SidebarSession[] {
		if (this.#syncProject()) this.refresh();
		const rows = this.#sessions ?? [];
		if (this.#query !== undefined) {
			return this.#query ? (this.#matches ??= this.deps.rank?.(rows, this.#query) ?? []) : rows;
		}
		const current = this.deps.currentPath();
		return current && this.#sessions && !this.#paths.has(current)
			? [{ path: current, displayName: "新会话", modified: new Date() }, ...rows]
			: rows;
	}

	#selectedIndex(rows: readonly SidebarSession[]): number {
		const current = this.#selected ?? (this.#query === undefined ? this.deps.currentPath() : undefined);
		return Math.max(
			0,
			rows.findIndex(row => row.path === current),
		);
	}
}
