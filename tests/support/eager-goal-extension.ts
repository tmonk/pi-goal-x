import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import goalExtension from "../../extensions/goal-shell.ts";
import * as engine from "../../extensions/goal-engine.ts";

/** The extension with its engine built at once, so a test can reach `pi._goalCore`. The lazy path has its own tests. */
export default function eagerGoalExtension(pi: ExtensionAPI, dependencies: Parameters<typeof goalExtension>[1] = {}): void | Promise<void> {
	return goalExtension(pi, dependencies, engine);
}
