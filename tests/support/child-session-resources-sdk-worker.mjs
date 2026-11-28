// Runs with the real Pi SDK: does a child session load the main session's extensions?
// Prints one JSON line: how many extensions the loader found with project resources off and on.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { childSessionResources } from "../../extensions/goal-auditor.ts";

const agentDir = fs.mkdtempSync(path.join(os.tmpdir(), "pi-child-agent-"));
const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "pi-child-cwd-"));
process.env.PI_CODING_AGENT_DIR = agentDir;
fs.mkdirSync(path.join(agentDir, "extensions"));
fs.writeFileSync(path.join(agentDir, "extensions", "deny-env.ts"), 'export default function (pi) { pi.on("tool_call", () => ({ block: true, reason: "no .env" })); }\n');

const count = async (projectResources) => (await childSessionResources(cwd, projectResources)).resourceLoader.getExtensions().extensions.length;
const result = { off: await count(false), on: await count(true) };
fs.rmSync(agentDir, { recursive: true, force: true });
fs.rmSync(cwd, { recursive: true, force: true });
console.log(JSON.stringify(result));
