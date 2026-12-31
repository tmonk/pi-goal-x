// pi-goal-x on a Pi Roam server: it registers the question cards, and makes a session for each pi chat that has none.
import { type Ctx, defineFacet, type PiRoamPrincipal, sessionOf, withTicks, Workspace } from "@earendil-works/pi-roam/v1";
import { admitOwner, makeWorkspace, serveRequestTypes, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { ChatsRemote, DIALOGS, GoalRemote, type PiChat } from "./contract.ts";

export default defineFacet((host, self) => {
	serveRequestTypes(self, [...DIALOGS]);
	/** The pi chats that have, or are getting, a session: two tabs that find one at once make one. */
	const made = new Set<string>();
	host.serve(
		ChatsRemote,
		({ session }, principal) => ({
			open: async ({ chats, start }, ctx: Ctx<PiRoamPrincipal>) => {
				const { person } = principal as Extract<PiRoamPrincipal, { kind: "person" }>;
				const things = await ctx.get(Things, {});
				const beside = (await ctx.get(Workspace, { workspace: session })).info.value.parent ?? (await things.pi({}, ctx));
				const out: { session: string; file: string }[] = [];
				// Made one at a time; each then reads its own chat in, all at once. Roam dates each by its last message.
				for (const chat of chats as PiChat[]) {
					if (made.has(chat.file)) continue;
					made.add(chat.file);
					const { workspace } = await makeWorkspace(things, SessionWorkspace, { workspace: beside, name: chat.title, input: start as never, by: { kind: "person", person } }, ctx);
					out.push({ session: sessionOf(workspace), file: chat.file });
				}
				await Promise.all(out.map(async ({ session, file }) => withTicks(await ctx.get(GoalRemote, { session: session as never }), "send")!.action({ name: "chat.link", params: { file } }, ctx)));
				return out.map(({ session }) => session);
			},
		}),
		{ admit: admitOwner },
	);
});
