import type { KeybindingDefinitions } from "../config/keybindings/tui-keybindings";

export const FORK_KEYBINDINGS = {
	"fork.workbench.sidebar": {
		defaultKeys: "f2",
		description: "Focus or hide the workbench session sidebar",
	},
} as const satisfies KeybindingDefinitions;
