import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { EFFORTS, listModels, parseModel } from '../server/models.mjs';

const PAGE = new URL('./panel.html', import.meta.url);

function readSettings(body) {
  const changes = {};
  if (parseModel(body.model)) changes.model = body.model;
  if (EFFORTS.includes(body.effort)) changes.effort = body.effort;
  for (const key of ['accepting', 'allowRated']) if (typeof body[key] === 'boolean') changes[key] = body[key];
  return changes;
}

export function startPanel(bot, port) {
  const viewers = new Set();
  let queued = false;
  bot.on('change', () => {
    if (queued) return;
    queued = true;
    setTimeout(() => {
      queued = false;
      const data = `data: ${JSON.stringify(bot.view())}\n\n`;
      for (const res of viewers) res.write(data);
    }, 30);
  });

  const server = createServer(async (req, res) => {
    const hosts = [`127.0.0.1:${port}`, `localhost:${port}`];
    const reply = (code, data) => {
      res.writeHead(code, { 'content-type': 'application/json' });
      res.end(JSON.stringify(data));
    };
    // Only this page may control the bot, not other websites open in the browser.
    if (!hosts.includes(req.headers.host)) return reply(403, { error: 'Local only' });
    if (req.method === 'GET' && req.url === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      return res.end(readFileSync(PAGE));
    }
    if (req.method === 'GET' && req.url === '/models') return reply(200, { groups: await listModels() });
    if (req.method === 'GET' && req.url === '/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
      res.write(`data: ${JSON.stringify(bot.view())}\n\n`);
      viewers.add(res);
      return res.on('close', () => viewers.delete(res));
    }
    if (req.method !== 'POST') return reply(404, { error: 'Not found' });
    if (!hosts.some((h) => req.headers.origin === `http://${h}`)) return reply(403, { error: 'Panel only' });
    try {
      let raw = '';
      for await (const chunk of req) if ((raw += chunk).length > 10_000) throw new Error('Request too large');
      const body = JSON.parse(raw || '{}');
      if (req.url === '/settings') bot.update(readSettings(body));
      else if (req.url === '/stockfish') {
        if (!Number.isInteger(body.level) || body.level < 1 || body.level > 8) throw new Error('Pick a level from 1 to 8.');
        await bot.playStockfish(body.level);
      } else return reply(404, { error: 'Not found' });
      reply(200, { ok: true });
    } catch (e) {
      reply(400, { error: e.message });
    }
  });
  server.on('error', (e) => {
    console.error(e.code === 'EADDRINUSE' ? `Port ${port} is busy. Is the bot already running?` : e.message);
    process.exit(1);
  });
  server.listen(port, '127.0.0.1', () => console.log(`Panel ready: http://127.0.0.1:${port}`));
  return server;
}
