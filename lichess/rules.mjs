import { Chess } from 'chess.js';

const MIN_SECONDS = 180;
const MAX_SECONDS = 1800;

/** Replays a Lichess move list into what a model needs to see. */
export function readPosition(initialFen, moves) {
  const chess = initialFen && initialFen !== 'startpos' ? new Chess(initialFen) : new Chess();
  const list = moves ? moves.split(' ') : [];
  for (const uci of list) {
    const from = uci.slice(0, 2);
    let to = uci.slice(2, 4);
    const piece = chess.get(from);
    const target = chess.get(to);
    // Lichess may write castling as "king takes own rook".
    if (piece?.type === 'k' && target?.type === 'r' && target.color === piece.color) {
      to = (to[0] > from[0] ? 'g' : 'c') + to[1];
    }
    chess.move({ from, to, promotion: uci[4] });
  }
  return {
    fen: chess.fen(),
    turn: chess.turn() === 'w' ? 'white' : 'black',
    sans: chess.history(),
    legal: chess.moves({ verbose: true }).map((m) => ({ uci: m.lan, san: m.san })),
    ply: list.length,
    lastMove: list.at(-1) ?? null,
  };
}

/** Returns null to accept, or the reason Lichess should show for declining. */
export function declineReason(challenge, { accepting, allowRated, busy }) {
  if (!accepting || busy) return 'later';
  if (challenge.variant?.key !== 'standard') return 'standard';
  if (challenge.timeControl?.type !== 'clock') return 'timeControl';
  const { limit, increment } = challenge.timeControl;
  const total = limit + 40 * increment;
  if (total < MIN_SECONDS) return 'tooFast';
  if (total > MAX_SECONDS) return 'tooSlow';
  if (challenge.rated && !allowRated) return 'casual';
  return null;
}

/** How long to think, and how hard, with this much time on the clock. */
export function thinkingPlan(effort, remainingMs) {
  return {
    effort: remainingMs < 60_000 ? 'low' : effort,
    limitMs: Math.max(8_000, remainingMs / 8),
  };
}
