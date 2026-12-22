// pi's ExtensionAPI, as far as pi-goal-x uses it, over one Pi Roam session. The extension runs unchanged behind it:
// this file keeps what it registers and tells it what happens; src/worker.ts connects that to Durable.

/** One thing the extension sends into the session: pi's `sendMessage` and `sendUserMessage`. */
export type Sent = {
	readonly text: string;
	/** Set for the extension's own messages, which pi keeps with the role "custom". */
	readonly custom?: { readonly customType: string; readonly details?: unknown; readonly display?: boolean };
	readonly triggerTurn: boolean;
	readonly deliverAs?: "steer" | "followUp" | "nextTurn";
};

export type CustomEntry = { readonly type: "custom"; readonly customType: string; readonly data: unknown; readonly id: string; readonly timestamp: string };

export type PiTool = {
	name: string;
	description: string;
	promptSnippet?: string;
	promptGuidelines?: string[];
	parameters: object;
	executionMode?: "sequential" | "parallel";
	prepareArguments?(args: unknown): unknown;
	execute(callId: string, params: unknown, signal: AbortSignal | undefined, onUpdate: unknown, ctx: unknown): Promise<{ content: { type: string; text?: string }[]; details?: unknown; isError?: boolean; terminate?: boolean }>;
};

type Handler = (event: unknown, ctx: unknown) => unknown;
type Command = { description?: string; handler(args: string, ctx: unknown): Promise<void> | void };

export type Ask = (question: string, choices?: string[]) => Promise<string | undefined>;

/** What the Roam side provides while it talks to the extension. */
export type Wiring = {
	cwd(): string;
	model(): { provider: string; id: string; api?: string } | undefined;
	isIdle(): boolean;
	signal(): AbortSignal | undefined;
	abort(): void;
	send(message: Sent): void;
	notify(text: string, level: string): void;
	saveEntry(entry: CustomEntry): void;
};

export function createPiHost(session: { getSessionId(): string }, wiring: Wiring) {
	const handlers = new Map<string, Handler[]>();
	const tools = new Map<string, PiTool>();
	const commands = new Map<string, Command>();
	const listeners = new Map<string, Set<(data: unknown) => void>>();
	const entries: CustomEntry[] = [];
	let activeTools: string[] | undefined;
	let count = 0;

	const events = {
		on(channel: string, listener: (data: unknown) => void) {
			const set = listeners.get(channel) ?? new Set();
			listeners.set(channel, set.add(listener));
			return () => void set.delete(listener);
		},
		emit(channel: string, data: unknown) {
			for (const listener of [...(listeners.get(channel) ?? [])]) listener(data);
		},
	};

	const pi = {
		events,
		on: (name: string, handler: Handler) => void handlers.set(name, [...(handlers.get(name) ?? []), handler]),
		registerTool: (tool: PiTool) => void tools.set(tool.name, tool),
		registerCommand: (name: string, command: Command) => void commands.set(name, command),
		registerMessageRenderer: () => {},
		getCommands: () => [...commands].map(([name, command]) => ({ name, description: command.description })),
		getActiveTools: () => activeTools ?? [...tools.keys()],
		setActiveTools: (names: string[]) => void (activeTools = [...names]),
		appendEntry(customType: string, data: unknown) {
			const entry: CustomEntry = { type: "custom", customType, data, id: `goal-${Date.now().toString(36)}-${++count}`, timestamp: new Date().toISOString() };
			entries.push(entry);
			wiring.saveEntry(entry);
		},
		sendMessage(message: { customType: string; content: string; details?: unknown; display?: boolean }, options: { triggerTurn?: boolean; deliverAs?: Sent["deliverAs"] } = {}) {
			const { customType, content, details, display } = message;
			wiring.send({ text: content, custom: { customType, details, display }, triggerTurn: options.triggerTurn === true, deliverAs: options.deliverAs });
		},
		sendUserMessage(content: string, options: { deliverAs?: Sent["deliverAs"] } = {}) {
			wiring.send({ text: content, triggerTurn: true, deliverAs: options.deliverAs });
		},
	};

	// One object for the whole session: the extension tells sessions apart by it.
	const sessionManager = {
		getBranch: () => entries,
		getSessionId: () => session.getSessionId(),
		getSessionFile: () => undefined,
	};

	const ui = {
		notify: (text: string, level = "info") => wiring.notify(text, level),
		setStatus: () => {},
		setWidget: () => {},
		setWorkingVisible: () => {},
		onTerminalInput: () => () => {},
		// Dialogs are not answered yet: each reads as dismissed.
		select: async () => undefined,
		confirm: async () => false,
		input: async () => undefined,
		editor: async () => undefined,
		custom: async () => undefined,
	};

	/** The dialogs of a context that can show them: `ask` resolves to the answer, or undefined when dismissed. */
	const dialogs = (ask: Ask) => ({
		...ui,
		select: (title: string, choices: string[]) => ask(title, choices),
		confirm: async (title: string, message?: string) => (await ask(message ? `${title}\n\n${message}` : title, ["Yes", "No"])) === "Yes",
		input: (title: string) => ask(title),
		editor: (title: string) => ask(title),
	});

	/** A context as pi hands it to a handler: new each time, over the session's one manager. */
	const context = (ask?: Ask) => ({
		cwd: wiring.cwd(),
		// pi's RPC mode: a host that can ask, but draws nothing of the terminal's.
		mode: "rpc",
		hasUI: true,
		ui: ask ? dialogs(ask) : ui,
		sessionManager,
		model: wiring.model(),
		modelRegistry: { find: () => undefined, getAvailable: () => [] },
		isIdle: () => wiring.isIdle(),
		hasPendingMessages: () => false,
		signal: wiring.signal(),
		abort: () => wiring.abort(),
		waitForIdle: async () => {},
		reload: async () => {},
		getContextUsage: () => undefined,
	});

	return {
		pi,
		tools,
		commands,
		events,
		context,
		restore: (saved: readonly CustomEntry[]) => void entries.splice(0, entries.length, ...saved),
		isActive: (tool: string) => activeTools === undefined || activeTools.includes(tool),
		/** Run the event's handlers in order; each result is offered to `take`. */
		async emit(name: string, event: Record<string, unknown>, ctx = context(), take?: (result: unknown) => void) {
			for (const handler of handlers.get(name) ?? []) {
				const result = await handler({ type: name, ...event }, ctx);
				if (result !== undefined) take?.(result);
			}
		},
	};
}

export type PiHost = ReturnType<typeof createPiHost>;
