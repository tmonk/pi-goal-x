import { setTimeout as delay } from 'node:timers/promises';

/**
 * Wait until a session has gone quiet: it is not streaming or compacting and no new request has
 * reached the fake provider for `quiet` ms. Tests use this instead of a fixed
 * sleep, which is too short on a busy machine and too long on a quick one.
 */
export async function settle(getSession, requests, { quiet = 300, max = 30000 } = {}) {
	const deadline = Date.now() + max;
	let seen = -1, since = Date.now();
	while (Date.now() < deadline) {
		if (getSession().isStreaming || getSession().isCompacting || requests.length !== seen) { seen = requests.length; since = Date.now(); }
		else if (Date.now() - since >= quiet) return;
		await delay(25);
	}
	throw new Error(`The session did not settle within ${max} ms`);
}

/**
 * Short timers (two seconds or less) that were set and have not fired yet, in every module of this process. A goal's
 * continuation and pacing run on such timers, so "nothing is pending" is how a test knows the session has really gone
 * quiet, without sleeping. Call once, before the code under test sets any timer.
 */
export function trackShortTimers(limitMs = 2000) {
	const pending = new Set();
	const realSet = globalThis.setTimeout, realClear = globalThis.clearTimeout;
	globalThis.setTimeout = (fn, ms, ...args) => {
		if (typeof fn !== 'function' || !(Number(ms) <= limitMs)) return realSet(fn, ms, ...args);
		const handle = realSet((...a) => { pending.delete(handle); fn(...a); }, ms, ...args);
		pending.add(handle);
		return handle;
	};
	globalThis.clearTimeout = handle => { pending.delete(handle); return realClear(handle); };
	return pending;
}

const tick = () => new Promise(resolve => setImmediate(resolve));

/**
 * Wait until a session is idle without sleeping: it is not streaming or compacting, no short timer is pending and no
 * new request has arrived for a few turns of the event loop. Quick on a quick machine, correct on a slow one.
 */
export async function settleIdle(getSession, requests, pending, { max = 30000 } = {}) {
	const deadline = Date.now() + max;
	let seen = -1, calm = 0;
	while (Date.now() < deadline) {
		const busy = getSession().isStreaming || getSession().isCompacting || pending.size > 0 || requests.length !== seen;
		seen = requests.length;
		calm = busy ? 0 : calm + 1;
		if (calm >= 3) return;
		await tick();
	}
	throw new Error(`The session did not settle within ${max} ms`);
}

/** Wait until `done()` is true, a turn of the event loop at a time. */
export async function until(done, { max = 10000 } = {}) {
	const deadline = Date.now() + max;
	while (!done()) {
		if (Date.now() > deadline) throw new Error(`Timed out after ${max} ms`);
		await tick();
	}
}
