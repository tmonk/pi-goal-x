#!/usr/bin/env node
// Runs the Pi Roam plugin's tests (roam/tests) on a real Pi Roam server. Pi Roam brings newer versions of Pi's
// packages than the extension is developed against, so the plugin and the shared core are copied to a folder of their own. Needs Node 26.15+.
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const { peerDependencies } = JSON.parse(readFileSync(join(root, "roam/package.json"), "utf8"));
const roam = peerDependencies["@earendil-works/pi-roam"].replace("^", "");
const dir = join(tmpdir(), `pi-goal-x-roam-${roam}`);
const repo = join(dir, "repo");
const plugin = join(repo, "roam");
const npm = (cwd) => execFileSync("npm", ["install", "--omit=dev", "--legacy-peer-deps", "--ignore-scripts", "--no-audit", "--no-fund"], { cwd, stdio: "inherit" });
const write = (path, value) => writeFileSync(path, JSON.stringify(value, null, 2));

// Pi Roam sits beside the plugin, never inside it: Pi Roam's own plugins may not lie within another plugin.
rmSync(repo, { recursive: true, force: true });
mkdirSync(plugin, { recursive: true });
write(join(dir, "package.json"), { private: true, type: "module", dependencies: { "@earendil-works/pi-roam": roam } });
if (!existsSync(join(dir, "node_modules/@earendil-works/pi-roam"))) npm(dir);

execFileSync(process.execPath, [join(root, "scripts/build-roam.mjs")], { stdio: "inherit" });
cpSync(join(root, "extensions"), join(repo, "extensions"), { recursive: true });
for (const name of ["package.json", "plugin.json", "README.md", "CHANGELOG.md", "src", "dist", "tests"]) {
	cpSync(join(root, "roam", name), join(plugin, name), { recursive: true });
}

// Type check the plugin against Pi Roam's own types. Shared files under extensions/ are left to `npm run check`,
// which has Pi's types; here they are not installed.
write(join(plugin, "tsconfig.json"), {
	compilerOptions: { target: "es2024", module: "nodenext", jsx: "react-jsx", lib: ["es2024", "dom"], strict: true, noEmit: true, allowImportingTsExtensions: true, skipLibCheck: true },
	include: ["src", "tests"],
});
const tsc = spawnSync(join(root, "node_modules/.bin/tsc"), ["-p", "."], { cwd: plugin, encoding: "utf8" });
const errors = `${tsc.stdout}`.split("\n").filter((line) => /^(src|tests)\//.test(line));
if (tsc.error || errors.length > 0) throw new Error(`type errors in the Pi Roam plugin:\n${errors.join("\n") || tsc.error}`);

const run = (env) => execFileSync(process.execPath, ["--import", "@earendil-works/pi-roam/v1/testing/register", "--test", "tests/*.test.ts"], { cwd: plugin, stdio: "inherit", env: { ...process.env, PI_GOAL_X_ROOT: root, ...env } });
run({});
// Again as for a session on another machine: the goal files are worked on in a copy and written back.
run({ PI_GOAL_X_TEST_COPY: "1" });
