// The goal in the Pi Roam page: a chip under the composer, and the Goal side view, both drawing pi's dashboard model
// with Pi Roam's own components.
import { Button, Chip, EmptyState, Heading, Meter, Notice, Stack, Text, TextArea } from "@earendil-works/elanor-react";
import type { SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { CheckIcon, ChevronRightIcon, CloseSmallIcon, ErrorLine, TaskAltIcon, useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { useNearestDefaults } from "@earendil-works/pi-roam/v1/web/sessions";
import { type ComposerButtonProps, useSessionSide } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useRef, useState } from "react";
import type { GoalRpcSnapshot } from "../../extensions/goal-rpc.ts";
import { useGoalCommands } from "./commands.tsx";
import { SettingsForm } from "./settings-form.tsx";
import { type ActionAnswer, ChatsRemote, GoalRemote, PlaceChatsRemote, type SettingField } from "./contract.ts";
import { plain } from "./plain.ts";
import { inline, Prose } from "./prose.tsx";
import { GoalSide } from "./contract.web.ts";

const READ = ["snapshot"] as const;

type Goal = NonNullable<GoalRpcSnapshot["goal"]>;
/** The page's model: pi's, and the draft under way. */
type Shown = GoalRpcSnapshot & { drafting?: { mode: "goal" | "sisyphus" | "tweak"; topic: string }; form?: SettingField[]; countedAt?: number; piAuditing?: boolean; unfinished?: { mode: "goal" | "sisyphus"; topic: string } };

const TONE = {
	running: "positive",
	idle: "neutral",
	paused: "warning",
	blocked: "negative",
	budget_limited: "negative",
	complete: "positive",
} as const;

/** Under a session's composer: the focused goal's state, which opens the side view. */
export function GoalChip({ where }: ComposerButtonProps) {
	return where.session === undefined ? <PlaceChats key={where.workspace} workspace={where.workspace} /> : <ComposerChip session={where.session} />;
}

/** On a new-session screen: gives each chat pi has in the folder a session, before anything is sent there. */
function PlaceChats({ workspace }: { workspace: WorkspaceId }) {
	const nearest = useNearestDefaults(workspace);
	const defaults = nearest.kind === "ready" ? nearest.defaults : undefined;
	const chats = useHeld(PlaceChatsRemote, { workspace }, [] as const);
	const action = useAction(chats.kind === "ready" ? chats.held : undefined);
	const open = chats.kind === "ready" ? chats.held.plain : undefined;
	const location = defaults?.location;
	useLooks(!!open && !!location, () => void action.run(async (ctx) => void (await open!.open({ location }, ctx))));
	return null;
}

function ComposerChip({ session }: { session: SessionId }) {
	const side = useSessionSide();
	const hold = useHeld(GoalRemote, { session }, READ);
	const snapshot = hold.kind === "ready" ? (hold.held.data.snapshot as Shown | null) : undefined;
	const goal = snapshot?.goal;
	// Here because this part is on screen with every session, with or without a goal.
	useGoalCommands(session, goal?.status.code);
	useChats(session, snapshot?.piAuditing);
	if (!goal) return null;
	const tasks = goal.taskProgress;
	return (
		<Chip.Root density="compact" render={<button onClick={() => side?.open(GoalSide)} type="button" />} semantic={TONE[goal.status.code]} variant="soft">
			<Chip.Icon>
				<TaskAltIcon />
			</Chip.Icon>
			<Chip.Label>Goal</Chip.Label>
			<Chip.Separator />
			<Chip.Label>{snapshot?.piAuditing ? "Auditing in pi" : `${goal.status.label}${tasks ? ` · ${tasks.completed}/${tasks.total}` : ""}`}</Chip.Label>
		</Chip.Root>
	);
}

/**
 * Keeps this chat and pi's in step while it is open, and gives each goal chat pi has in the folder a session of its
 * own. Looks when the session is opened and when the window is come back to.
 */
function useChats(session: SessionId, piAuditing?: boolean) {
	const goals = useHeld(GoalRemote, { session }, READ);
	const chats = useHeld(ChatsRemote, { session }, [] as const);
	const action = useAction(chats.kind === "ready" ? chats.held : undefined);
	const send = goals.kind === "ready" ? goals.held.can.send : undefined;
	const open = chats.kind === "ready" ? chats.held.plain : undefined;
	const sync = () => {
		if (!send || !open) return;
		void action.run(async (ctx) => {
			const answer = (await send.action({ name: "chat.sync" }, ctx)) as ActionAnswer;
			if (!answer.chats?.length) return;
			await open.open({ chats: answer.chats, start: answer.start }, ctx);
		});
	};
	useLooks(!!send && !!open, sync);
	// pi's audit ends out of sight: looked for until it has.
	const latest = useRef(sync);
	latest.current = sync;
	useEffect(() => {
		if (!piAuditing) return;
		const timer = setInterval(() => latest.current(), 5000);
		return () => clearInterval(timer);
	}, [piAuditing]);
}

/** Runs `look` once `ready`, and again each time the window is come back to. */
function useLooks(ready: boolean, look: () => void) {
	const latest = useRef(look);
	latest.current = look;
	useEffect(() => {
		if (!ready) return;
		const look = () => latest.current();
		look();
		window.addEventListener("focus", look);
		return () => window.removeEventListener("focus", look);
	}, [ready]);
}

/** The Goal side view. */
export function GoalPane({ session }: { session: SessionId }) {
	// Keyed by the session: nothing typed in one shows in another.
	return <Pane key={session} session={session} />;
}

/** `49h 12m`, `3m 5s`, `12s`. */
/** The goal's time, counting on while the worker is still counting it, from when it last did. */
function useSeconds(snapshot: Shown | undefined) {
	const [now, setNow] = useState(() => Date.now());
	const from = snapshot?.countedAt;
	useEffect(() => {
		if (from === undefined) return;
		setNow(Date.now());
		const timer = setInterval(() => setNow(Date.now()), 1000);
		return () => clearInterval(timer);
	}, [from]);
	const counted = from === undefined ? 0 : Math.max(0, Math.floor((now - from) / 1000));
	return (snapshot?.goal?.usage.activeSeconds ?? 0) + counted;
}

function duration(seconds: number) {
	const [h, m, s] = [Math.floor(seconds / 3600), Math.floor((seconds % 3600) / 60), Math.floor(seconds % 60)];
	return h ? `${h}h ${m}m` : m ? `${m}m ${s}s` : `${s}s`;
}

const count = (n: number) => new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(n);

function Progress({ label, value, said, semantic }: { label: string; value: number; said: string; semantic?: "warning" | "negative" }) {
	return (
		<Meter.Root semantic={semantic ?? "neutral"} style={{ alignSelf: "stretch" }} value={Math.min(100, value)}>
			<Stack direction="row" gap="auto">
				<Meter.Label>{label}</Meter.Label>
				<Text>{said}</Text>
			</Stack>
			<Meter.Track>
				<Meter.Indicator />
			</Meter.Track>
		</Meter.Root>
	);
}

function Tasks({ goal }: { goal: Goal }) {
	return (
		<Stack align="stretch" gap="small" style={{ alignSelf: "stretch" }}>
			{goal.taskProgress && <Progress label="Tasks" said={`${goal.taskProgress.completed} of ${goal.taskProgress.total}`} value={goal.taskProgress.percentage} />}
			{goal.taskTree.map((task) => (
				<Stack align="start" direction="row" gap="small" key={task.id} style={{ paddingInlineStart: task.depth * 20 }}>
					<span aria-label={task.status === "complete" ? "Done" : task.status === "skipped" ? "Skipped" : task.isCurrent ? "Current" : "To do"} role="img" style={{ display: "inline-flex", justifyContent: "center", width: 20 }}>
						{task.status === "complete" ? <CheckIcon /> : task.status === "skipped" ? <CloseSmallIcon /> : task.isCurrent ? <ChevronRightIcon /> : "○"}
					</span>
					<Text style={{ fontWeight: task.isCurrent ? 600 : undefined, opacity: task.status === "pending" ? 1 : 0.65, textDecoration: task.status === "skipped" ? "line-through" : undefined }}>
						{inline(task.title)}
					</Text>
				</Stack>
			))}
		</Stack>
	);
}

function Pane({ session }: { session: SessionId }) {
	const hold = useHeld(GoalRemote, { session }, READ);
	const action = useAction(hold.kind === "ready" ? hold.held : undefined);
	const [objective, setObjective] = useState("");
	const [clearing, setClearing] = useState(false);
	const [said, setSaid] = useState("");
	const [configuring, setConfiguring] = useState(false);
	// What was said about one goal is not news about the next, or about none, or once it has moved on.
	const shown = hold.kind === "ready" ? (hold.held.data.snapshot as Shown | null)?.goal : undefined;
	const shownId = shown?.id;
	const shownStatus = shown?.status.code;
	useEffect(() => setSaid(""), [shownId, shownStatus]);
	// Also here: the chip's ⌘K entries are out of reach while the focus is in this view.
	useGoalCommands(session, shown?.status.code);
	const seconds = useSeconds(hold.kind === "ready" ? ((hold.held.data.snapshot as Shown | null) ?? undefined) : undefined);
	if (hold.kind === "loading") return <Text>Loading…</Text>;
	if (hold.kind === "failed") return <ErrorLine text={hold.error} />;
	if (hold.kind === "unavailable") return <Text>{hold.why ?? "The goal is not available here."}</Text>;
	const snapshot = hold.held.data.snapshot as Shown | null;
	if (!snapshot) return <Text>Goals need a session that works in a folder.</Text>;
	const send = hold.held.can.send;
	// Presses that belong together go in one run: a second run while one is going is dropped.
	const press = (name: string, ...all: (Record<string, unknown> | undefined)[]) =>
		action.run(async (ctx) => {
			const answers: ActionAnswer[] = [];
			for (const params of all.length ? all : [undefined]) answers.push((await send!.action({ name, params }, ctx)) as ActionAnswer);
			setSaid(plain(answers.flatMap((answer) => [answer.error, ...answer.notices]).filter(Boolean).join("\n")));
		});
	const button = (label: string, run: () => void, hierarchy: "primary" | "secondary" | "tertiary" = "secondary", semantic: "neutral" | "negative" = "neutral") => (
		<Button density="compact" disabled={!send} hierarchy={hierarchy} pending={action.pending} semantic={semantic} onClick={run}>
			{label}
		</Button>
	);
	const goal = snapshot.goal;
	const drafting = snapshot.drafting;
	const unfinished = snapshot.unfinished;
	const command = (id: string) => {
		const args = objective.trim();
		if (!args) return;
		press("command", { id, args });
		setObjective("");
	};
	const others = snapshot.openGoals.filter((item) => item.id !== goal?.id);
	const stopped = goal && (goal.status.code === "paused" || goal.status.code === "blocked" || goal.status.code === "budget_limited");
	const notices = (
		<>
			{said && <Text style={{ whiteSpace: "pre-wrap" }}>{said}</Text>}
			<ErrorLine text={action.error} />
		</>
	);
	if (configuring && snapshot.form) {
		return (
			<Stack gap="medium" style={{ overflowY: "auto", padding: 16 }}>
				<Stack align="start">{button("Back to the goal", () => setConfiguring(false), "tertiary")}</Stack>
				{notices}
				<SettingsForm fields={snapshot.form} press={press} />
			</Stack>
		);
	}
	return (
		<Stack gap="medium" style={{ overflowY: "auto", padding: 16 }}>
			{drafting && (
				<Stack align="start" gap="small">
					<Notice.Root live={false} semantic="information">
						<Notice.Icon />
						<Notice.Title>{`${drafting.mode === "tweak" ? "Drafting a change" : "Drafting a goal"}${drafting.topic ? `: ${drafting.topic}` : ""}. Answer in the chat.`}</Notice.Title>
					</Notice.Root>
					{button("Cancel draft", () => press("command", { id: "goal-cancel" }), "tertiary")}
				</Stack>
			)}
			{goal ? (
				<>
					<Stack align="center" direction="row" gap="small" wrap="wrap">
						<Chip.Root density="compact" semantic={TONE[goal.status.code]} variant="soft">
							<Chip.Label>{goal.status.label}</Chip.Label>
						</Chip.Root>
						<Text>{`${duration(seconds)} · ${count(goal.usage.tokens)} tokens`}</Text>
					</Stack>
					<Prose text={goal.objective.replace(/^\s*=+\s*(?:sisyphus\s+)?goal\s*=+[ \t]*\n+/i, "")} />
					{snapshot.piAuditing && (
						<Notice.Root live={false} semantic="information">
							<Notice.Icon />
							<Notice.Title>pi is auditing this goal. Keep pi open: the result shows here when it ends.</Notice.Title>
						</Notice.Root>
					)}
					{stopped && goal.status.reason && (
						<Notice.Root live={false} semantic={goal.status.code === "paused" ? "warning" : "negative"}>
							<Notice.Icon />
							<Notice.Title>{[goal.status.reason, goal.status.suggestedAction].filter(Boolean).join(" ")}</Notice.Title>
						</Notice.Root>
					)}
					<Stack direction="row" gap="small" wrap="wrap">
						{/* A goal out of budget has nothing to resume: its budget has to grow first. */}
						{!stopped ? button("Pause", () => press("pause")) : goal.status.code !== "budget_limited" && button("Resume", () => press("resume"), "primary")}
						{button(snapshot.auditor.mode === "on" ? "Turn auditor off" : "Turn auditor on", () => press(snapshot.auditor.mode === "on" ? "auditor.off" : "auditor.on"), "tertiary")}
						{clearing
							? button("Yes, clear the goal", () => (setClearing(false), press("command", { id: "goal-clear" })), "secondary", "negative")
							: button("Clear…", () => setClearing(true), "tertiary")}
					</Stack>
					{!drafting && (
						<Stack align="stretch" gap="small">
							<TextArea aria-label="Change to the goal" placeholder="What should change?" value={objective} onChange={(event) => setObjective(event.currentTarget.value)} />
							<Stack direction="row">{button("Draft the change", () => command("goal-tweak"), "tertiary")}</Stack>
						</Stack>
					)}
					{goal.budget && (
						<Progress label="Token budget" said={`${count(goal.budget.used)} of ${count(goal.budget.total)}`} semantic={goal.budget.percentage >= 100 ? "negative" : goal.budget.percentage >= 80 ? "warning" : undefined} value={goal.budget.percentage} />
					)}
					{goal.taskTree.length > 0 && <Tasks goal={goal} />}
					{goal.goalVerificationContract && (
						<Stack gap="xSmall">
							<Heading level={3} size={6}>Done when</Heading>
							<Prose text={goal.goalVerificationContract} />
						</Stack>
					)}
					{snapshot.auditorProgress && <Text>Auditing…</Text>}
					{snapshot.auditResult && (
						<Stack gap="xSmall">
							<Heading level={3} size={6}>{`Last audit: ${snapshot.auditResult.verdict}`}</Heading>
							<Prose text={plain(snapshot.auditResult.report)} />
						</Stack>
					)}
					{snapshot.recentActivity.length > 0 && (
						<Stack gap="xSmall">
							<Heading level={3} size={6}>Activity</Heading>
							{snapshot.recentActivity.map((item) => (
								<Text key={`${item.at}${item.text}`} style={{ opacity: 0.65 }}>{plain(item.text)}</Text>
							))}
						</Stack>
					)}
				</>
			) : (
				<EmptyState.Root>
					<EmptyState.Body>
						<EmptyState.Copy>
							<EmptyState.Title level={2}>No goal here yet</EmptyState.Title>
							<EmptyState.Description>Say what should be done. The agent works on it until it is.</EmptyState.Description>
						</EmptyState.Copy>
						{unfinished && (
							<Notice.Root live={false} semantic="information">
								<Notice.Title>{`Unfinished draft: ${unfinished.topic}`}</Notice.Title>
								{button("Continue the draft", () => press("command", { id: unfinished.mode, args: "" }), "secondary")}
							</Notice.Root>
						)}
						<TextArea aria-label="New goal" placeholder="What should be done?" value={objective} onChange={(event) => setObjective(event.currentTarget.value)} />
						<EmptyState.Actions>
							{button("Draft it together", () => command("goal"), "primary")}
							{button("Draft in steps", () => command("sisyphus"))}
							{button("Start as written", () => command("goal-direct"), "tertiary")}
						</EmptyState.Actions>
					</EmptyState.Body>
				</EmptyState.Root>
			)}
			{others.length > 0 && (
				<Stack gap="small">
					<Heading level={3} size={6}>Other open goals</Heading>
					{others.map((item) => (
						<Stack align="center" direction="row" gap="auto" key={item.id}>
							<Text style={{ overflowWrap: "anywhere" }}>{item.title}</Text>
							{button("Focus", () => press("focus", { goalId: item.id }), "tertiary")}
						</Stack>
					))}
				</Stack>
			)}
			{notices}
			<Stack align="start">{button("Goal settings", () => (setSaid(""), setConfiguring(true)), "tertiary")}</Stack>
		</Stack>
	);
}
