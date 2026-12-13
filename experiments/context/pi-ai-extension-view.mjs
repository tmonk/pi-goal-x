/**
 * Older release code imports `Type` and `StringEnum` from `@earendil-works/pi-ai`. Pi 1.10 no longer
 * exports them there, but gives extensions a view of pi-ai that still does (pi-ai-extension-view.js).
 * Load that view for the old code, as Pi does. With a Pi that still exports `Type`, nothing changes.
 */
import { register } from "node:module";

const ai = await import("@earendil-works/pi-ai");
if (!("Type" in ai)) {
	const view = new URL("core/extensions/pi-ai-extension-view.js", import.meta.resolve("@earendil-works/pi-coding-agent")).href;
	register(`data:text/javascript,${encodeURIComponent(`export async function resolve(specifier, context, next) { return specifier === "@earendil-works/pi-ai" ? { url: ${JSON.stringify(view)}, shortCircuit: true } : next(specifier, context); }`)}`);
}
