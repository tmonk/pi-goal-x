/**
 * Issue #187 (second report): misses right after `codemode` tool calls. A real Pi
 * session against a mock provider, with a second extension that behaves like Pi's
 * codemode / MCP / tool_search: a tool that appears after start, and another
 * extension that sets the active tool list. Prints, for each request, whether the
 * tool list and the start of the history matched the request before it.
 *
 * argv: variant ("goal" | "plain") and the second extension's behaviour.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { settleIdle, trackShortTimers } from './settle.mjs';
import { createMcpExtension, createToolSearchExtension, createCodemodeExtension, createAgentSession, DefaultResourceLoader, ModelRuntime, SessionManager, SettingsManager, defineTool } from '@earendil-works/pi-coding-agent';
import goalExtension from './eager-goal-extension.ts';

const pending = trackShortTimers();

export async function runCase(args) {
	globalThis.__connectMcp = undefined;
	delete globalThis[Symbol.for('pi-goal-x.liveRetention')];
	const withGoal = args[2] === 'goal';
	const behaviour = args[3] ?? 'none';

	const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'codemode-'));
	fs.mkdirSync(path.join(cwd, '.pi'));
	fs.writeFileSync(path.join(cwd, '.pi', 'pi-goal-x-settings.json'), JSON.stringify({ maxAutonomousRuns: 20 }));
	process.env.PI_GOAL_GLOBAL_SETTINGS_FILE = path.join(cwd, 'absent-global');

	const requests = [];
	const script = [];
	const server = http.createServer(async (req, res) => {
		let body = ''; for await (const chunk of req) body += chunk;
		const parsed = JSON.parse(body);
		requests.push(parsed);
		const call = script.shift();
		res.writeHead(200, { 'content-type': 'text/event-stream' });
		const emit = (delta, finish_reason = null) => res.write(`data: ${JSON.stringify({ id: 'f', object: 'chat.completion.chunk', created: 1, model: parsed.model, choices: [{ index: 0, delta, finish_reason }], ...(finish_reason ? { usage: { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 } } : {}) })}\n\n`);
		if (call) { emit({ role: 'assistant', tool_calls: [{ index: 0, id: `call_${requests.length}`, type: 'function', function: { name: call[0], arguments: JSON.stringify(call[1]) } }] }); emit({}, 'tool_calls'); }
		else { emit({ role: 'assistant', content: `Step ${requests.length} done.` }); emit({}, 'stop'); }
		res.end('data: [DONE]\n\n');
	});
	await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
	const runtime = await ModelRuntime.create({ authPath: path.join(cwd, 'auth'), modelsPath: null, allowModelNetwork: false, refreshOnCreate: false });
	runtime.registerProvider('fixture', { baseUrl: `http://127.0.0.1:${server.address().port}/v1`, api: 'openai-completions', apiKey: 'fixture', models: [{ id: 'm', name: 'm', reasoning: false, input: ['text'], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 200000, maxTokens: 512, ...(process.env.MIDCONVO ? { compat: { supportsMidConvoSystemMessages: true, supportsMidConvoToolAdditions: true, supportsMidConvoToolChanges: true } } : {}) }] });

	const noParams = { type: 'object', properties: { code: { type: 'string' } }, required: ['code'] };
	const simple = (name, text) => defineTool({ name, label: name, description: `${name} tool`, parameters: noParams, execute: async () => ({ content: [{ type: 'text', text }], details: {} }) });

	/** Behaves like codemode + MCP: tools that show up after start, and an owner of the active list. */
	function otherExtension(pi) {
		pi.registerTool(simple('codemode', 'x'.repeat(4000)));
		pi.on('session_start', async () => {
			pi.setActiveTools([...pi.getActiveTools(), 'codemode']);
			if (behaviour === 'late-tool' || behaviour === 'owner') {
				await delay(20);
				pi.registerTool(simple('duckdb_query', 'rows'));
				pi.setActiveTools([...pi.getActiveTools(), 'duckdb_query']);
			}
		});
		if (behaviour === 'owner') {
			// Sets the whole list from its own view each turn, as an extension that "owns" the tools does.
			const mine = ['read', 'bash', 'edit', 'write', 'codemode', 'duckdb_query'];
			pi.on('before_agent_start', async () => { pi.setActiveTools(mine); });
		}
		if (behaviour === 'note') {
			// Like pi-lens on a provider where it does not keep its findings: a message with no
			// time stamp at the end of every request, different each time, gone from the next.
			let n = 0;
			pi.on('context_with_system', async (event) => ({ messages: [...event.messages, { role: 'user', content: `[automated check ${++n}] ${'finding '.repeat(n)}` }] }));
		}
		if (behaviour === 'lens') {
			// Models pi-lens: after each tool run it has findings. Next request it adds them to the
			// last user prompt (as text) or after the last message (as a new message), and keeps
			// them in later requests at the same place.
			const kept = []; let pending = 0; let n = 0;
			pi.on('tool_execution_end', async () => { pending++; });
			pi.on('context_with_system', async (event) => {
				const messages = event.messages.map(m => ({ ...m }));
				const last = messages.at(-1);
				let result = messages;
				for (const entry of kept) {
					const at = result.findIndex(m => m.timestamp === entry.after && m.role === entry.role);
					if (at < 0) continue;
					if (entry.kind === 'user-text') result[at] = { ...result[at], content: `${typeof result[at].content === 'string' ? result[at].content : result[at].content.map(b => b.text ?? '').join('')}\n\n${entry.text}` };
					else result.splice(at + 1, 0, { role: 'user', content: entry.text, timestamp: entry.after + 0.5 });
				}
				if (pending > 0 && last) {
					const text = `[lens] ${++n} findings`; pending = 0;
					const tail = result.at(-1);
					if (tail.role === 'user' && last.role === 'user') { kept.push({ kind: 'user-text', after: tail.timestamp, role: 'user', text }); result = [...result.slice(0, -1), { ...tail, content: `${typeof tail.content === 'string' ? tail.content : tail.content.map(b => b.text ?? '').join('')}\n\n${text}` }]; }
					else { kept.push({ kind: 'after', after: last.timestamp, role: last.role, text }); result = [...result, { role: 'user', content: text, timestamp: last.timestamp + 0.5 }]; }
				}
				return { messages: result };
			});
		}
		if (behaviour === 'discover') {
			// Like tool_search: finds a tool during a turn and adds it to the active list.
			let seen = 0;
			pi.on('tool_execution_end', async () => { if (++seen === 2) { pi.registerTool(simple('mcp_found', 'y')); pi.setActiveTools([...pi.getActiveTools(), 'mcp_found']); } });
		}
		if (behaviour === 'description') {
			// Re-registers codemode with a new description after each call, as a toggle does.
			let n = 0;
			pi.on('tool_execution_end', async () => { n++; pi.registerTool(defineTool({ name: 'codemode', label: 'codemode', description: `codemode tool v${n}`, parameters: noParams, execute: async () => ({ content: [{ type: 'text', text: 'x' }], details: {} }) })); });
		}
	}

	let goalCore;
	const realMode = behaviour.startsWith('real-') ? (behaviour.includes('only') ? 'only' : 'on') : undefined;
	const realCodemode = pi => {
		createCodemodeExtension({ mode: realMode, models: false })(pi);
		pi.on('session_start', async () => {
			pi.setActiveTools([...pi.getActiveTools(), 'codemode']);
			if (behaviour.includes('mid')) {
				// An MCP server connecting (or reconnecting) between two prompts.
				globalThis.__connectMcp = () => { pi.registerTool({ ...simple('duckdb_query', 'rows'), exposure: behaviour.includes('deferred') ? 'deferred' : 'codemode' }); if (!behaviour.includes('deferred')) pi.setActiveTools([...pi.getActiveTools()]); };
			}
			if (behaviour.includes('late')) {
				await delay(20);
				pi.registerTool({ ...simple('duckdb_query', 'rows'), exposure: behaviour.includes('deferred') ? 'deferred' : 'codemode' });
			}
		});
	};
	const mcpExposure = behaviour.startsWith('mcp-') ? behaviour.split('-')[1] : undefined;
	const trigger = path.join(cwd, 'list-changed');
	if (mcpExposure) fs.writeFileSync(path.join(cwd, '.pi', 'mcp.json'), JSON.stringify({ mcpServers: { duck: { command: process.execPath, args: [fileURLToPath(new URL('./mock-mcp-server.mjs', import.meta.url)), trigger], exposure: mcpExposure, description: 'Query a database' } } }));
	const realMcp = () => [createCodemodeExtension({ models: false }), createToolSearchExtension(), createMcpExtension()];
	const loader = new DefaultResourceLoader({ cwd, agentDir: cwd, noExtensions: true, noSkills: true, noThemes: true, noPromptTemplates: true, noContextFiles: true,
		extensionFactories: mcpExposure ? [...(withGoal ? [pi => { goalExtension(pi); goalCore = pi._goalCore; }] : []), ...realMcp()] : realMode ? [...(withGoal ? [pi => { goalExtension(pi); goalCore = pi._goalCore; }] : []), realCodemode] : args[4] === 'first' ? [otherExtension, ...(withGoal ? [pi => { goalExtension(pi); goalCore = pi._goalCore; }] : [])] : [...(withGoal ? [pi => { goalExtension(pi); goalCore = pi._goalCore; }] : []), otherExtension] });
	await loader.reload();
	const { session } = await createAgentSession({ cwd, agentDir: cwd, modelRuntime: runtime, model: runtime.getModel('fixture', 'm'), resourceLoader: loader, sessionManager: SessionManager.create(cwd, path.join(cwd, 'sessions')), settingsManager: SettingsManager.inMemory({ retry: { enabled: false }, compaction: { enabled: false } }) });
	await session.bindExtensions({});

	const call = n => mcpExposure === 'direct' ? ['mcp__duck__duckdb_query', { sql: `select ${n}` }] : mcpExposure ? ['codemode', { code: `return await tools.mcp__duck__duckdb_query({ sql: 'select ${n}' })` }] : ['codemode', { code: realMode ? `const a = await tools.read({ path: 'sample.txt' }); const b = await tools.bash({ command: 'echo ${n}' }); ${behaviour.includes('late') ? "const c = await tools.duckdb_query({ code: 'x' }); " : ''}return [a, b].join('|')` : `step ${n}` }];
	fs.writeFileSync(path.join(cwd, 'sample.txt'), 'hello');
	const log = [];
	const run = async (label, text, calls) => { log.push(label); script.push(...calls); await session.prompt(text); await settleIdle(() => session, requests, pending); };
	const ctx = () => session.extensionRunner.createContext();
	if (withGoal) goalCore.lifecycle.create({ objective: 'Look at the data.', autoContinue: false, sisyphus: false }, ctx());
	await run('prompt-1', 'look at the data', [call(1), call(2), call(3)]);
	globalThis.__connectMcp?.();
	if (mcpExposure) { fs.writeFileSync(trigger, 'x'); await delay(600); }
	if (withGoal) goalCore.lifecycle.pause(ctx());
	await run('prompt-2', 'and again', [call(4), call(5)]);
	if (withGoal) goalCore.scheduler.resume(ctx());
	await run('prompt-3', 'once more', [call(6)]);

	const report = [];
	let prev;
	for (const [i, r] of requests.entries()) {
		const msgs = r.messages.map(m => JSON.stringify(m));
		const tools = JSON.stringify(r.tools);
		let shared = 0, toolsChanged = false;
		if (prev) { while (shared < Math.min(prev.msgs.length, msgs.length) && prev.msgs[shared] === msgs[shared]) shared++; toolsChanged = tools !== prev.tools; }
		report.push({ last: JSON.stringify(r.messages.at(-1)).slice(0, 110), request: i + 1, messages: msgs.length, toolsChanged, lostFrom: prev ? (shared >= prev.msgs.length - (behaviour === 'note' ? 2 : 1) ? null : shared) : null, toolNames: (r.tools ?? []).map(t => t.function.name).join(','), codemodeDescLen: (r.tools ?? []).find(t => t.function.name === 'codemode')?.function.description.length, descHash: JSON.stringify((r.tools ?? []).map(t => t.function.description)).length });
		prev = { msgs, tools };
	}
	if (process.env.DUMP) console.error(JSON.stringify(requests.at(-1).messages.filter(m => m.role === 'tool').slice(0, 3)).slice(0, 900));
	if (process.env.DUMP_FILE) fs.writeFileSync(process.env.DUMP_FILE, JSON.stringify(requests));
	session.dispose?.(); server.closeAllConnections(); server.close(); fs.rmSync(cwd, { recursive: true, force: true });
	return { withGoal, behaviour, report };
}

// argv[2] is a JSON list of jobs, each the arguments of one run (variant, behaviour, order). They run one after another in this
// process, so Pi's modules load once for all of them.
const jobs = JSON.parse(process.argv[2]);
const out = [];
for (const job of jobs) out.push(await runCase(['', '', ...job]));
console.log(JSON.stringify(out));
process.exit(0);
