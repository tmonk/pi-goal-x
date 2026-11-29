import test from "node:test";
import assert from "node:assert/strict";
import { RequestTrace } from "../extensions/goal-request-trace.ts";

const user = (text: string, marked = false) => ({ role: "user", content: [{ type: "text", text, ...(marked ? { cache_control: { type: "ephemeral" } } : {}) }] });
const request = (messages: unknown[], tools: unknown[] = [{ name: "a" }], system = "sys") => ({ system, tools, messages });

test("request trace: says nothing before any request", () => {
	assert.equal(new RequestTrace().note(), undefined);
});

test("request trace: appends, a new live tail and moved cache markers are not changes", () => {
	const trace = new RequestTrace();
	trace.observe("s", request([user("one"), user("tail-1", true)]));
	trace.observe("s", request([user("one", true), user("tail-1"), user("two"), user("tail-2", true)]));
	trace.observe("s", request([user("one"), user("tail-1"), user("two"), user("tail-2"), user("three")]));
	assert.equal(trace.note(), "Request prefix unchanged for all 3 requests");
});

test("request trace: names a changed tool list", () => {
	const trace = new RequestTrace();
	trace.observe("s", request([user("one"), user("tail")]));
	trace.observe("s", request([user("one"), user("tail")], [{ name: "a" }, { name: "codemode" }]));
	assert.match(trace.note() ?? "", /changed 1 time in 2 requests; last on request 2: the tool list changed/);
});

test("request trace: names a changed system prompt", () => {
	const trace = new RequestTrace();
	trace.observe("s", request([user("one")]));
	trace.observe("s", request([user("one")], [{ name: "a" }], "other"));
	assert.match(trace.note() ?? "", /the system prompt changed/);
});

test("request trace: names an edited earlier message and a shortened history", () => {
	const trace = new RequestTrace();
	trace.observe("s", request([user("one"), user("two"), user("tail")]));
	trace.observe("s", request([user("one"), user("two edited"), user("tail")]));
	assert.match(trace.note() ?? "", /message 2 \(user\) was edited/);
	trace.observe("s", request([user("one")]));
	assert.match(trace.note() ?? "", /changed 2 times in 3 requests; last on request 3: history got shorter/);
});

test("request trace: sessions do not compare against each other", () => {
	const trace = new RequestTrace();
	trace.observe("a", request([user("one"), user("tail")]));
	trace.observe("b", request([user("different"), user("tail")]));
	assert.equal(trace.note(), "Request prefix unchanged for all 2 requests");
});

test("request trace: ignores payloads without a message list", () => {
	const trace = new RequestTrace();
	trace.observe("s", { nothing: true });
	trace.observe("s", undefined);
	assert.equal(trace.note(), undefined);
});
