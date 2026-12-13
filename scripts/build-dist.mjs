/**
 * Compiles the extension to plain JavaScript in dist/, so that the first start
 * after an install does not have to transpile 600 KB of TypeScript. It runs on
 * `npm pack` (prepack). dist/ is not in git. extensions/goal.ts loads it when it
 * is there and falls back to the TypeScript source when it is not.
 *
 * pi's own packages are not bundled: the installer hands pi's copies to the
 * build output, so there is still one Text, one Type and one SessionManager.
 * That includes `typebox`, which pi provides to extensions.
 */
import { build } from "esbuild";
import { rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const PI_PACKAGES = /^(@earendil-works\/|typebox$)/;

const piFromHost = {
	name: "pi-from-host",
	setup(b) {
		b.onResolve({ filter: PI_PACKAGES }, args => ({ path: args.path, namespace: "pi-host" }));
		b.onLoad({ filter: /.*/, namespace: "pi-host" }, async args => {
			const names = Object.keys(await import(args.path)).filter(name => name !== "default");
			// `globalThis.Symbol`: typebox exports a `Symbol` builder, which would hide the global one here.
			const lines = [`const m = globalThis[globalThis.Symbol.for("pi-goal-x.host")][${JSON.stringify(args.path)}];`];
			for (const name of names) lines.push(`export const ${name} = m.${name};`);
			return { contents: lines.join("\n"), loader: "js", resolveDir: root };
		});
	},
};

export async function buildDist(out = path.join(root, "dist")) {
	rmSync(out, { recursive: true, force: true });
	await build({
		entryPoints: { shell: path.join(root, "extensions/goal-shell.ts") },
		outdir: out,
		bundle: true,
		splitting: true,
		format: "esm",
		platform: "node",
		target: "node22",
		chunkNames: "chunk-[hash]",
		sourcemap: "linked",
		minify: true,
		plugins: [piFromHost],
		logLevel: "warning",
	});
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await buildDist(process.argv[2]);
