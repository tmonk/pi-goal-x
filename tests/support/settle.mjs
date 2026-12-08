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
