/**
 * Shared fake Pi host for the goal tests.
 *
 * createFakeHost builds the fake pi and ctx and records every registration and
 * host call made against them. Tests that exercise one GoalCore on its own
 * (createGoalCore) use it directly. createExtensionHarness adds the whole
 * extension on top, so a test can drive lifecycle events, call tools and
 * commands, and inspect what the extension asked the host to do. Tests
 * override only what they exercise.
 */
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import eagerGoalExtension from "./eager-goal-extension.ts";
import lazyGoalExtension from "../../extensions/goal-shell.ts";
import type { GoalCore } from "../../extensions/goal-state.ts";
import type { runGoalCompletionAuditor } from "../../extensions/goal-auditor.ts";

export const DEFAULT_ACTIVE_TOOLS = ["read", "bash", "edit", "write"];

export interface ExtensionHarnessOptions {
	cwd: string;
	/**
	 * Session branch. An array or function is returned as given. "recorded"
	 * (the default when omitted) returns the entries the extension appended.
	 */
	sessionEntries?: unknown[] | (() => unknown[]) | "recorded";
	hasUI?: boolean;
	mode?: string;
	sessionId?: string;
	systemPrompt?: string;
	isIdle?: () => boolean;
	hasPendingMessages?: () => boolean;
	runCompletionAuditor?: typeof runGoalCompletionAuditor | ((...args: any[]) => Promise<any>);
	/** Replaces individual ctx.ui methods. */
	ui?: Record<string, unknown>;
	/** Extra or replacement ctx fields. */
	ctx?: Record<string, unknown>;
	/** Extra or replacement pi fields. */
	pi?: Record<string, unknown>;
	/** "dialog" makes ctx.ui.custom wait for resolveDialog(). */
	custom?: "dialog";
	/** Starts the extension as pi does: nothing of the engine is loaded until it is needed. `core` is then undefined until it loads. */
	lazy?: boolean;
}

export interface Notice { message: string; level?: string }

export function createFakeHost(options: ExtensionHarnessOptions) {
	const handlers = new Map<string, Function>();
	const commands = new Map<string, any>();
	const tools = new Map<string, any>();
	const toolNames: string[] = [];
	const commandNames: string[] = [];
	const entries: Array<{ type: "custom"; customType: string; data: unknown }> = [];
	const notices: Notice[] = [];
	const userMessages: unknown[] = [];
	const userMessageModes: Array<string | undefined> = [];
	const sentMessages: any[] = [];
	const toolHistory: string[][] = [];
	let activeTools = [...DEFAULT_ACTIVE_TOOLS];
	let abortCount = 0;
	let resolvePendingDialog: ((result: unknown) => void) | null = null;
	let terminalInputHandler: ((data: string) => unknown) | null = null;

	const hasUI = options.hasUI ?? false;

	const pi = {
		registerTool: (definition: any) => { toolNames.push(definition.name); tools.set(definition.name, definition); },
		registerCommand: (name: string, definition: any) => { commandNames.push(name); commands.set(name, definition); },
		on: (event: string, handler: Function) => { handlers.set(event, handler); },
		appendEntry: (customType: string, data: unknown) => { entries.push({ type: "custom", customType, data }); },
		registerMessageRenderer: () => {},
		sendMessage: (message: unknown) => { sentMessages.push(message); },
		sendUserMessage: (message: unknown, options?: { deliverAs?: string }) => { userMessages.push(message); userMessageModes.push(options?.deliverAs); },
		getActiveTools: () => [...activeTools],
		setActiveTools: (names: string[]) => { activeTools = [...names]; toolHistory.push([...names]); },
		hasUI,
		...options.pi,
	};

	/** Builds a ctx on this host. Overrides replace the options given to createFakeHost, for tests that switch session or cwd. */
	function createContext(overrides: Partial<ExtensionHarnessOptions> = {}): ExtensionContext {
		const merged = { ...options, ...overrides };
		const branch = merged.sessionEntries ?? "recorded";
		const getBranch = branch === "recorded" ? () => [...entries] : typeof branch === "function" ? branch : () => branch;
		return {
			cwd: merged.cwd,
			hasUI,
			...(merged.mode === undefined ? {} : { mode: merged.mode }),
			sessionManager: {
				getBranch,
				getCwd: () => merged.cwd,
				getSessionId: () => merged.sessionId ?? "test-session",
				getRoot: () => merged.cwd,
			},
			ui: {
				notify: (message: string, level?: string) => { notices.push({ message, level }); },
				setStatus: () => {},
				setWidget: () => {},
				setWorkingVisible: () => {},
				onTerminalInput: (handler: (data: string) => unknown) => {
					terminalInputHandler = handler;
					return () => { terminalInputHandler = null; };
				},
				select: async () => undefined,
				input: async () => undefined,
				confirm: async () => false,
				custom: merged.custom === "dialog"
					? () => new Promise((resolve) => { resolvePendingDialog = resolve; })
					: async () => undefined,
				...merged.ui,
			},
			getSystemPrompt: () => merged.systemPrompt ?? "base",
			isIdle: merged.isIdle ?? (() => true),
			hasPendingMessages: merged.hasPendingMessages ?? (() => false),
			abort: () => { abortCount += 1; },
			...merged.ctx,
		} as unknown as ExtensionContext;
	}

	/** The dialog code loads on first use, which takes real time on a cold or slow machine, so wait by the clock and not by ticks. */
	const DIALOG_WAIT_MS = 10_000;
	function answerDialog(result: unknown, deadline: number): void {
		const resolve = resolvePendingDialog;
		if (!resolve && Date.now() < deadline) { setTimeout(() => answerDialog(result, deadline), 1); return; }
		resolvePendingDialog = null;
		resolve?.(result);
	}

	return {
		pi,
		ctx: createContext(),
		createContext,
		handlers,
		commands,
		tools,
		/** Every registered tool name in order, duplicates included. */
		toolNames,
		/** Every registered command name in order, duplicates included. */
		commandNames,
		entries,
		notices,
		userMessages,
		/** deliverAs for each entry in userMessages. */
		userMessageModes,
		sentMessages,
		toolHistory,
		get notifications() { return notices.map((notice) => notice.message); },
		get activeTools() { return [...activeTools]; },
		get abortCount() { return abortCount; },
		hasDialog: () => resolvePendingDialog !== null,
		/** Waits for the dialog to open: the dialog code loads on first use, so it is not there synchronously. */
		async dialogOpened(): Promise<boolean> {
			for (const deadline = Date.now() + DIALOG_WAIT_MS; resolvePendingDialog === null && Date.now() < deadline;) await new Promise((resolve) => setTimeout(resolve, 1));
			return resolvePendingDialog !== null;
		},
		/** Answers the open dialog, waiting for it to open if it is still loading. */
		resolveDialog(result: unknown): void { answerDialog(result, Date.now() + DIALOG_WAIT_MS); },
		/** Sends a key to the extension's terminal-input handler, as pi does before the focused overlay. */
		terminalInput: (data: string) => terminalInputHandler?.(data),
	};
}

export type FakeHost = ReturnType<typeof createFakeHost>;

export function createExtensionHarness(options: ExtensionHarnessOptions) {
	const host = createFakeHost(options);
	const { pi, ctx, handlers, tools, commands } = host;

	const dependencies = options.runCompletionAuditor ? { runCompletionAuditor: options.runCompletionAuditor as typeof runGoalCompletionAuditor } : {};
	// Tests build the engine now, so `core` exists; the lazy path has its own tests.
	void (options.lazy ? lazyGoalExtension(pi as any, dependencies) : eagerGoalExtension(pi as any, dependencies));
	const coreNow = () => (pi as unknown as { _goalCore?: GoalCore })._goalCore as GoalCore;
	const emit = async (event: string, data: unknown = {}, context: ExtensionContext = ctx) => handlers.get(event)?.(data, context);

	// Object.assign keeps the host's getters live; a spread would freeze them.
	const harness = Object.assign(host, {
		emit,
		sessionStart: (reason = "start") => emit("session_start", { reason }),
		callTool: (name: string, params: unknown, id = "call", context: ExtensionContext = ctx) =>
			tools.get(name).execute(id, params, new AbortController().signal, undefined, context),
		runCommand: (name: string, args = "", context: ExtensionContext = ctx) => commands.get(name).handler(args, context),
	});
	// Read when used: with `lazy` the core appears when the engine loads.
	Object.defineProperty(harness, "core", { get: coreNow, enumerable: true });
	return harness as typeof harness & { core: GoalCore };
}

export type ExtensionHarness = ReturnType<typeof createExtensionHarness>;
