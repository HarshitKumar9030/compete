export const SYSTEM_PROMPT = `You are playing a game of chess and you want to win. Each message gives you the current position and every legal move.

Before you choose, check what the opponent's last move threatens, look at your own checks, captures and threats, and make sure your move does not leave a piece hanging or allow a tactic or mate. Prefer a forced mate, then winning material safely, then improving your position. When you are ahead, trade down and avoid stalemate and repetition.

Reply with exactly one line and nothing else:
MOVE <uci> | <reason>

<uci> is copied from the legal move list, for example e2e4 or a7a8q. <reason> is one short, plain sentence (at most 18 words) that a YouTube viewer who knows basic chess would enjoy.`;

// The trailing character proves the move is complete while text is still streaming.
const MOVE_LINE = /MOVE\W+([a-hKQRBNO][\w+#=-]*)(?=[^\w+#=-])/i;
const UCI = /\b[a-h][1-8][a-h][1-8][qrbn]?\b/gi;
const REASON = /MOVE\W+\S+\s*\|\s*([^\n]*)/i;

const bare = (san) => san.replace(/[+#]/g, '');

/**
 * Finds the chosen move. Small local models often write "MOVE Nf3" or forget the format,
 * so SAN is accepted too and, once the reply is final, so is a single legal move named anywhere.
 */
export function resolveMove(text, legal, final) {
  const tried = `${text}${final ? '\n' : ''}`.match(MOVE_LINE)?.[1] ?? null;
  if (tried) {
    const hit = legal.find((m) => m.uci === tried.toLowerCase().replace(/[-=]/g, '')) ?? legal.find((m) => bare(m.san) === bare(tried));
    return { uci: hit?.uci ?? null, tried };
  }
  if (!final) return { uci: null, tried: null };
  const named = new Set((text.match(UCI) ?? []).map((m) => m.toLowerCase()).filter((u) => legal.some((m) => m.uci === u)));
  return { uci: named.size === 1 ? [...named][0] : null, tried: null };
}

export const parseReason = (text) => text.match(REASON)?.[1].trim() ?? '';

export function drawBoard(fen) {
  const rows = fen.split(' ')[0].split('/').map((row, i) => {
    const squares = row.replace(/\d/g, (n) => '.'.repeat(Number(n)));
    return `${8 - i} ${[...squares].join(' ')}`;
  });
  return [...rows, '  a b c d e f g h'].join('\n');
}

export function numberMoves(sans) {
  let out = '';
  sans.forEach((san, i) => {
    out += i % 2 === 0 ? `${i / 2 + 1}. ${san} ` : `${san} `;
  });
  return out.trim() || '(none yet)';
}

export function positionPrompt({ fen, sans, legal }) {
  const side = fen.split(' ')[1] === 'w' ? 'White (uppercase pieces)' : 'Black (lowercase pieces)';
  return [
    `You are ${side}. It is your move.`,
    `FEN: ${fen}`,
    drawBoard(fen),
    `Moves so far: ${numberMoves(sans)}`,
    `Legal moves (SAN = UCI): ${legal.map((m) => `${m.san} = ${m.uci}`).join(', ')}`,
  ].join('\n\n');
}
