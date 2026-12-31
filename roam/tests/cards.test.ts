// Question cards, on a real Pi Roam server with real session workers: a tool call that asks parks, the person answers
// the card, and the call goes on with the answer.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	BACKGROUND_CONTEXT as context,
	type Ctx,
	type FolderPath,
	idOf,
	type PiRoamPrincipal,
	Request,
	RequestInbox,
	type SessionId,
	sessionOf,
	ThingsList,
	until,
	uuidv7,
	Workspace,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, AgentKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	callAnswer,
	ids,
	owner as machineOwner,
	type PagePerson,
	TEST_MODEL_PROVIDER,
	type TestServer,
	testModelProvider,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { ChatsRemote, GoalRemote, PlaceChatsRemote } from "../src/contract.ts";

type Snapshot = { goal?: { status: { code: string } } } | null;
const ROOT = fileURLToPath(new URL("../", import.meta.url));
let t: TestServer;
let folder: FolderPath;
let owner: PagePerson;

beforeEach(async () => {
	folder = ids.folder(await mkdtemp(join(tmpdir(), "goal-cards-")));
	t = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER] }, context);
	owner = await machineOwner(t, context);
});
afterEach(async () => {
	await t?.close(context);
	await rm(folder, { recursive: true, force: true });
});

const asOwner = async <T>(run: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> => (await t.client(owner, context)).root(run, context);

/** A session in a project on `folder`, whose model answers with `script`. */
async function sessionWith(script: Parameters<typeof testModelProvider>[1]["script"]): Promise<SessionId> {
	const by = { kind: "person", person: owner.person } as const;
	const home = await t.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const pi = await things.pi({}, ctx);
		return (await makeWorkspace(things, Project, { workspace: pi, name: "Home", input: { folder }, by }, ctx)).workspace;
	}, context);
	const provider = await testModelProvider(t, { workspace: home, by: owner, script }, context);
	const model = { provider, model: ids.model("faux-1"), thinking: "off" } as const;
	return t.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		return sessionOf((await makeWorkspace(things, SessionWorkspace, { workspace: home, name: "Haiku", input: { model }, by }, ctx)).workspace);
	}, context);
}

async function mainOf(session: SessionId, ctx: Ctx<PiRoamPrincipal>) {
	const things = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
	const [row] = (await until(things.list, (list) => list.rows.length > 0, within("the agent's row", ctx))).rows;
	const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
	const main = (await until(agent.main, (key) => key !== null, within("the main conversation", ctx)))!;
	return ctx.get(AgentConversation, { session, conversation: main });
}

const send = (session: SessionId, words: string) =>
	asOwner(async (ctx) => void (await withTicks(await mainOf(session, ctx), "send")!.submit({ parts: [words], whenBusy: "steer", requestId: uuidv7() }, ctx)));

/** Answers the card that waits for the owner, once there is one. */
async function answerCard(text: string): Promise<void> {
	await until_(async () =>
		asOwner(async (ctx) => {
			const [row] = (await (await ctx.get(RequestInbox, {})).actionablePage({ limit: 1 }, ctx)).rows;
			if (!row) return false;
			await (await ctx.get(Request, { request: row.request })).answer!({ answer: { text } }, ctx);
			return true;
		}),
	);
}

async function until_(done: () => Promise<boolean>): Promise<void> {
	const end = Date.now() + 30_000;
	while (!(await done().catch(() => false))) {
		assert.ok(Date.now() < end, "waited 30 seconds");
		await new Promise((next) => setTimeout(next, 100));
	}
}

async function goalFile(): Promise<string> {
	const dir = join(folder, ".pi/goals");
	const name = (await readdir(dir, { recursive: true })).find((file) => file.endsWith(".md"))!;
	return readFile(join(dir, name), "utf8");
}

type Ticking = { countedAt?: number; goal?: { usage: { activeSeconds: number } } };

const planned = (...then: ReturnType<typeof callAnswer>[]) => [
	callAnswer("create_goal", { objective: "Write one haiku." }),
	"Created.",
	callAnswer("set_goal_tasks", { tasks: [{ id: "sun", title: "A haiku about sun" }] }),
	...then,
	"Done.",
	"Waiting.",
];

it("sets the task list once the person confirms it on the card, and marks a task done", { timeout: 60_000 }, async () => {
	const session = await sessionWith(planned(callAnswer("update_goal_task", { task_id: "sun", status: "complete", evidence: "Written." })));
	await send(session, "Make this a goal and plan it.");
	await answerCard("Confirm task list");
	await until_(async () => /A haiku about sun[^}]*"status": "complete"|"status": "complete"[^}]*A haiku about sun/.test(await goalFile()));
});

it("keeps the tasks when the person says so, also across a server restart", { timeout: 90_000 }, async () => {
	const session = await sessionWith(planned());
	await send(session, "Make this a goal and plan it.");
	await until_(async () => asOwner(async (ctx) => (await (await ctx.get(RequestInbox, {})).count({}, ctx)) === 1));
	t = await t.restart(context);
	await answerCard("Keep current tasks");
	await until_(async () => asOwner(async (ctx) => (await (await ctx.get(RequestInbox, {})).count({}, ctx)) === 0));
	await new Promise((next) => setTimeout(next, 2000));
	assert.doesNotMatch(await goalFile(), /A haiku about sun/);
});

it("shows the goal to the page and runs its controls without the model", { timeout: 60_000 }, async () => {
	const session = await sessionWith([callAnswer("create_goal", { objective: "Write one haiku." }), "Created.", "Later.", "Resumed.", "Spare."]);
	await send(session, "Make this a goal.");
	const shown = (status: string) =>
		asOwner(async (ctx) => {
			const goal = withTicks(await ctx.get(GoalRemote, { session }), "read")!;
			await until(goal.snapshot, (now) => (now as Snapshot)?.goal?.status.code === status, within(`the ${status} goal`, ctx));
		});
	const press = (name: string, params?: unknown) =>
		asOwner(async (ctx) => withTicks(await ctx.get(GoalRemote, { session }), "send")!.action({ name, params }, ctx));
	await shown("running");
	assert.deepEqual(await press("pause"), { notices: ["Goal paused."] });
	await shown("paused");
	assert.match(await goalFile(), /"status": "paused"/);
	await press("resume");
	// Resuming starts a run of its own.
	await until_(async () => /"status": "active"/.test(await goalFile()));
});

it("still wakes a waiting goal after a server restart with its page open", { timeout: 60_000 }, async () => {
	await mkdir(join(folder, ".pi"), { recursive: true });
	await writeFile(join(folder, ".pi/pi-goal-x-settings.json"), JSON.stringify({ strictExecutionContract: true }));
	const deadline = new Date(Date.now() + 25_000).toISOString();
	const session = await sessionWith([
		callAnswer("create_goal", { objective: "Wait for the build." }),
		callAnswer("update_goal", { continuation: { kind: "wait", reason: "The build.", deadline } }),
		"Woke.",
		"Spare.",
		"Spare.",
	]);
	await send(session, "Make this a goal.");
	await until_(async () => /"phase": "waiting"/.test(await goalFile()));
	t = await t.restart(context);
	await asOwner(async (ctx) => {
		const goal = withTicks(await ctx.get(GoalRemote, { session }), "read")!;
		await until(goal.snapshot, (now) => (now as Snapshot)?.goal !== undefined, within("the goal", ctx));
	});
	assert.ok(Date.now() < Date.parse(deadline), "the restart outlasted the wait");
	await until_(async () => !/"phase": "waiting"/.test(await goalFile()));
});

it("audits on a model of its own, which the session had not used", { timeout: 60_000 }, async () => {
	await mkdir(join(folder, ".pi"), { recursive: true });
	await writeFile(join(folder, ".pi/pi-goal-x-settings.json"), JSON.stringify({ provider: "faux", model: "faux-thinking" }));
	const session = await sessionWith([
		callAnswer("create_goal", { objective: "Write a haiku." }),
		callAnswer("update_goal", { status: "complete", completion_summary: "Wrote it." }),
		"Looked.\n<approved/>",
		"Done.",
	]);
	await send(session, "Make this a goal.");
	await until_(async () => /"status": "complete"/.test(await goalFile()));
});

/** The pi extension, at work in the same folder. */
function pi(action: "create" | "work" | "look" | "pause" | "busy", ...args: string[]) {
	const script = join(process.env.PI_GOAL_X_ROOT!, "tests/support/pi-side.ts");
	const out = execFileSync(process.execPath, [script, folder, action, ...args], { encoding: "utf8" });
	return JSON.parse(out.split("\nGOAL ")[1]!) as {
		goal: { id: string; status: string; activePath: string; scheduler?: { owner: string; phase: string }; tokenBudget?: number; usage: { tokensUsed: number }; taskList?: { tasks: Array<{ id: string; status: string }> } };
	};
}
const tasksOf = (side: ReturnType<typeof pi>) => side.goal.taskList?.tasks.map((task) => [task.id, task.status]);

it("carries a goal from pi to Roam and back", { timeout: 60_000 }, async () => {
	pi("create");
	const inPi = pi("work");
	assert.deepEqual(tasksOf(inPi), [["rain", "complete"], ["sun", "pending"]]);

	const session = await sessionWith([
		"Hello.",
		callAnswer("update_goal_task", { task_id: "sun", status: "complete", evidence: "Written in Roam." }),
		callAnswer("update_goal", { status: "paused", reason: "Back to pi." }),
		"Spare.",
	]);
	await send(session, "Hello.");
	const press = (name: string, params?: unknown) =>
		asOwner(async (ctx) => withTicks(await ctx.get(GoalRemote, { session }), "send")!.action({ name, params }, ctx));
	// Looking at it takes nothing over: the goal is still pi's until Resume.
	await press("focus", { goalId: inPi.goal.id });
	assert.equal(pi("look").goal.scheduler?.owner, "a-pi-session");
	await press("resume");
	await until_(async () => /"status": "paused"/.test(await goalFile()));

	const back = pi("look");
	// The budget is the goal's, and what Roam used counts against it too.
	assert.equal(back.goal.tokenBudget, 100_000);
	assert.ok(back.goal.usage.tokensUsed > inPi.goal.usage.tokensUsed);
	assert.deepEqual(tasksOf(back), [["rain", "complete"], ["sun", "complete"]]);
	assert.notEqual(back.goal.scheduler?.owner, "a-pi-session");
	// And pi takes it back.
	assert.equal(pi("work").goal.scheduler?.owner, "a-pi-session");
});

it("drafts a goal from the page and creates it once confirmed on the card", { timeout: 60_000 }, async () => {
	const session = await sessionWith([
		"Hello.",
		callAnswer("propose_goal_draft", { objective: "Write a haiku about snow." }),
		"Written.",
		callAnswer("update_goal", { status: "paused", reason: "Enough." }),
		"Spare.",
	]);
	await send(session, "Hello.");
	await asOwner(async (ctx) => withTicks(await ctx.get(GoalRemote, { session }), "send")!.action({ name: "command", params: { id: "goal", args: "a haiku about snow" } }, ctx));
	// pi's questions for a page: the auditor first, then the draft itself.
	await answerCard("Enabled — require independent approval");
	// The draft outlasts a server restart while its second card waits.
	await new Promise((done) => setTimeout(done, 1500));
	await until_(async () => asOwner(async (ctx) => (await (await ctx.get(RequestInbox, {})).count({}, ctx)) === 1));
	t = await t.restart(context);
	await answerCard("1. Confirm — create this goal now (Recommended)");
	await until_(async () => /Write a haiku about snow/.test(await goalFile()));
});

it("closes the question card of a cancelled draft", { timeout: 60_000 }, async () => {
	const session = await sessionWith(["Hello.", callAnswer("propose_goal_draft", { objective: "Write a haiku about snow." }), "Spare.", "Spare."]);
	await send(session, "Hello.");
	const press = (params: Record<string, unknown>) => asOwner(async (ctx) => withTicks(await ctx.get(GoalRemote, { session }), "send")!.action({ name: "command", params }, ctx));
	const cards = () => asOwner(async (ctx) => (await (await ctx.get(RequestInbox, {})).count({}, ctx)));
	await press({ id: "goal", args: "a haiku about snow" });
	await answerCard("Enabled — require independent approval");
	await new Promise((done) => setTimeout(done, 1500));
	await until_(async () => (await cards()) === 1);
	await press({ id: "goal-cancel" });
	await until_(async () => (await cards()) === 0);
});

it("changes a setting from the page", { timeout: 30_000 }, async () => {
	const session = await sessionWith(["Hello."]);
	await send(session, "Hello.");
	const act = (name: string, params: Record<string, unknown>) => asOwner(async (ctx) => withTicks(await ctx.get(GoalRemote, { session }), "send")!.action({ name, params }, ctx));
	await act("settings.set", { scope: "project", path: ["maxIdleTurns"], value: 7 });
	assert.match(await readFile(join(folder, ".pi/pi-goal-x-settings.json"), "utf8"), /"maxIdleTurns": 7/);
	await act("settings.unset", { scope: "project", path: ["maxIdleTurns"] });
	assert.doesNotMatch(await readFile(join(folder, ".pi/pi-goal-x-settings.json"), "utf8"), /maxIdleTurns/);
	const refused = (await act("settings.set", { scope: "project", path: ["maxIdleTurns"], value: "many" })) as { error?: string };
	assert.ok(refused.error);
});

it("counts time while a command runs, and pause stops that command", { timeout: 60_000 }, async () => {
	const session = await sessionWith([callAnswer("create_goal", { objective: "Wait." }), callAnswer("bash", { command: "touch started; sleep 8; touch finished" }), "never used"]);
	await send(session, "Make waiting a goal.");
	const shown = (ready: (now: Ticking) => boolean) =>
		asOwner(async (ctx) => {
			const goal = withTicks(await ctx.get(GoalRemote, { session }), "read")!;
			return (await until(goal.snapshot, (now) => ready(now as Ticking), within("the goal view", ctx))) as Ticking;
		});
	const there = (name: string) => readdir(folder).then((files) => files.includes(name));
	await until_(() => there("started"));
	await new Promise((done) => setTimeout(done, 2500));
	const now = await shown((now) => now?.countedAt !== undefined);
	assert.ok(now.goal!.usage.activeSeconds + (Date.now() - now.countedAt!) / 1000 >= 2);
	await asOwner(async (ctx) => withTicks(await ctx.get(GoalRemote, { session }), "send")!.action({ name: "pause" }, ctx));
	await shown((now) => now?.countedAt === undefined);
	await new Promise((done) => setTimeout(done, 7000));
	assert.equal(await there("finished"), false, "the command ran on");
	assert.match(await goalFile(), /"status": "paused"/);
	await asOwner(async (ctx) => withTicks(await ctx.get(GoalRemote, { session }), "send")!.action({ name: "resume" }, ctx));
	await asOwner(async (ctx) => {
		const main = withTicks(await mainOf(session, ctx), "read")!;
		await until(main.view, (view) => JSON.stringify(view ?? null).includes("did not fail by itself"), within("what the agent is told", ctx));
	});
});

function piChat(...args: string[]) {
	const out = execFileSync(process.execPath, [join(process.env.PI_GOAL_X_ROOT!, "tests/support/pi-chat.ts"), folder, ...args], { encoding: "utf8" });
	return JSON.parse(out.split("\nCHAT ")[1]!);
}

it("keeps one chat in pi and in Roam, without a button", { timeout: 90_000 }, async () => {
	const agent = await mkdtemp(join(tmpdir(), "goal-pi-agent-"));
	process.env.PI_CODING_AGENT_DIR = agent;
	try {
		const goal = pi("create").goal;
		const session = await sessionWith(["Seen.", "Seen.", "Seen."]);
		const sync = (of: SessionId) => asOwner(async (ctx) => withTicks(await ctx.get(GoalRemote, { session: of }), "send")!.action({ name: "chat.sync" }, ctx)) as Promise<{ chats?: { file: string; title: string }[]; start?: unknown }>;
		const view = (of: SessionId, wanted: RegExp) =>
			asOwner(async (ctx) => {
				const main = withTicks(await mainOf(of, ctx), "read")!;
				await until(main.view, (now) => wanted.test(JSON.stringify(now ?? null)), within(String(wanted), ctx));
			});
		await send(session, "Said in Roam.");
		await view(session, /Said in Roam.*Seen\./);
		// The answer is in pi's list by itself.
		await until_(async () => /Said in Roam.*Seen\./.test(JSON.stringify(piChat("read").messages)));
		assert.match(piChat("read").name, /^From Pi Roam: Said in Roam/);

		// pi goes on with it: Roam has that the next time the session is looked at.
		piChat("more", "Heard in pi?");
		await sync(session);
		await view(session, /Continued in pi.*Heard in pi\?.*pi heard: Heard in pi\?/);
		await send(session, "And back in Roam.");
		await view(session, /And back in Roam\..*Seen\./);
		await until_(async () => /pi heard: Heard in pi\?.*And back in Roam\./.test(JSON.stringify(piChat("read").messages)));
		assert.equal(piChat("read").chats, 1);
		assert.doesNotMatch(JSON.stringify(piChat("read").messages), /<sender /);

		// A pi left open goes on from before all that: what it said is added, and nothing comes twice.
		piChat("stale", "Said by a pi left open.");
		await sync(session);
		await asOwner(async (ctx) => {
			const main = withTicks(await mainOf(session, ctx), "read")!;
			const now = JSON.stringify(await until(main.view, (value) => /pi heard: Said by a pi left open/.test(JSON.stringify(value ?? null)), within("the stale turn", ctx)));
			assert.equal(now.split("And back in Roam.").length, 2);
			assert.equal(now.split('pi heard: Heard in pi?').length, 2);
			assert.doesNotMatch(now, /pi\.reset/);
		});

		// A goal made in pi in that chat, after Roam had it open: Roam moves to it, and pi's chat stays on it.
		const later = pi("create").goal;
		piChat("goal", later.id);
		await sync(session);
		await sync(session);
		await asOwner(async (ctx) => {
			const shown = withTicks(await ctx.get(GoalRemote, { session }), "read")!;
			await until(shown.snapshot, (now) => (now as { goal?: { id: string } } | undefined)?.goal?.id === later.id, within("the goal made in pi", ctx));
		});
		assert.match(JSON.stringify(piChat("read").focus), new RegExp(later.id));

		// pi pauses it: Roam shows that without being spoken to.
		assert.equal(pi("pause", later.id).goal.status, "paused");
		await sync(session);
		await asOwner(async (ctx) => {
			const shown = withTicks(await ctx.get(GoalRemote, { session }), "read")!;
			await until(shown.snapshot, (now) => (now as { goal?: { status: { code: string } } } | undefined)?.goal?.status.code === "paused", within("the pause made in pi", ctx));
		});

		// pi's copy of words Roam already has, kept after both spoke at once, is not said again.
		const count = async () =>
			asOwner(async (ctx) => {
				const main = withTicks(await mainOf(session, ctx), "read")!;
				return JSON.stringify(await until(main.view, (value) => value !== undefined, within("the chat", ctx))).split("Said by a pi left open").length;
			});
		const before = await count();
		piChat("copy");
		await sync(session);
		assert.equal(await count(), before);

		// pi's instructions to itself are not shown as something typed, and a command still running is not shown yet.
		const shows = (wanted: RegExp) => view(session, wanted);
		const text = async () =>
			asOwner(async (ctx) => {
				const main = withTicks(await mainOf(session, ctx), "read")!;
				return JSON.stringify(await until(main.view, (value) => value !== undefined, within("the chat now", ctx)));
			});
		piChat("more", "[GOAL TWEAK DRAFT]\nSecret steps.\nUser request:\nmake it shorter");
		await sync(session);
		await shows(/Asked in pi to change the goal: make it shorter/);
		assert.doesNotMatch(await text(), /Secret steps\.(?!\\nUser)/);
		piChat("run");
		await sync(session);
		assert.doesNotMatch(await text(), /sleep 60/);
		piChat("ran");
		await sync(session);
		await shows(/sleep 60.*slept/);

		// pi waiting on an answer: the question is seen here, once.
		piChat("ask");
		await sync(session);
		await sync(session);
		await shows(/pi is waiting for your answer:[^"]*Which rain\?/);
		assert.equal((await text()).split("pi is waiting for your answer").length, 2);
		assert.doesNotMatch(await text(), /AUDIT-NOTE/);

		// A goal chat started in pi gets a session of its own.
		piChat("write", goal.id);
		const { chats, start } = await sync(session);
		assert.equal(chats!.length, 1);
		const [made] = (await asOwner(async (ctx) => (await ctx.get(ChatsRemote, { session })).open!({ chats: chats!, start }, ctx))) as SessionId[];
		await view(made!, /Chat from pi.*Name a rain word in pi.*Petrichor, said pi/);
		assert.deepEqual((await sync(session)).chats, []);

		// So does a chat that has no goal.
		const plainFile = piChat("plain") as unknown as string;
		const found = await sync(session);
		assert.deepEqual(found.chats!.map((chat) => chat.title), ["Name a wind word."]);
		const [plain] = (await asOwner(async (ctx) => (await ctx.get(ChatsRemote, { session })).open!({ chats: found.chats!, start: found.start }, ctx))) as SessionId[];
		await view(plain!, /Name a wind word\..*Zephyr\./);
		assert.deepEqual((await sync(session)).chats, []);

		// While pi is in the middle of a run there, with no goal about it, the agent here only answers.
		await writeFile(`${plainFile}.running`, `${process.pid} ${hostname()}\n`);
		await send(plain!, "Are you there?");
		await view(plain!, /pi is working in this chat: answering only/);
		await until_(async () => asOwner(async (ctx) => {
			const shown = withTicks(await ctx.get(GoalRemote, { session: made! }), "read")!;
			return !!(await until(shown.snapshot, (now) => (now as Snapshot)?.goal !== undefined, within("its goal", ctx)));
		}));

		// A chat that only drafted a goal is named after the goal, not after the note about drafting.
		piChat("drafted", goal.id);
		assert.deepEqual((await sync(session)).chats!.map((chat) => chat.title), ["Write three haiku about the weather."]);

		// A pi killed in the middle of a command: the command comes over too, as cut off.
		const cut = piChat("plain") as unknown as string;
		piChat("run");
		await writeFile(`${cut}.running`, `999999999 ${hostname()}\n`);
		const after = await sync(session);
		const opened = (await asOwner(async (ctx) => (await ctx.get(ChatsRemote, { session })).open!({ chats: after.chats!, start: after.start }, ctx))) as SessionId[];
		await view(opened.at(-1)!, /sleep 60.*Stopped before it finished/);
	} finally {
		delete process.env.PI_CODING_AGENT_DIR;
		await rm(agent, { recursive: true, force: true });
	}
});

it("leaves a goal alone while pi is running it", { timeout: 60_000 }, async () => {
	const goal = pi("create").goal;
	assert.match(pi("busy", goal.id).goal.scheduler!.phase, /claimed|running/);
	const before = await readFile(join(folder, goal.activePath), "utf8");
	const session = await sessionWith(["Ok, noted.", "Not wanted."]);
	await asOwner(async (ctx) => void (await withTicks(await ctx.get(GoalRemote, { session }), "send")!.action({ name: "focus", params: { goalId: goal.id } }, ctx)));
	await send(session, "Remember LYNX.");
	await asOwner(async (ctx) => {
		const main = withTicks(await mainOf(session, ctx), "read")!;
		await until(main.view, (now) => /Another session is working on the goal.*Ok, noted\.|Ok, noted\..*Another session is working on the goal/.test(JSON.stringify(now ?? null)), within("the answer", ctx));
	});
	await new Promise((done) => setTimeout(done, 500));
	assert.equal(await readFile(join(folder, goal.activePath), "utf8"), before);

	// That pi is auditing it: the Goal view says so.
	await mkdir(join(folder, ".pi/goals/.locks"), { recursive: true });
	await writeFile(join(folder, ".pi/goals/.locks/a-pi-session.pi"), `${process.pid} ${hostname()}\n`);
	await appendFile(join(folder, ".pi/goals/goal_events.jsonl"), `${JSON.stringify({ v: 1, type: "audit_started", goalId: goal.id, at: new Date().toISOString() })}\n`);
	await asOwner(async (ctx) => {
		const remote = withTicks(await ctx.get(GoalRemote, { session }), "read")!;
		await withTicks(await ctx.get(GoalRemote, { session }), "send")!.action({ name: "chat.sync" }, ctx);
		await until(remote.snapshot, (now) => (now as { piAuditing?: boolean } | null)?.piAuditing === true, within("pi's audit", ctx));
	});

	// That pi was killed: its goal is paused here, and nothing says it is still being worked on.
	await mkdir(join(folder, ".pi/goals/.locks"), { recursive: true });
	await writeFile(join(folder, ".pi/goals/.locks/a-pi-session.pi"), `999999999 ${hostname()}\n`);
	await send(session, "Carry on.");
	await until_(async () => /"status": "paused"[^]*Stopped mid-step/.test(await readFile(join(folder, goal.activePath), "utf8")));
	assert.deepEqual(await readdir(join(folder, ".pi/goals/.locks")).then((files) => files.filter((file) => file.endsWith(".pi"))), []);
});

it("brings pi's chats into a folder nobody has a session in yet", { timeout: 60_000 }, async () => {
	const agent = await mkdtemp(join(tmpdir(), "goal-pi-agent-"));
	process.env.PI_CODING_AGENT_DIR = agent;
	try {
		const session = await sessionWith([]);
		const start = (await asOwner(async (ctx) => withTicks(await ctx.get(GoalRemote, { session }), "send")!.action({ name: "chat.sync" }, ctx))) as { start: { location: unknown } };
		piChat("plain");
		const place = await t.host.root(async (ctx) => (await ctx.get(Workspace, { workspace: session })).info.value.parent!, context);
		const look = () => asOwner(async (ctx) => (await ctx.get(PlaceChatsRemote, { workspace: place })).open!({ location: start.start.location }, ctx)) as Promise<string[]>;
		assert.equal((await look()).length, 1);
		// Looked at again, it has its session already.
		assert.deepEqual(await look(), []);
	} finally {
		delete process.env.PI_CODING_AGENT_DIR;
		await rm(agent, { recursive: true, force: true });
	}
});
