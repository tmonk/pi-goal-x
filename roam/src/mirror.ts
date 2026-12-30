// Goal files for a session that works on another machine. The goal core reads and writes files here, so the folder's
// goal files are copied from the machine before the core looks, and what it changed is copied back.
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import type { BACKGROUND_CONTEXT } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/worker";

type Context = typeof BACKGROUND_CONTEXT;

/** What the core reads in a project and in the machine's agent folder. Folders end with `/`. */
export const PROJECT_FILES = [".pi/goals/", ".pi/goal-templates/", ".pi/pi-goal-x-settings.json"];
export const AGENT_FILES = ["pi-goal-x-settings.json", "pi-goal-x-trusted-verify.json", "goal-templates/"];
/** Finished goals are written, never read back, and pile up. Locks belong to the computer that holds them. */
const SKIPPED = new Set(["archived", ".locks", ".recovery-backup"]);

/** pi's cache of the open goals. It is dropped after a change, so that pi reads the goal files again. */
export const PROJECT_CACHE = ".pi/.goals-pool-snapshot.json";

/** A file as both sides last had it. `stamp` is the machine's size and time, to see a change there. */
type Synced = { stamp: string; text: string };

export class Mirror {
	private readonly synced = new Map<string, Synced>();
	/** One copy at a time: a pull must not run over a push. */
	private queue: Promise<unknown> = Promise.resolve();
	private started = false;

	env: ExecutionEnv;
	readonly folder: string;
	readonly dir: string;
	private readonly shared: string[];
	private readonly cache: string | undefined;

	/** `shared` and `cache` are paths under `folder`. */
	constructor(env: ExecutionEnv, folder: string, dir: string, shared = PROJECT_FILES, cache: string | undefined = PROJECT_CACHE) {
		this.env = env;
		this.folder = folder;
		this.dir = dir;
		this.shared = shared;
		this.cache = cache;
	}

	/** Brings over what changed on the machine, and says if anything had. Throws when the machine can't be read. */
	pull(context: Context): Promise<boolean> {
		return this.inTurn(async () => {
			// A copy an earlier worker left says nothing about the machine now, and pushing it would bring back what was
			// deleted there.
			if (!this.started) for (const path of this.shared) await rm(join(this.dir, path), { recursive: true, force: true });
			this.started = true;
			const found = new Map<string, string>();
			for (const path of this.shared) await this.list(path.replace(/\/$/, ""), path.endsWith("/"), found, context);
			let changed = false;
			for (const [path, stamp] of found) {
				if (this.synced.get(path)?.stamp === stamp) continue;
				const text = await this.env.readTextFile(this.there(path), context);
				if (!text.ok) throw text.error;
				changed = true;
				await this.keep(path, text.value);
				this.synced.set(path, { stamp, text: text.value });
			}
			for (const path of [...this.synced.keys()]) {
				if (found.has(path)) continue;
				await rm(join(this.dir, path), { force: true });
				this.synced.delete(path);
				changed = true;
			}
			// The core's own cache of the goals in this copy is from before, and it trusts it while no file is added or gone.
			if (changed && this.cache) await rm(join(this.dir, this.cache), { force: true });
			return changed;
		});
	}

	/**
	 * Copies back what the core changed. A file that changed on the machine meanwhile keeps the machine's version:
	 * those are returned.
	 */
	push(context: Context): Promise<string[]> {
		return this.inTurn(async () => {
			const here = new Map<string, string>();
			for (const path of this.shared) await this.read(path.replace(/\/$/, ""), here);
			const kept: string[] = [];
			const changed = [...new Set([...here.keys(), ...this.synced.keys()])].filter((path) => here.get(path) !== this.synced.get(path)?.text);
			// New and changed files first, so a goal moved to the archive is never in neither place.
			changed.sort((a, b) => Number(!here.has(a)) - Number(!here.has(b)));
			for (const path of changed) {
				const text = here.get(path);
				const before = this.synced.get(path);
				if ((await this.stamp(path, context)) !== before?.stamp) {
					kept.push(path);
					// Forgotten, so the next pull brings the machine's version over.
					this.synced.delete(path);
					await rm(join(this.dir, path), { force: true });
					continue;
				}
				if (text === undefined) {
					const removed = await this.env.remove(this.there(path), { force: true }, context);
					if (!removed.ok) throw removed.error;
					this.synced.delete(path);
					continue;
				}
				await this.env.createDir(this.there(dirname(path)), { recursive: true }, context);
				// Renamed into place, as pi writes: pi there never reads half a file.
				const temporary = this.there(`${dirname(path)}/.${basename(path)}.roam-tmp`);
				const written = await this.env.writeFile(temporary, text, context);
				if (!written.ok) throw written.error;
				const renamed = await this.env.renameFile(temporary, this.there(path), context);
				if (!renamed.ok) throw renamed.error;
				this.synced.set(path, { stamp: (await this.stamp(path, context))!, text });
			}
			if (this.cache && changed.length > kept.length) await this.env.remove(this.there(this.cache), { force: true }, context);
			return kept;
		});
	}

	private inTurn<T>(work: () => Promise<T>): Promise<T> {
		const next = this.queue.then(work);
		this.queue = next.catch(() => {});
		return next;
	}

	/** A path on the machine, which takes `/` on every system. */
	private there(path: string) {
		return `${this.folder.replace(/[\\/]$/, "")}/${path}`;
	}

	private async stamp(path: string, context: Context) {
		const info = await this.env.fileInfo(this.there(path), context);
		if (info.ok) return `${info.value.size}:${info.value.mtimeMs}`;
		if (info.error.code === "not_found") return undefined;
		throw info.error;
	}

	/** The machine's files at `path`, with their stamps. */
	private async list(path: string, folder: boolean, found: Map<string, string>, context: Context): Promise<void> {
		if (!folder) {
			const stamp = await this.stamp(path, context);
			if (stamp) found.set(path, stamp);
			return;
		}
		const entries = await this.env.listDir(this.there(path), context);
		if (!entries.ok) {
			if (entries.error.code === "not_found") return;
			throw entries.error;
		}
		for (const entry of entries.value) {
			const child = `${path}/${entry.name}`;
			if (entry.kind === "file") found.set(child, `${entry.size}:${entry.mtimeMs}`);
			else if (entry.kind === "directory" && !SKIPPED.has(entry.name)) await this.list(child, true, found, context);
		}
	}

	/** The files here under `path`, with their text. */
	private async read(path: string, here: Map<string, string>): Promise<void> {
		const full = join(this.dir, path);
		const entries = await readdir(full, { withFileTypes: true }).catch(async (error: NodeJS.ErrnoException) => {
			if (error.code === "ENOTDIR") here.set(path, await readFile(full, "utf8"));
			else if (error.code !== "ENOENT") throw error;
			return [];
		});
		for (const entry of entries) {
			const child = `${path}/${entry.name}`;
			// Finished goals are only written here, so they are copied over too. Locks are not.
			if (entry.isFile()) here.set(child, await readFile(join(this.dir, child), "utf8"));
			else if (entry.isDirectory() && entry.name !== ".locks") await this.read(child, here);
		}
	}

	private async keep(path: string, text: string) {
		await mkdir(dirname(join(this.dir, path)), { recursive: true });
		await writeFile(join(this.dir, path), text);
	}
}
