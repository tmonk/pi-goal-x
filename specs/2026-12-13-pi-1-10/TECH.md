# Run and test on Pi 1.10.0

The dev dependency moves from Pi 1.4.0 to 1.10.0. The peer range stays `>=1.4.0 <2.0.0`.

## What changed in Pi that we had to follow

- `@earendil-works/pi-ai` no longer exports `Type` or `StringEnum` (the extension view Pi gives to extensions still does). Tool schemas now use `typebox`, a declared peer that Pi provides, plus a local `StringEnum` that builds the same `{ type: "string", enum }` schema. The wire schemas are unchanged: the cache gate (candidate against the pinned release payload) and the surface baseline pass.
- The compiled package takes pi's packages from the host at runtime. `typebox` is now one of them. typebox exports a `Symbol` builder, so the generated host module reads `globalThis.Symbol`.
- Pi 1.10 adds a `<model>` section to the system prompt at request time, lists the tools in another order, and moved the codemode tool list from the tool description into the system prompt. Checks that compared our request with Pi's own text now ignore those parts, or compare against the same run without a goal.

## context baseline

`experiments/context/baseline-main.json` was measured again. The only drift is Pi's own text: the base system prompt is 447 characters shorter (3,098 to 2,986 tokens on the smallest request) and the three child requests are 119 characters longer. Extension-attributable characters for the main requests are unchanged.

## The cache gate baseline

The pinned release code (4883b97) imports `Type` from pi-ai, so the gate loads Pi's extension view of pi-ai for it (`experiments/context/pi-ai-extension-view.mjs`), and uses the candidate's `package.json` and lock so both sides name the same installed SDK.
