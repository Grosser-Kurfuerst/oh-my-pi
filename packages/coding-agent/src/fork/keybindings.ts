import type { KeybindingDefinitions } from "../config/keybindings/tui-keybindings";

export const FORK_KEYBINDINGS = {
	"fork.workbench.sidebar": {
		defaultKeys: "f2",
		description: "Focus or hide the workbench session sidebar",
	},
	"fork.workbench.toggle": {
		defaultKeys: "ctrl+n",
		description: "Toggle fullscreen and inline for the current session",
	},
} as const satisfies KeybindingDefinitions;
