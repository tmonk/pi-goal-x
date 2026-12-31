// pi-goal-x on a Pi Roam server: it registers the question cards, and makes a session for each pi chat that has none.
import { type Ctx, defineFacet, type PiRoamPrincipal, sessionOf, withTicks, Workspace } from "@earendil-works/pi-roam/v1";
import { admitOwner, makeWorkspace, serveRequestTypes, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { ChatsRemote, DIALOGS, GoalRemote, type PiChat } from "./contract.ts";

export default defineFacet((host, self) => {
	serveRequestTypes(self, [...DIALOGS]);
	/** The pi chats that have, or are getting, a session: two tabs that find one at once make one. */
	const made = new Set<string>();
	/** The look before this one. A second one amid the first would put newer chats under older ones. */
	let before: Promise<unknown> = Promise.resolve();
	host.serve(
		ChatsRemote,
		({ session }, principal) => ({
			open: ({ chats, start }, ctx: Ctx<PiRoamPrincipal>) => {
				const open = async () => {
					const { person } = principal as Extract<PiRoamPrincipal, { kind: "person" }>;
					const things = await ctx.get(Things, {});
					const beside = (await ctx.get(Workspace, { workspace: session })).info.value.parent ?? (await things.pi({}, ctx));
					const out: { session: string; file: string }[] = [];
					// One at a time, oldest first: Roam lists the session it last heard from on top.
					for (const chat of chats as PiChat[]) {
						if (made.has(chat.file)) continue;
						made.add(chat.file);
						const { workspace } = await makeWorkspace(things, SessionWorkspace, { workspace: beside, name: chat.title, input: start as never, by: { kind: "person", person } }, ctx);
						out.push({ session: sessionOf(workspace), file: chat.file });
					}
					for (const { session, file } of out) await withTicks(await ctx.get(GoalRemote, { session: session as never }), "send")!.action({ name: "chat.link", params: { file } }, ctx);
					return out.map(({ session }) => session);
				};
				const after = before.then(open);
				before = after.catch(() => {});
				return after;
			},
		}),
		{ admit: admitOwner },
	);
});
