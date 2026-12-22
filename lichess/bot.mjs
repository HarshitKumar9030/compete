import { EventEmitter } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import { DEFAULT_MODEL, createPlayer } from '../server/models.mjs';
import { LichessError } from './api.mjs';
import { declineReason, readPosition, thinkingPlan } from './rules.mjs';

const OVER = (status) => status !== 'created' && status !== 'started';

/** Plays Lichess games with the chosen model. Emits "change" whenever `view()` would differ. */
export class Bot extends EventEmitter {
  constructor(api, account, { newPlayer = createPlayer, retryMs = 5000 } = {}) {
    super();
    this.api = api;
    this.account = account;
    this.newPlayer = newPlayer;
    this.retryMs = retryMs;
    this.settings = { model: DEFAULT_MODEL, effort: 'low', accepting: false, allowRated: false };
    this.connected = false;
    this.notice = '';
    this.record = { won: 0, drawn: 0, lost: 0 };
    this.games = new Map();
    this.shown = null; // the game on the panel; stays after it ends
    this.stopping = new AbortController();
    this.pendingUntil = 0; // a game we accepted or created that has not started yet
  }

  changed() { this.emit('change'); }

  view() {
    return {
      name: this.account.username,
      settings: this.settings,
      connected: this.connected,
      notice: this.notice,
      record: this.record,
      busy: this.busy(),
      game: this.shown,
    };
  }

  busy() { return this.games.size > 0 || Date.now() < this.pendingUntil; }

  update(changes) {
    Object.assign(this.settings, changes);
    this.notice = '';
    this.changed();
  }

  async playStockfish(level) {
    if (this.busy()) throw new Error('Finish the current game first.');
    this.pendingUntil = Date.now() + 15_000;
    try {
      await this.api.post('/api/challenge/ai', { level, 'clock.limit': 300, 'clock.increment': 3, color: 'random' });
    } catch (e) {
      this.pendingUntil = 0;
      throw e;
    }
    this.changed();
  }

  /** Disconnects and ends every model process. Lichess keeps open games, so a restart resumes them. */
  stop() {
    this.stopping.abort();
    for (const game of this.games.values()) game.player?.close();
  }

  /** Listens for challenges and games until stopped or the token is rejected. */
  async run() {
    while (!this.stopping.signal.aborted) {
      let wait = this.retryMs;
      try {
        const onOpen = () => { this.connected = true; this.changed(); };
        for await (const event of this.api.stream('/api/stream/event', this.stopping.signal, onOpen)) await this.onEvent(event);
      } catch (e) {
        if (this.stopping.signal.aborted) return;
        if (e.status === 401 || e.status === 403) throw e;
        if (e.status === 429) wait = 60_000;
        console.error(`Event stream: ${e.message}`);
      }
      this.connected = false;
      this.changed();
      await sleep(wait);
    }
  }

  async onEvent(event) {
    if (event.type === 'gameStart') {
      const id = event.game.gameId;
      this.pendingUntil = 0;
      if (!this.games.has(id)) {
        this.playGame(id).catch((e) => console.error(`Game ${id}: ${e.message}`));
      }
    } else if (event.type === 'challenge') {
      await this.onChallenge(event.challenge);
    }
    this.changed();
  }

  async onChallenge(challenge) {
    if (challenge.challenger?.id === this.account.id) return;
    const reason = declineReason(challenge, { ...this.settings, busy: this.busy() });
    try {
      if (reason) return await this.api.post(`/api/challenge/${challenge.id}/decline`, { reason });
      this.pendingUntil = Date.now() + 15_000;
      await this.api.post(`/api/challenge/${challenge.id}/accept`);
      console.log(`Accepted ${challenge.challenger?.name}`);
    } catch (e) {
      this.pendingUntil = 0; // usually canceled before we answered
      console.error(`Challenge ${challenge.id}: ${e.message}`);
    }
  }

  async playGame(id) {
    const game = {
      id, url: `${this.api.base}/${id}`, side: null, opponent: '', rated: false,
      fen: '', turn: 'white', ply: 0, lastMove: null, sans: [], clock: null,
      thinkingSince: null, san: '', say: '', result: '', playedBy: '',
      stats: { moves: 0, totalMs: 0, lastMs: null, illegal: 0 },
    };
    // Working state, kept out of what the panel receives.
    Object.defineProperties(game, Object.fromEntries(
      ['player', 'claimTimer', 'initialFen', 'latest', 'busyPly', 'over']
        .map((key) => [key, { value: null, writable: true, enumerable: false }]),
    ));
    this.games.set(id, game);
    this.shown = game;
    try {
      while (!game.over) {
        try {
          for await (const event of this.api.stream(`/api/bot/game/stream/${id}`, this.stopping.signal)) {
            this.onGameEvent(game, event);
            if (game.over) break;
          }
        } catch (e) {
          if (this.stopping.signal.aborted) return;
          if (e instanceof LichessError && e.status === 404) break;
          console.error(`Game ${id}: ${e.message}`);
        }
        if (!game.over) await sleep(this.retryMs);
      }
    } finally {
      clearTimeout(game.claimTimer);
      game.thinkingSince = null;
      this.games.delete(id);
      this.changed();
      // Let the comment on the final move finish arriving.
      if (game.player) await Promise.race([game.player.queue, sleep(8000, undefined, { ref: false })]);
      game.player?.close();
    }
  }

  onGameEvent(game, event) {
    if (event.type === 'gameFull') {
      game.initialFen = event.initialFen;
      game.side = event.white.id === this.account.id ? 'white' : 'black';
      const foe = game.side === 'white' ? event.black : event.white;
      game.opponent = foe.aiLevel ? `Stockfish level ${foe.aiLevel}`
        : `${foe.title ? `${foe.title} ` : ''}${foe.name}${foe.rating ? ` (${foe.rating})` : ''}`;
      game.rated = event.rated;
      this.onState(game, event.state);
    } else if (event.type === 'gameState') {
      this.onState(game, event);
    } else if (event.type === 'opponentGone') {
      clearTimeout(game.claimTimer);
      if (event.gone && event.claimWinInSeconds !== undefined) {
        game.claimTimer = setTimeout(() => {
          this.api.post(`/api/bot/game/${game.id}/claim-victory`).catch(() => {});
        }, event.claimWinInSeconds * 1000 + 500);
      }
    }
    this.changed();
  }

  onState(game, state) {
    const position = readPosition(game.initialFen, state.moves);
    game.latest = { position, state };
    Object.assign(game, {
      fen: position.fen, turn: position.turn, ply: position.ply, lastMove: position.lastMove, sans: position.sans,
      clock: { white: state.wtime, black: state.btime, at: Date.now() },
    });
    if (OVER(state.status)) return this.finish(game, state);
    if (position.turn !== game.side || game.busyPly === position.ply) return;
    game.busyPly = position.ply;
    this.takeTurn(game, position, game.side === 'white' ? state.wtime : state.btime)
      .catch((e) => this.giveUp(game, e));
  }

  finish(game, state) {
    if (game.over) return;
    game.over = true;
    if (state.status === 'aborted' || state.status === 'noStart') game.result = 'Game aborted';
    else {
      const key = !state.winner ? 'drawn' : state.winner === game.side ? 'won' : 'lost';
      this.record[key] += 1;
      const how = { mate: 'by checkmate', resign: 'by resignation', outoftime: 'on time', timeout: 'opponent left', stalemate: 'by stalemate' }[state.status];
      const what = { won: 'Won', drawn: 'Draw', lost: 'Lost' }[key];
      game.result = how && !(key === 'lost' && state.status === 'timeout') ? `${what} ${how}` : what;
    }
    console.log(`${game.url}: ${game.result}`);
  }

  async takeTurn(game, position, remainingMs) {
    const started = Date.now();
    game.thinkingSince = started;
    const { model } = this.settings;
    const plan = thinkingPlan(this.settings.effort, remainingMs);
    let move;
    try {
      move = await this.think(game, position, model, plan.effort, plan.limitMs);
    } catch (e) {
      if (game.over || this.stopping.signal.aborted) return;
      // Too slow or a hiccup: ask once more, quickly.
      console.error(`${model}: ${e.message} Asking again.`);
      move = await this.think(game, position, model, 'low', Math.max(20_000, plan.limitMs));
    }
    if (game.over) return;
    const ms = Date.now() - started;
    await this.sendMove(game, move);
    game.thinkingSince = null;
    game.san = position.legal.find((m) => m.uci === move).san;
    game.playedBy = model;
    game.stats.moves += 1;
    game.stats.lastMs = ms;
    game.stats.totalMs += ms;
    console.log(`${model} ${game.san} ${ms}ms`);
    this.changed();
  }

  /** Resolves with the move as soon as it is known; the comment keeps streaming after that. */
  think(game, position, model, effort, limitMs) {
    if (!game.player || game.player.closed || game.player.id !== model || game.player.effort !== effort) {
      game.player?.close();
      game.player = this.newPlayer(model, effort);
    }
    const { player } = game;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        player.close();
        reject(new Error(`No move after ${Math.round(limitMs / 1000)}s.`));
      }, limitMs);
      player.play(position, (event) => {
        if (event.type === 'move') { clearTimeout(timer); resolve(event.uci); }
        if (event.type === 'illegal') game.stats.illegal += 1;
        if (event.type === 'say') game.say = event.text;
        this.changed();
      }).catch((e) => { clearTimeout(timer); reject(e); });
    });
  }

  async sendMove(game, uci) {
    const path = `/api/bot/game/${game.id}/move/${uci}`;
    try {
      await this.api.post(path);
    } catch (e) {
      if (game.over || game.latest.position.ply > game.busyPly) return; // it did arrive
      await sleep(1000); // the game may have just ended
      if (game.over) return;
      if (e instanceof LichessError && e.status < 500 && e.status !== 429) throw e;
      if (!game.over && game.latest.position.ply === game.busyPly) await this.api.post(path);
    }
  }

  /** The model cannot move (for example, a usage limit). Do not leave the opponent waiting. */
  async giveUp(game, error) {
    if (game.over || this.stopping.signal.aborted) return;
    this.settings.accepting = false;
    this.notice = `The model could not move, so the game was ended and new challenges are off. ${error.message}`;
    console.error(this.notice);
    this.changed();
    const end = (how) => this.api.post(`/api/bot/game/${game.id}/${how}`);
    await end('abort').catch(() => end('resign')).catch((e) => console.error(`Resign: ${e.message}`));
  }
}
