import { expect, it } from "bun:test";
import { KeybindingsManager } from "../src/config/keybindings/keybindings";
import { formatKeyHint } from "../src/ui/keys/hints";
import { buildHotkeysMarkdown } from "../src/ui/keys/hotkeys";

it("shows effective Workbench bindings and marks an unbound action disabled", () => {
	const keybindings = KeybindingsManager.inMemory({
		"fork.workbench.sidebar": "alt+b",
		"fork.workbench.toggle": [],
	});
	const reference = buildHotkeysMarkdown(keybindings).split("**Workbench**\n")[1];
	expect(reference).toContain(`| \`${formatKeyHint("alt+b")}\` | Focus or hide the workbench session sidebar |`);
	expect(reference).toContain("| `Disabled` | Toggle fullscreen and inline for the current session |");
	expect(reference).not.toContain(`\`${formatKeyHint("f2")}\``);
});
