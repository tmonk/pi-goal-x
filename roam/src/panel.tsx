// The goal in the Pi Roam page: a chip under the composer, and the Goal side view, both drawing pi's dashboard model.
import { Button, Stack, Text, TextArea } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { ErrorLine, useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import { type ComposerButtonProps, useSessionSide } from "@earendil-works/pi-roam/v1/web/transcript";
import { useState } from "react";
import type { GoalRpcSnapshot } from "../../extensions/goal-rpc.ts";
import { type ActionAnswer, GoalRemote } from "./contract.ts";
import { GoalSide } from "./contract.web.ts";

const READ = ["snapshot"] as const;
const MARK = { complete: "✓", skipped: "–", pending: "○" } as const;

/** Under a session's composer: the focused goal's state, which opens the side view. */
export function GoalChip({ where }: ComposerButtonProps) {
	return where.session === undefined ? null : <Chip session={where.session} />;
}

function Chip({ session }: { session: SessionId }) {
	const side = useSessionSide();
	const hold = useHeld(GoalRemote, { session }, READ);
	const goal = hold.kind === "ready" ? (hold.held.data.snapshot as GoalRpcSnapshot | null)?.goal : undefined;
	if (!goal) return null;
	const tasks = goal.taskTree.filter((task) => task.depth === 0);
	const done = tasks.filter((task) => task.status !== "pending").length;
	return (
		<Button onClick={() => side?.open(GoalSide)}>
			{`Goal: ${goal.status.label}${tasks.length ? ` · ${done}/${tasks.length}` : ""}`}
		</Button>
	);
}

/** The Goal side view. */
export function GoalPane({ session }: { session: SessionId }) {
	// Keyed by the session: nothing typed in one shows in another.
	return <Pane key={session} session={session} />;
}

function Pane({ session }: { session: SessionId }) {
	const hold = useHeld(GoalRemote, { session }, READ);
	const action = useAction(hold.kind === "ready" ? hold.held : undefined);
	const [objective, setObjective] = useState("");
	const [clearing, setClearing] = useState(false);
	const [said, setSaid] = useState("");
	if (hold.kind === "loading") return <Text>Loading…</Text>;
	if (hold.kind === "failed") return <ErrorLine text={hold.error} />;
	if (hold.kind === "unavailable") return <Text>{hold.why ?? "The goal is not available here."}</Text>;
	const snapshot = hold.held.data.snapshot as GoalRpcSnapshot | null;
	if (!snapshot) return <Text>Goals need a session that works in a folder on the server's computer.</Text>;
	const send = hold.held.can.send;
	const press = (name: string, params?: Record<string, unknown>) =>
		action.run(async (ctx) => {
			const answer = (await send!.action({ name, params }, ctx)) as ActionAnswer;
			setSaid([answer.error, ...answer.notices].filter(Boolean).join("\n"));
		});
	const button = (label: string, run: () => void) => (
		<Button disabled={!send} pending={action.pending} onClick={run}>
			{label}
		</Button>
	);
	const goal = snapshot.goal;
	const others = snapshot.openGoals.filter((item) => item.id !== goal?.id);
	return (
		<Stack gap="small" style={{ padding: 12, overflowY: "auto" }}>
			{goal ? (
				<>
					<Text>{`${goal.status.label} · ${goal.usage.tokens} tokens · ${goal.usage.activeSeconds}s`}</Text>
					<Text style={{ whiteSpace: "pre-wrap" }}>{goal.objective}</Text>
					{goal.goalVerificationContract && <Text>{`Done when: ${goal.goalVerificationContract}`}</Text>}
					{goal.taskTree.map((task) => (
						<Text key={task.id} style={{ paddingLeft: task.depth * 16 }}>
							{`${MARK[task.status]} ${task.title}${task.isCurrent ? "  ← now" : ""}`}
						</Text>
					))}
					<Stack direction="row" gap="small" wrap="wrap">
						{goal.status.code === "paused" || goal.status.code === "blocked" || goal.status.code === "budget_limited"
							? button("Resume", () => press("resume"))
							: button("Pause", () => press("pause"))}
						{button(snapshot.auditor.mode === "on" ? "Turn auditor off" : "Turn auditor on", () =>
							press(snapshot.auditor.mode === "on" ? "auditor.off" : "auditor.on"),
						)}
						{clearing
							? button("Yes, clear the goal", () => (setClearing(false), press("command", { id: "goal-clear" })))
							: button("Clear…", () => setClearing(true))}
					</Stack>
					{snapshot.auditorProgress && <Text>Auditing…</Text>}
					{snapshot.auditResult && (
						<Text style={{ whiteSpace: "pre-wrap" }}>{`Last audit: ${snapshot.auditResult.verdict}\n${snapshot.auditResult.report}`}</Text>
					)}
					{snapshot.recentActivity.map((item) => (
						<Text key={`${item.at}${item.text}`}>{item.text}</Text>
					))}
				</>
			) : (
				<>
					<Text>No goal is focused in this session.</Text>
					<TextArea aria-label="New goal" placeholder="What should be done?" value={objective} onChange={(event) => setObjective(event.currentTarget.value)} />
					{button("Start goal", () => objective.trim() && (press("command", { id: "goal-direct", args: objective.trim() }), setObjective("")))}
				</>
			)}
			{others.length > 0 && <Text>Other open goals</Text>}
			{others.map((item) => (
				<Stack key={item.id} align="center" direction="row" gap="small">
					<Text>{item.title}</Text>
					{button("Focus", () => press("focus", { goalId: item.id }))}
				</Stack>
			))}
			{said && <Text style={{ whiteSpace: "pre-wrap" }}>{said}</Text>}
			<ErrorLine text={action.error} />
		</Stack>
	);
}
