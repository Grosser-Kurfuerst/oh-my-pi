import { register } from "../config/registry";

export const cfgWorkbenchEnabled = register({
	id: "fork.workbench.enabled",
	type: "boolean",
	default: true,
	ui: {
		tab: "appearance",
		group: "Display",
		label: "Workbench",
		description: "Show the session sidebar and prompt navigation rail in fullscreen.",
	},
});
