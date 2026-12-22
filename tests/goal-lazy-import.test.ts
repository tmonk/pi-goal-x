import assert from "node:assert/strict";
import * as fs from "node:fs";
import { createRequire } from "node:module";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const extensions = fileURLToPath(new URL("../extensions/", import.meta.url));

test("every lazy import waits its turn", () => {
	// goal.ts imports the shell once, before anything else runs.
	for (const name of fs.readdirSync(extensions, { recursive: true, encoding: "utf8" })) {
		if (!name.endsWith(".ts") || name === "goal.ts") continue;
		const source = fs.readFileSync(path.join(extensions, name), "utf8");
		for (const [index, line] of source.split("\n").entries()) {
			const bare = line.replace(/inTurn\(\(\) => import\(/g, "").match(/(?<!typeof |: |<|\| |as )\bimport\("\./);
			assert.ok(!bare, `${name}:${index + 1} imports outside inTurn()`);
		}
	}
});

test("two first uses of a lazy file under pi's loader both get it whole", async () => {
	// pi loads extensions with jiti, which hands a second caller a half built module.
	const piMain = createRequire(import.meta.url).resolve.paths("jiti")!;
	const nested = path.join(extensions, "../node_modules/@earendil-works/pi-coding-agent/node_modules/jiti");
	const jitiDir = [nested, ...piMain.map(dir => path.join(dir, "jiti"))].find(dir => fs.existsSync(dir))!;
	const { createJiti } = await import(pathToFileURL(path.join(jitiDir, "lib/jiti.mjs")).href);
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "goal-lazy-"));
	try {
		const startup = pathToFileURL(path.join(extensions, "goal-startup.ts")).pathname;
		fs.writeFileSync(path.join(dir, "dep.ts"), "export const dep = 1;\n");
		fs.writeFileSync(path.join(dir, "lazy.ts"), `import { dep } from "./dep.ts";\nconst pending: number[] = [];\nexport function use() { return pending.push(dep); }\n`);
		fs.writeFileSync(path.join(dir, "main.ts"), `import { inTurn } from "${startup}";\nconst use = () => inTurn(() => import("./lazy.ts")).then(m => m.use());\nexport default () => Promise.all([use(), use()]);\n`);
		const jiti = createJiti(import.meta.url, { moduleCache: false, tryNative: false });
		const main = await jiti.import(path.join(dir, "main.ts"), { default: true }) as () => Promise<number[]>;
		assert.deepEqual(await main(), [1, 2]);
	} finally {
		fs.rmSync(dir, { recursive: true, force: true });
	}
});
