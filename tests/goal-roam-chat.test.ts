// A chat Pi Roam added to is read again by pi's own session manager, before pi goes on.
import { execFileSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

test("pi left open goes on from what Pi Roam added", () => {
	execFileSync(process.execPath, ["--experimental-strip-types", fileURLToPath(new URL("support/roam-chat-sdk-worker.ts", import.meta.url))], { stdio: "pipe" });
});
