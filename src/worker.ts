import { defineFacet } from "@earendil-works/pi-roam/v1";
import { defineExtension } from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins } from "@earendil-works/pi-roam/v1/worker/harness";
import { Type } from "typebox";
import { goalPrompt } from "../extensions/prompts/goal-prompts.ts";

export default defineFacet((_host, self) => {
	self.contribute(HarnessPlugins, [defineExtension({ name: "goal-x", sections: [{ key: "goal-x", render: () => typeof goalPrompt + typeof Type }] })]);
});
