// A small stand-in for lichess.org: one bot account, challenges, and an opponent that plays random legal moves.
import { createServer } from 'node:http';
import { Chess } from 'chess.js';

export async function startMock({ port = 0, replyMs = 5, pickMove, botColor = 'white', initialFen } = {}) {
  const events = new Set();
  const games = new Map();
  const log = [];
  let nextId = 1;
  const line = (res, data) => res.write(`${JSON.stringify(data)}\n`);
  const broadcast = (data) => events.forEach((res) => line(res, data));
  const pick = pickMove ?? ((chess) => { const m = chess.moves({ verbose: true }); return m[Math.floor(Math.random() * m.length)].lan; });

  const state = (g) => ({
    type: 'gameState', moves: g.moves.join(' '), wtime: g.clock.w, btime: g.clock.b, winc: 3000, binc: 3000,
    status: g.status, ...(g.winner && { winner: g.winner }),
  });
  function push(g) {
    g.streams.forEach((res) => line(res, state(g)));
    if (g.status !== 'started') { g.streams.forEach((res) => res.end()); broadcast({ type: 'gameFinish', game: { gameId: g.id } }); }
  }
  function apply(g, uci) {
    g.chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
    g.moves.push(uci);
    if (g.chess.isCheckmate()) { g.status = 'mate'; g.winner = g.chess.turn() === 'w' ? 'black' : 'white'; }
    else if (g.chess.isStalemate()) g.status = 'stalemate';
    else if (g.chess.isDraw()) g.status = 'draw';
    push(g);
  }
  function opponentTurn(g) {
    if (g.status !== 'started' || g.chess.turn() === g.botColor[0]) return;
    setTimeout(() => { if (g.status === 'started') apply(g, pick(g.chess)); }, replyMs);
  }
  function startGame(id, foe) {
    const g = { id, foe, botColor, chess: initialFen ? new Chess(initialFen) : new Chess(), moves: [], status: 'started', streams: new Set(), clock: { w: 300000, b: 300000 } };
    games.set(id, g);
    broadcast({ type: 'gameStart', game: { gameId: id } });
    opponentTurn(g);
    return g;
  }

  const server = createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    const form = Object.fromEntries(new URLSearchParams(raw));
    const ok = (data = { ok: true }) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)); };
    const bad = (code, error) => { res.writeHead(code); res.end(JSON.stringify({ error })); };
    if (req.headers.authorization !== 'Bearer test') return bad(401, 'No such token');
    if (req.method === 'POST') log.push({ path: req.url, form });
    let m;
    if (req.url === '/api/account') return ok({ id: 'competebot', username: 'CompeteBot', title: 'BOT' });
    if (req.url === '/api/stream/event') {
      res.writeHead(200); res.write('\n'); events.add(res);
      for (const g of games.values()) if (g.status === 'started') line(res, { type: 'gameStart', game: { gameId: g.id } });
      return res.on('close', () => events.delete(res));
    }
    if (req.url === '/api/challenge/ai') { const g = startGame(`ai${nextId++}`, { aiLevel: Number(form.level) }); return ok({ id: g.id }); }
    if ((m = req.url.match(/^\/api\/challenge\/(\w+)\/(accept|decline)$/))) {
      ok();
      if (m[2] === 'accept') startGame(m[1], { id: 'viewer', name: 'Viewer', title: null, rating: 1500 });
      return;
    }
    if ((m = req.url.match(/^\/api\/bot\/game\/stream\/(\w+)$/))) {
      const g = games.get(m[1]);
      if (!g) return bad(404, 'Not found');
      const me = { id: 'competebot', name: 'CompeteBot', title: 'BOT', rating: 2000 };
      res.writeHead(200);
      line(res, { type: 'gameFull', id: g.id, rated: false, initialFen: initialFen ?? 'startpos', white: g.botColor === 'white' ? me : g.foe, black: g.botColor === 'white' ? g.foe : me, state: state(g) });
      if (g.status !== 'started') return res.end();
      g.streams.add(res);
      return res.on('close', () => g.streams.delete(res));
    }
    if ((m = req.url.match(/^\/api\/bot\/game\/(\w+)\/(move|abort|resign)\/?(\w*)$/))) {
      const g = games.get(m[1]);
      if (!g || g.status !== 'started') return bad(400, 'Game over');
      if (m[2] === 'move') {
        if (g.chess.turn() !== g.botColor[0]) return bad(400, 'Not your turn');
        try { apply(g, m[3]); } catch { return bad(400, 'Illegal move'); }
        ok();
        return opponentTurn(g);
      }
      if (m[2] === 'abort' && g.moves.length >= 2) return bad(400, 'Too late to abort');
      g.status = m[2] === 'abort' ? 'aborted' : 'resign';
      if (m[2] === 'resign') g.winner = g.botColor === 'white' ? 'black' : 'white';
      ok();
      return push(g);
    }
    return bad(404, 'Not found');
  });
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  return {
    url: `http://127.0.0.1:${server.address().port}`, log, games,
    challenge(extra = {}) {
      const id = `ch${nextId++}`;
      broadcast({ type: 'challenge', challenge: { id, challenger: { id: 'viewer', name: 'Viewer' }, variant: { key: 'standard' }, rated: false, timeControl: { type: 'clock', limit: 300, increment: 3 }, ...extra } });
      return id;
    },
    dropStreams() { for (const g of games.values()) g.streams.forEach((res) => res.destroy()); },
    close() { server.closeAllConnections(); server.close(); },
  };
}
