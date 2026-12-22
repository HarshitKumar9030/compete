import { createServer } from 'node:http';
import { EFFORTS, createPlayer, listModels, parseModel } from './models.mjs';

const PORT = Number(process.env.PORT) || 8765;
const IDLE_MS = 5 * 60_000;
const players = new Map(); // "gameId:side" -> { player, usedAt }

function getPlayer({ side, gameId, model, effort }) {
  const key = `${gameId}:${side}`;
  const held = players.get(key);
  if (held && !held.player.closed
      && held.player.id === model && held.player.effort === effort) {
    held.usedAt = Date.now();
    return held.player;
  }
  held?.player.close();
  const player = createPlayer(model, effort);
  players.set(key, { player, usedAt: Date.now() });
  return player;
}

function validate(b) {
  if (!['white', 'black'].includes(b?.side)) return 'bad side';
  if (!parseModel(b.model)) return 'bad model';
  if (!EFFORTS.includes(b.effort)) return 'bad effort';
  if (typeof b.gameId !== 'string') return 'bad gameId';
  return null;
}

function validatePosition(b) {
  if (typeof b.fen !== 'string' || !Array.isArray(b.sans)) return 'bad position';
  if (!Array.isArray(b.legal) || !b.legal.length) return 'no legal moves';
  return null;
}

async function readJson(req) {
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 200_000) throw new Error('request too large');
  }
  return JSON.parse(raw || '{}');
}

async function playMove(body, res) {
  const started = Date.now();
  let moved = false;
  const send = (event) => { if (!res.destroyed) res.write(`${JSON.stringify(event)}\n`); };
  res.writeHead(200, { 'content-type': 'application/x-ndjson' });
  const player = getPlayer(body);
  const heartbeat = setInterval(() => send({ type: 'ping' }), 5000);
  // Paused or position changed while thinking: stop that turn right away.
  res.on('close', () => { if (!moved && !res.writableFinished) player.close(); });
  try {
    await player.play(body, (event) => {
      if (event.type === 'move') {
        moved = true;
        event.ms = Date.now() - started;
        console.log(`${body.side.padEnd(5)} ${body.model} ${event.uci} ${event.ms}ms`);
      }
      send(event);
    });
    send({ type: 'done' });
  } catch (e) {
    if (!res.destroyed) console.error(`${body.side} ${body.model}: ${e.message}`);
    send({ type: 'error', message: e.message });
  } finally {
    clearInterval(heartbeat);
    res.end();
  }
}

const server = createServer(async (req, res) => {
  const reply = (code, data) => {
    res.writeHead(code, { 'content-type': 'application/json' });
    res.end(JSON.stringify(data));
  };
  // Only the extension may use this server; ordinary websites cannot fake this header.
  if (req.method !== 'POST' || !req.headers.origin?.startsWith('chrome-extension://')) {
    return reply(403, { error: 'Extension only' });
  }
  let body;
  try { body = await readJson(req); } catch { return reply(400, { error: 'bad request' }); }
  if (req.url === '/health') return reply(200, { ok: true });
  if (req.url === '/models') return reply(200, { groups: await listModels() });
  if (req.url !== '/warm' && req.url !== '/move') return reply(404, { error: 'not found' });

  const problem = validate(body) ?? (req.url === '/move' ? validatePosition(body) : null);
  if (problem) return reply(400, { error: problem });
  if (req.url === '/warm') {
    getPlayer(body);
    return reply(200, { ok: true });
  }
  return playMove(body, res);
});

setInterval(() => {
  for (const [key, held] of players) {
    if (Date.now() - held.usedAt > IDLE_MS) {
      held.player.close();
      players.delete(key);
    }
  }
}, 60_000).unref();

const shutdown = () => {
  for (const { player } of players.values()) player.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

server.on('error', (e) => {
  console.error(e.code === 'EADDRINUSE' ? `Port ${PORT} is busy. Is the server already running?` : e.message);
  process.exit(1);
});
server.listen(PORT, '127.0.0.1', () => console.log(`Compete is ready on http://127.0.0.1:${PORT}`));
