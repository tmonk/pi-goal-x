// pi-goal-x on a Pi Roam server: it registers the question cards, and makes a session for each pi chat that has none,
// also in a folder nobody has a session in yet.
import { type Ctx, defineFacet, type PiRoamPrincipal, sessionOf, withTicks, Workspace, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { admitOwner, makeWorkspace, serveRequestTypes, Things } from "@earendil-works/pi-roam/v1/server";
import { MachineConnections, reachMachine } from "@earendil-works/pi-roam/v1/server/environments";
import { type LocationChoiceOrNull, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { goalTitle, hasPi, newPiChats } from "./chats.ts";
import { ChatsRemote, DIALOGS, GoalRemote, type PiChat, PlaceChatsRemote } from "./contract.ts";

export default defineFacet((host, self) => {
	serveRequestTypes(self, [...DIALOGS]);
	/** The pi chats that have, or are getting, a session: two tabs that find one at once make one. */
	const made = new Set<string>();

	/** A session for each chat beside `beside`, and each then reads its own chat in. */
	const bring = async (chats: PiChat[], input: unknown, beside: WorkspaceId, person: unknown, ctx: Ctx<PiRoamPrincipal>) => {
		const things = await ctx.get(Things, {});
		const out: { session: string; file: string }[] = [];
		// Made one at a time; each then reads its own chat in, all at once. Roam dates each by its last message.
		for (const chat of chats) {
			if (made.has(chat.file)) continue;
			made.add(chat.file);
			const { workspace } = await makeWorkspace(things, SessionWorkspace, { workspace: beside, name: chat.title, input: input as never, by: { kind: "person", person: person as never } }, ctx);
			out.push({ session: sessionOf(workspace), file: chat.file });
		}
		await Promise.all(out.map(async ({ session, file }) => withTicks(await ctx.get(GoalRemote, { session: session as never }), "send")!.action({ name: "chat.link", params: { file } }, ctx)));
		return out.map(({ session }) => session);
	};
	const personOf = (principal: PiRoamPrincipal) => (principal as Extract<PiRoamPrincipal, { kind: "person" }>).person;

	host.serve(
		ChatsRemote,
		({ session }, principal) => ({
			open: async ({ chats, start }, ctx: Ctx<PiRoamPrincipal>) => {
				const beside = (await ctx.get(Workspace, { workspace: session })).info.value.parent ?? (await (await ctx.get(Things, {})).pi({}, ctx));
				return bring(chats as PiChat[], start, beside, personOf(principal), ctx);
			},
		}),
		{ admit: admitOwner },
	);
	host.serve(
		PlaceChatsRemote,
		({ workspace }, principal, _admitted, self) => {
			const machines = self.registry(MachineConnections);
			return {
				open: async ({ location }, ctx: Ctx<PiRoamPrincipal>) => {
					const where = location as LocationChoiceOrNull | undefined;
					// A scratch folder is Roam's own: pi has no chats there.
					if (where?.kind !== "folder") return [];
					const { machine, folder } = where.location;
					const at = await reachMachine(await ctx.get(Things, {}), machines.value!, workspace, machine as never, ctx);
					if (!at || !(await hasPi(at.env, folder, ctx))) return [];
					const chats = await newPiChats(at.env, folder, (id) => goalTitle(at.env, folder, id, ctx), ctx);
					// Its model is the place's own default.
					return bring(chats, { location: where }, workspace, personOf(principal), ctx);
				},
			};
		},
		{ admit: admitOwner },
	);
});
