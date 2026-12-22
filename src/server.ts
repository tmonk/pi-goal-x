// pi-goal-x on a Pi Roam server: it registers the question cards.
import { defineFacet } from "@earendil-works/pi-roam/v1";
import { serveRequestTypes } from "@earendil-works/pi-roam/v1/server";
import { DIALOGS } from "./contract.ts";

export default defineFacet((_host, self) => {
	serveRequestTypes(self, [...DIALOGS]);
});
