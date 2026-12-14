/**
 * A WebSocket endpoint that speaks Pi's Codex protocol, for tests. No network, no account, no credit.
 *
 * Pi's Codex provider opens `ws://<base>/codex/responses`, sends each request as a text frame
 * `{"type":"response.create", ...body}` and reads the response events back as text frames. After the first request
 * on a connection it sends only the new input items with a `previous_response_id`, as long as the request starts
 * with the whole request before plus its reply (pi-ai `getCachedWebSocketInputDelta`). This server keeps what the
 * real one keeps per connection: the last response id and the whole input so far.
 *
 * Framing is RFC 6455 by hand, because Node has no WebSocket server.
 */
import crypto from 'node:crypto';

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

function frame(opcode, payload) {
	const length = payload.length;
	const header = length < 126 ? Buffer.from([0x80 | opcode, length]) : length < 65536 ? Buffer.from([0x80 | opcode, 126, length >> 8, length & 255]) : (() => { const h = Buffer.alloc(10); h[0] = 0x80 | opcode; h[1] = 127; h.writeBigUInt64BE(BigInt(length), 2); return h; })();
	return Buffer.concat([header, payload]);
}

/** Read the complete client frames out of `buffer`; returns what is left over. */
function readFrames(buffer, onFrame) {
	for (;;) {
		if (buffer.length < 2) return buffer;
		const opcode = buffer[0] & 15, fin = (buffer[0] & 128) !== 0, masked = (buffer[1] & 128) !== 0;
		let length = buffer[1] & 127, offset = 2;
		if (length === 126) { if (buffer.length < 4) return buffer; length = buffer.readUInt16BE(2); offset = 4; }
		else if (length === 127) { if (buffer.length < 10) return buffer; length = Number(buffer.readBigUInt64BE(2)); offset = 10; }
		const end = offset + (masked ? 4 : 0) + length;
		if (buffer.length < end) return buffer;
		const mask = masked ? buffer.subarray(offset, offset + 4) : undefined;
		const payload = Buffer.from(buffer.subarray(offset + (masked ? 4 : 0), end));
		if (mask) for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];
		onFrame({ opcode, fin, payload });
		buffer = buffer.subarray(end);
	}
}

/**
 * Accept WebSocket upgrades on `server`. `onRequest(connection, body)` is called for each `response.create` message
 * and answers through `connection.send(event)`; `connection` also carries `id` and a `state` object of the caller's.
 */
export function attachCodexWebSocket(server, onRequest) {
	let connections = 0;
	server.on('upgrade', (req, socket) => {
		const key = req.headers['sec-websocket-key'];
		if (!key) { socket.destroy(); return; }
		socket.write(['HTTP/1.1 101 Switching Protocols', 'Upgrade: websocket', 'Connection: Upgrade', `Sec-WebSocket-Accept: ${crypto.createHash('sha1').update(key + GUID).digest('base64')}`, '', ''].join('\r\n'));
		const connection = { id: ++connections, state: {}, headers: req.headers, url: req.url, closed: false,
			send: event => { if (!socket.destroyed) socket.write(frame(1, Buffer.from(JSON.stringify(event)))); },
			close: () => { socket.end(frame(8, Buffer.alloc(0))); } };
		let pending = Buffer.alloc(0), message = [];
		socket.on('data', chunk => {
			pending = readFrames(Buffer.concat([pending, chunk]), ({ opcode, fin, payload }) => {
				if (opcode === 8) { connection.closed = true; socket.end(frame(8, Buffer.alloc(0))); return; }
				if (opcode === 9) { socket.write(frame(10, payload)); return; }
				if (opcode === 1 || opcode === 0) {
					message.push(payload);
					if (!fin) return;
					const text = Buffer.concat(message).toString(); message = [];
					Promise.resolve(onRequest(connection, JSON.parse(text))).catch(error => { console.error('codex ws handler failed', error); socket.destroy(); });
				}
			});
		});
		socket.on('close', () => { connection.closed = true; });
		socket.on('error', () => { connection.closed = true; });
	});
}
