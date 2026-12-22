import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';

// A stand-in for Ollama, LM Studio or llama.cpp: same HTTP API, scripted replies.
const requests = [];
let replies = [];
const app = createServer(async (req, res) => {
  if (req.url === '/v1/models') return res.end(JSON.stringify({ data: [{ id: 'org/tiny-chess.gguf' }, { id: 'nomic-embed' }] }));
  let raw = '';
  for await (const chunk of req) raw += chunk;
  requests.push(JSON.parse(raw));
  const reply = replies.shift();
  if (reply === null) return; // never answers
  if (typeof reply === 'number') { res.writeHead(reply); return res.end('model not loaded'); }
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  for (const content of reply.match(/.{1,3}/gs)) {
    const line = `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`;
    res.write(line.slice(0, 20)); // split mid-event
    await new Promise(setImmediate);
    res.write(line.slice(20));
  }
  res.end('data: [DONE]\n\n');
});
await new Promise((r) => app.listen(0, '127.0.0.1', r));
process.env.COMPETE_LOCAL_URL = `http://127.0.0.1:${app.address().port}/v1/`;
const { createPlayer, listModels, parseModel } = await import('../server/models.mjs');
test.after(() => { app.closeAllConnections(); app.close(); });

const position = {
  fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', sans: [],
  legal: [{ san: 'e4', uci: 'e2e4' }, { san: 'Nf3', uci: 'g1f3' }],
};
async function play(...script) {
  replies = script;
  requests.length = 0;
  const events = [];
  const player = createPlayer('custom:org/tiny-chess.gguf', 'low');
  try { await player.play(position, (e) => events.push(e)); } finally { player.close(); }
  return events;
}
const moves = (events) => events.filter((e) => e.type === 'move').map((e) => e.uci);

test('lists running local models by a readable name', async () => {
  const group = (await listModels()).find((g) => g.name === 'Custom server');
  assert.deepEqual(group.models, [{ id: 'custom:org/tiny-chess.gguf', label: 'tiny-chess' }]);
  assert.equal(group.effort, false);
});

test('a local model plays a move and explains it', async () => {
  const events = await play('MOVE e2e4 | Takes the center.');
  assert.deepEqual(moves(events), ['e2e4']);
  assert.equal(events.at(-1).text, 'Takes the center.');
  assert.equal(requests[0].model, 'org/tiny-chess.gguf');
});

test('ignores moves a reasoning model only thinks about', async () => {
  assert.deepEqual(moves(await play('<think>MOVE e2e4 | maybe</think>MOVE g1f3 | Develops.')), ['g1f3']);
});

test('asks again after an illegal move, then gives up', async () => {
  const events = await play('MOVE e2e5 | Bold', 'MOVE Nf3 | Develops.');
  assert.deepEqual(events[0], { type: 'illegal', uci: 'e2e5' });
  assert.deepEqual(moves(events), ['g1f3']);
  assert.match(requests[1].messages[1].content, /e2e5, is not legal/);
  await assert.rejects(play('no', 'no', 'no'), /3 illegal moves/);
});

test('reports a server error and stops a hung request when closed', async () => {
  await assert.rejects(play(500), /model not loaded/);
  replies = [null];
  const player = createPlayer('custom:org/tiny-chess.gguf', 'low');
  const turn = player.play(position, () => {});
  setTimeout(() => player.close(), 50);
  await assert.rejects(turn, /Cancelled/);
});

test('accepts only known providers and safe names', () => {
  assert.deepEqual(parseModel('ollama:qwen3:8b'), { provider: 'ollama', model: 'qwen3:8b' });
  assert.equal(parseModel('codex:gpt-6.3-astra').provider, 'codex');
  for (const bad of ['claude-opus-5-6', 'claude:--help', 'codex:a b', 'toString:x', 'evil:x', '', undefined]) assert.equal(parseModel(bad), null);
});
