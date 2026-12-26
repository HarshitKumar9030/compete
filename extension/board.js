// Runs in the page so it can use chess.com's own board object.
// Supports bot games and the analysis board only, never games against people.
(() => {
  const BOARDS = [
    { kind: 'bot', path: /^\/play\/computer/, id: 'board-play-computer' },
    { kind: 'analysis', path: /^\/analysis/, id: 'board-analysis-board' },
  ];
  const uciOf = (m) => m.from + m.to + (m.promotion ?? '');
  const emit = (name, detail) => document.dispatchEvent(new CustomEvent(name, { detail: JSON.stringify(detail) }));

  function find() {
    const board = document.querySelector('wc-chess-board');
    const match = BOARDS.find((b) => b.path.test(location.pathname) && b.id === board?.id);
    return match && board.game ? { kind: match.kind, game: board.game } : null;
  }

  function read() {
    const found = find();
    if (!found) return { kind: null };
    const { kind, game } = found;
    const over = game.isGameOver();
    return {
      kind,
      started: kind === 'analysis' || game.getMode()?.name === 'playing',
      fen: game.getFEN(),
      turn: game.getTurn() === 1 ? 'white' : 'black',
      playingAs: kind === 'bot' ? (game.getPlayingAs() === 2 ? 'black' : 'white') : null,
      over,
      result: over ? game.getResult() : null,
      atEnd: game.isAtEndOfLine(),
      names: game.getHeaders(),
      sans: game.getHistorySANs(),
      legal: over ? [] : game.getLegalMoves().map((m) => ({ uci: uciOf(m), san: m.san })),
    };
  }

  let last = '';
  function publish(force) {
    let state;
    try { state = read(); } catch { return; } // the board is being rebuilt; try again next tick
    const json = JSON.stringify(state);
    if (force || json !== last) {
      last = json;
      emit('compete:state', state);
    }
  }

  // Leave the page alone until the panel is up and says hello.
  let timer = null;
  document.addEventListener('compete:hello', () => {
    publish(true);
    timer ??= setInterval(() => publish(false), 60);
  });
  document.addEventListener('compete:names', (e) => {
    const found = find();
    if (found?.kind === 'analysis') found.game.setGameDetails(JSON.parse(e.detail));
  });
  document.addEventListener('compete:flip', (e) => {
    find()?.game.setOptions({ flipped: JSON.parse(e.detail).flipped });
    publish(false);
  });
  document.addEventListener('compete:play', (e) => {
    const { id, uci, fen } = JSON.parse(e.detail);
    let error = null;
    try {
      const found = find();
      if (!found) error = 'No supported board on this page.';
      else if (found.game.getFEN() !== fen) error = 'The position changed.';
      else {
        const move = found.game.getLegalMoves().find((m) => uciOf(m) === uci);
        if (!move) error = `${uci} is not legal here.`;
        else {
          found.game.move({ ...move, animate: true, userGenerated: true });
          if (found.game.getFEN() === fen) error = 'chess.com did not accept the move.';
        }
      }
    } catch (err) { error = err.message; }
    emit('compete:played', { id, error });
    publish(false);
  });
})();
