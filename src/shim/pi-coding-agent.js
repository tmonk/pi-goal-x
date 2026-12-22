// The few things the extension takes from @earendil-works/pi-coding-agent at run time. Pi Roam loads no pi packages,
// so the engine is built against this file.
import { homedir } from "node:os";
import { join } from "node:path";

export const defineTool = (tool) => tool;
export const getAgentDir = () => process.env.PI_CODING_AGENT_DIR || join(homedir(), ".pi", "agent");
export const getMarkdownTheme = () => ({});
export const createExtensionRuntime = () => ({ extensions: [], errors: [], runtime: {} });
export class DefaultResourceLoader {
	async reload() {}
}
export class SessionManager {
	static inMemory() { return new SessionManager(); }
}
export class SettingsManager {
	static inMemory() { return new SettingsManager(); }
	static create() { return new SettingsManager(); }
}
export class ModelRuntime {}
export class ModelRegistry {}
export async function createAgentSession() {
	throw new Error("Auditor and Oracle sessions are not available on Pi Roam yet.");
}
