import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { Lichess } from '../lichess/api.mjs';
import { Bot } from '../lichess/bot.mjs';
import { declineReason, readPosition, thinkingPlan } from '../lichess/rules.mjs';
import { startMock } from './mock-lichess.mjs';

const quiet = () => {};
console.log = quiet;
console.error = quiet;
const pickAny = (p) => p.legal[Math.floor(Math.random() * p.legal.length)].uci;

function fakePlayers(play) {
  return (model, effort) => ({
    id: model, effort, closed: false, queue: Promise.resolve(),
    close() { this.closed = true; },
    play(position, emit) { return (this.queue = Promise.resolve(play(position, emit, this))); },
  });
}
async function until(check, ms = 8000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('Timed out');
    await sleep(5);
  }
}
async function setUp(t, mockOptions, play) {
  const mock = await startMock(mockOptions);
  const api = new Lichess('test', mock.url);
  const bot = new Bot(api, await api.account(), { newPlayer: fakePlayers(play), retryMs: 20 });
  bot.run().catch(() => {});
  await until(() => bot.connected); // before any event arrives
  t.after(() => { bot.stop(); mock.close(); });
  return { mock, bot };
}
const legalPlayer = (position, emit) => { emit({ type: 'move', uci: pickAny(position) }); emit({ type: 'say', text: 'Nice' }); };

test('reads castling in both notations, en passant and promotion', () => {
  assert.equal(readPosition('startpos', 'e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 e1h1').sans.at(-1), 'O-O');
  assert.equal(readPosition('startpos', 'e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 e1g1').sans.at(-1), 'O-O');
  assert.equal(readPosition('startpos', 'e2e4 a7a6 e4e5 d7d5 e5d6').sans.at(-1), 'exd6');
  const p = readPosition('7k/P7/8/8/8/8/8/K7 w - - 0 1', '');
  assert.ok(p.legal.some((m) => m.uci === 'a7a8q'));
});

test('declines what the bot should not play', () => {
  const on = { accepting: true, allowRated: false, busy: false };
  const ch = (x = {}) => ({ variant: { key: 'standard' }, rated: false, timeControl: { type: 'clock', limit: 300, increment: 0 }, ...x });
  assert.equal(declineReason(ch(), on), null);
  assert.equal(declineReason(ch(), { ...on, accepting: false }), 'later');
  assert.equal(declineReason(ch(), { ...on, busy: true }), 'later');
  assert.equal(declineReason(ch({ rated: true }), on), 'casual');
  assert.equal(declineReason(ch({ rated: true }), { ...on, allowRated: true }), null);
  assert.equal(declineReason(ch({ variant: { key: 'atomic' } }), on), 'standard');
  assert.equal(declineReason(ch({ timeControl: { type: 'clock', limit: 60, increment: 0 } }), on), 'tooFast');
  assert.equal(declineReason(ch({ timeControl: { type: 'unlimited' } }), on), 'timeControl');
});

test('plays faster when the clock is low', () => {
  assert.deepEqual(thinkingPlan('high', 300_000), { effort: 'high', limitMs: 37_500 });
  assert.equal(thinkingPlan('high', 40_000).effort, 'low');
});

const scripted = {
  white: { bot: ['e2e4', 'f1c4', 'd1h5', 'h5f7'], foe: ['e7e5', 'b8c6', 'g8f6'] },
  black: { bot: ['e7e5', 'd8h4'], foe: ['f2f3', 'g2g4'] },
};
for (const botColor of ['white', 'black']) {
  test(`plays and wins a whole game as ${botColor}`, async (t) => {
    const { bot: mine, foe } = scripted[botColor];
    const { mock, bot } = await setUp(t, { botColor, pickMove: (chess) => foe[Math.floor(chess.history().length / 2)] },
      (position, emit) => emit({ type: 'move', uci: mine[Math.floor(position.ply / 2)] }));
    bot.update({ accepting: true });
    mock.challenge();
    await until(() => bot.shown?.result);
    assert.equal(bot.shown.side, botColor);
    assert.equal(bot.shown.result, 'Won by checkmate');
    assert.deepEqual(bot.record, { won: 1, drawn: 0, lost: 0 });
    assert.equal(bot.shown.stats.moves, mine.length);
  });
}

test('accepts one of two challenges that arrive together', async (t) => {
  const { mock, bot } = await setUp(t, { replyMs: 50 }, legalPlayer);
  bot.update({ accepting: true });
  mock.challenge();
  mock.challenge();
  await until(() => mock.log.filter((l) => l.path.includes('/challenge/')).length === 2);
  assert.equal(mock.log.filter((l) => l.path.endsWith('/accept')).length, 1);
  assert.equal(mock.log.find((l) => l.path.endsWith('/decline')).form.reason, 'later');
});

test('continues after the game connection drops', async (t) => {
  const { mock, bot } = await setUp(t, { replyMs: 10 }, legalPlayer);
  await bot.playStockfish(3);
  await until(() => bot.shown?.ply >= 4 || bot.shown?.result);
  const before = bot.shown.ply;
  mock.dropStreams();
  await until(() => bot.shown.ply >= before + 4 || bot.shown.result);
  assert.equal(bot.shown.opponent, 'Stockfish level 3');
  assert.equal(bot.notice, '');
});

test('keeps the comment on a mating move', async (t) => {
  const { bot } = await setUp(t, { initialFen: '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1' }, async (_, emit) => {
    emit({ type: 'move', uci: 'd1d8' });
    await sleep(200);
    emit({ type: 'say', text: 'Back-rank mate' });
  });
  await bot.playStockfish(1);
  await until(() => bot.shown?.say);
  assert.equal(bot.shown.result, 'Won by checkmate');
  assert.equal(bot.shown.san, 'Rd8#');
});

test('ends the game when the model cannot move', async (t) => {
  const { mock, bot } = await setUp(t, {}, async (_, __, player) => { player.closed = true; throw new Error('Usage limit reached'); });
  bot.update({ accepting: true });
  mock.challenge();
  await until(() => bot.shown?.result);
  assert.equal(bot.shown.result, 'Game aborted');
  assert.equal(bot.settings.accepting, false);
  assert.match(bot.notice, /Usage limit reached/);
});
