import type { KeybindingsManager } from "../config/keybindings/keybindings";
import type { HotkeyGroup } from "../ui/keys/hotkeys";
import { FORK_KEYBINDINGS } from "./keybindings";

export function workbenchHotkeys(keybindings: KeybindingsManager): HotkeyGroup {
	return {
		title: "Workbench",
		rows: [
			{
				keys: [{ keys: keybindings.keysFor("fork.workbench.sidebar") }],
				action: FORK_KEYBINDINGS["fork.workbench.sidebar"].description,
			},
			{
				keys: [{ keys: keybindings.keysFor("fork.workbench.toggle") }],
				action: FORK_KEYBINDINGS["fork.workbench.toggle"].description,
			},
		],
	};
}
