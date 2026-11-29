/** A tiny MCP server over stdio: one tool, and an extra tool after a file appears (list_changed). */
import fs from 'node:fs';
import readline from 'node:readline';
const flag = process.argv[2];
const tool = (name) => ({ name, description: `${name} runs a query`, inputSchema: { type: 'object', properties: { sql: { type: 'string' } }, required: ['sql'] } });
let extra = false;
const send = message => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
const rl = readline.createInterface({ input: process.stdin });
rl.on('line', line => {
	const request = JSON.parse(line);
	if (request.method === 'initialize') send({ id: request.id, result: { protocolVersion: request.params.protocolVersion, capabilities: { tools: { listChanged: true } }, serverInfo: { name: 'duck', version: '1' }, instructions: 'Query a database.' } });
	else if (request.method === 'tools/list') send({ id: request.id, result: { tools: [tool('duckdb_query'), ...(extra ? [tool('duckdb_schema')] : [])] } });
	else if (request.method === 'tools/call') send({ id: request.id, result: { content: [{ type: 'text', text: 'rows: 42' }] } });
	else if (request.id !== undefined) send({ id: request.id, result: {} });
});
rl.on('close', () => process.exit(0));
if (flag) setInterval(() => { if (!extra && fs.existsSync(flag)) { extra = true; send({ method: 'notifications/tools/list_changed' }); } }, 50);
