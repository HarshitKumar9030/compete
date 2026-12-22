import { positionPrompt, parseReason, resolveMove } from '../chess-prompt.mjs';

const MAX_ATTEMPTS = 3;

/**
 * One model playing one side of one game. Subclasses implement
 * ask(prompt, onText) -> full reply text, and release() to free resources.
 */
export class Player {
  constructor(model, effort) {
    this.model = model;
    this.effort = effort;
    this.queue = Promise.resolve();
    this.closed = false;
    this.failure = null;
    this.rejectPending = null;
  }

  fail(message) {
    this.closed = true;
    this.failure ??= message;
    this.rejectPending?.(new Error(this.failure));
  }

  close() {
    this.fail('Cancelled');
    this.release();
  }

  release() {}

  /** Plays one turn, calling emit() with move / illegal / say events as they stream in. */
  play(position, emit) {
    const turn = this.queue.then(() => this.runTurn(position, emit));
    this.queue = turn.catch(() => {});
    return turn;
  }

  async runTurn(position, emit) {
    let prompt = positionPrompt(position);
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      let sent = null;
      const read = (text, final) => {
        const { uci } = resolveMove(text, position.legal, final);
        if (!sent && uci) {
          sent = uci;
          emit({ type: 'move', uci });
        }
        if (sent) emit({ type: 'say', text: parseReason(text) });
      };
      const text = await this.guard(this.ask(prompt, (partial) => read(partial, false)));
      read(text, true);
      if (sent) return;
      const { tried } = resolveMove(text, position.legal, true);
      emit({ type: 'illegal', uci: tried });
      prompt = `${positionPrompt(position)}\n\nYour last answer, ${tried ?? 'which had no move in it'}, is not legal here. Copy one move from the legal list and use the exact reply format.`;
    }
    throw new Error(`The model gave ${MAX_ATTEMPTS} illegal moves in a row.`);
  }

  /** Rejects as soon as the player is closed, whatever the provider is doing. */
  guard(reply) {
    reply.catch(() => {}); // it may settle after the player is closed
    if (this.closed) return Promise.reject(new Error(this.failure));
    return new Promise((resolve, reject) => {
      this.rejectPending = reject;
      reply.then(resolve, reject);
    }).finally(() => { this.rejectPending = null; });
  }
}

export function missing(command, name) {
  return `The "${command}" command was not found. Install ${name} and sign in.`;
}
