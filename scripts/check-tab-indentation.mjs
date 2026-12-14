// TypeScript sources indent with tabs. Spaces stay allowed inside strings, template
// literals and block comments (their continuation lines). Run by `npm run lint`.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const skip = new Set(["node_modules", "dist", "experiments", "specs", "docs", ".pi", ".git"]);

function* tsFiles(dir) {
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		if (skip.has(entry.name)) continue;
		const full = path.join(dir, entry.name);
		if (entry.isDirectory()) yield* tsFiles(full);
		else if (entry.name.endsWith(".ts")) yield full;
	}
}

/** Line numbers that start inside a string, template literal or block comment. */
function continuationLines(text) {
	const exempt = new Set();
	let line = 1;
	let mode = "code";
	let quote = "";
	let braces = []; // template `${` nesting
	for (let i = 0; i < text.length; i++) {
		const ch = text[i];
		const next = text[i + 1];
		if (ch === "\n") {
			line++;
			if (mode === "block" || mode === "template") exempt.add(line);
			else if (mode === "line") mode = "code";
			continue;
		}
		if (mode === "block") { if (ch === "*" && next === "/") { mode = "code"; i++; } continue; }
		if (mode === "line") continue;
		if (mode === "string") {
			if (ch === "\\") i++;
			else if (ch === quote) mode = "code";
			continue;
		}
		if (mode === "template") {
			if (ch === "\\") i++;
			else if (ch === "`") mode = "code";
			else if (ch === "$" && next === "{") { braces.push(1); mode = "code"; i++; }
			continue;
		}
		if (ch === "/" && next === "*") { mode = "block"; i++; }
		else if (ch === "/" && next === "/") mode = "line";
		else if (ch === "'" || ch === '"') { mode = "string"; quote = ch; }
		else if (ch === "`") mode = "template";
		else if (ch === "{" && braces.length) braces[braces.length - 1]++;
		else if (ch === "}" && braces.length && --braces[braces.length - 1] === 0) { braces.pop(); mode = "template"; }
	}
	return exempt;
}

let failures = 0;
for (const file of tsFiles(root)) {
	const text = readFileSync(file, "utf8");
	const exempt = continuationLines(text);
	text.split("\n").forEach((content, index) => {
		if (!exempt.has(index + 1) && /^\t* +\S/.test(content)) {
			console.error(`${path.relative(root, file)}:${index + 1}: Indent with tabs.`);
			failures++;
		}
	});
}
process.exit(failures ? 1 : 0);
