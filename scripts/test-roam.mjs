#!/usr/bin/env node
// Runs the Pi Roam plugin's tests (tests/roam) on a real Pi Roam server. Pi Roam brings newer versions of Pi's
// packages than the extension is developed against, so the plugin is copied to a folder of its own. Needs Node 26.15+.
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const { peerDependencies, dependencies } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const roam = peerDependencies["@earendil-works/pi-roam"].replace("^", "");
const dir = join(tmpdir(), `pi-goal-x-roam-${roam}`);
const plugin = join(dir, "plugin");
const npm = (cwd) => execFileSync("npm", ["install", "--omit=dev", "--legacy-peer-deps", "--ignore-scripts", "--no-audit", "--no-fund"], { cwd, stdio: "inherit" });
const write = (path, value) => writeFileSync(path, JSON.stringify(value, null, 2));

// Pi Roam sits beside the plugin, never inside it: Pi Roam's own plugins may not lie within another plugin.
mkdirSync(plugin, { recursive: true });
write(join(dir, "package.json"), { private: true, type: "module", dependencies: { "@earendil-works/pi-roam": roam } });
if (!existsSync(join(dir, "node_modules/@earendil-works/pi-roam"))) npm(dir);

execFileSync(process.execPath, [join(root, "scripts/build-roam.mjs")], { stdio: "inherit" });
for (const name of ["plugin.json", "README.md", "CHANGELOG.md", "src", "dist/roam", "tests/roam"]) {
	rmSync(join(plugin, name), { recursive: true, force: true });
	cpSync(join(root, name), join(plugin, name), { recursive: true });
}
// Installed the way Pi Roam installs a plugin: dependencies only, no peers.
write(join(plugin, "package.json"), { name: "pi-goal-x", type: "module", dependencies, peerDependencies: { "@earendil-works/pi-roam": `^${roam}` } });
npm(plugin);

// Type check the plugin against Pi Roam's own types. Shared files under extensions/ are left to `npm run check`,
// which has Pi's types; here they are not installed.
write(join(plugin, "tsconfig.json"), {
	compilerOptions: { target: "es2024", module: "nodenext", strict: true, noEmit: true, jsx: "react-jsx", lib: ["es2024", "dom"], allowImportingTsExtensions: true, skipLibCheck: true },
	include: ["src", "tests/roam"],
});
const tsc = spawnSync(join(root, "node_modules/.bin/tsc"), ["-p", "."], { cwd: plugin, encoding: "utf8" });
const errors = `${tsc.stdout}`.split("\n").filter((line) => /^(src|tests)\//.test(line));
if (tsc.error || errors.length > 0) throw new Error(`type errors in the Pi Roam plugin:\n${errors.join("\n") || tsc.error}`);

execFileSync(process.execPath, ["--import", "@earendil-works/pi-roam/v1/testing/register", "--test", "tests/roam/*.test.ts"], { cwd: plugin, stdio: "inherit" });
