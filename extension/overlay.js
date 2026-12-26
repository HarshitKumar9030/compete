// The panel and the game loop. board.js touches the board; background.js talks to the server.
(() => {
  const MOUNT_DELAY = 10_000; // gives chess.com time to finish setting up
  const EFFORTS = [['low', 'Fast'], ['medium', 'Balanced'], ['high', 'Deep'], ['xhigh', 'Deeper']];
  const SIDES = ['white', 'black'];
  const freshStats = () => ({ moves: 0, totalMs: 0, lastMs: null, illegal: 0, san: '', say: '', notes: [] });

  const settings = {
    white: { model: 'claude:claude-opus-5-6', effort: 'low' },
    black: { model: 'claude:claude-sonnet-5-6', effort: 'low' },
    human: null, // the side you play on the analysis board, if any
    name: 'Skydive', // what to call you on the board
    pos: null,
    collapsed: false,
  };
  let stats = { white: freshStats(), black: freshStats() };
  let board = { kind: null };
  let gameId = crypto.randomUUID();
  let running = false;
  let began = false; // someone pressed Start in this game, so the players have names
  let revealed = false; // the game against you ended or was stopped on purpose, so hints may show again
  let named = ''; // the last names sent to chess.com
  let undocked = false; // you dragged the panel out of the sidebar during this game
  let serverUp = null;
  let outdated = false; // the server was started before the extension was updated
  let error = '';
  let turn = null; // the move being worked on: { id, side, fen, started, san }
  const speaking = { white: null, black: null }; // latest turn id per side; comments outlive the turn
  let port = null;
  let groups = []; // what the server can play with: [{ name, effort, models: [{ id, label }] }]
  let shownGroups = null;

  // ---------- panel ----------
  const host = document.createElement('div');
  host.id = 'compete-overlay';
  const root = host.attachShadow({ mode: 'open' });
  const options = (list) => list.map(([v, l]) => `<option value="${v}">${l}</option>`).join('');
  const card = (side) => `
    <section class="card" data-side="${side}">
      <div class="who">
        <i class="piece"></i>
        <select class="model" aria-label="Model playing ${side}"></select>
        <select class="effort" aria-label="Thinking for ${side}">${options(EFFORTS)}</select>
      </div>
      <input class="name" maxlength="24" placeholder="Name on the board" aria-label="Name on the board" autocomplete="off" spellcheck="false">
      <div class="play"><b class="san"></b><span class="clock"></span></div>
      <p class="say"></p>
      <div class="stats"></div>
    </section>`;

  root.innerHTML = `
    <style>
      :host { all: initial; }
      * { box-sizing: border-box; margin: 0; }
      .panel { position: fixed; z-index: 2147483000; width: 336px; color: #ebebeb; background: #121212;
        border: 1px solid #303030; border-radius: 12px; box-shadow: 0 12px 32px rgb(0 0 0 / .45);
        font: 14px/1.4 system-ui, -apple-system, sans-serif; overflow: hidden; }
      header { display: flex; align-items: center; gap: 8px; padding: 10px 8px 10px 14px; cursor: grab;
        touch-action: none; user-select: none; }
      header:active { cursor: grabbing; }
      h2 { font-size: 15px; font-weight: 650; flex: 1; }
      button { font: inherit; color: inherit; border: 0; cursor: pointer; }
      .fold { width: 32px; height: 32px; border-radius: 8px; background: none; font-size: 18px; line-height: 1; }
      .fold:hover { background: #2a2a2a; }
      .body { padding: 0 12px 12px; display: grid; gap: 8px; }
      .collapsed .body { display: none; }
      .card { padding: 10px 12px 12px; border-radius: 9px; background: #1d1d1d; border: 1px solid transparent; }
      .card.active { border-color: #b9cafa; }
      .card[hidden] { display: none; }
      .who { display: flex; align-items: center; gap: 8px; }
      .piece { width: 14px; height: 14px; border-radius: 50%; border: 2px solid #8a8a8a; flex: none; }
      [data-side=white] .piece { background: #fff; }
      [data-side=black] .piece { background: #000; }
      select { font: inherit; color: inherit; background: transparent; border: 0; border-radius: 6px;
        padding: 4px 2px; cursor: pointer; }
      select[hidden] { display: none; }
      select:hover { background: #303030; }
      select option { color: #ebebeb; background: #1d1d1d; }
      .model { flex: 1; min-width: 0; font-weight: 650; font-size: 16px; }
      .effort { color: #b3b3b3; }
      .play { display: flex; align-items: baseline; justify-content: space-between; min-height: 42px; margin-top: 4px; }
      .san { font-size: 30px; line-height: 42px; font-weight: 700; }
      .clock { font-size: 18px; color: #b9cafa; font-variant-numeric: tabular-nums; }
      .say { min-height: 40px; color: #d6d6d6; overflow-wrap: anywhere; }
      .stats { margin-top: 6px; font-size: 13px; color: #a3a3a3; font-variant-numeric: tabular-nums; }
      .go { width: 100%; min-height: 44px; border-radius: 9px; background: #b9cafa; color: #101625; font-weight: 700; font-size: 16px; }
      .go:hover { background: #ccd8fb; }
      .go.stop { background: #303030; color: #ebebeb; }
      .go:disabled { background: #2a2a2a; color: #8a8a8a; cursor: default; }
      .note { font-size: 13px; color: #b3b3b3; }
      .note.bad { color: #ff9d85; }
      .note:empty { display: none; }
      :focus-visible { outline: 2px solid #b9cafa; outline-offset: 2px; }
      .you .play, .you .say, .you .stats { display: none; }
      .you { order: 1; padding-block: 8px; } /* you sit below the model, as on the board */
      .go, .note { order: 2; }
      .name { display: none; width: 100%; margin-top: 6px; padding: 8px 10px; font: inherit; color: inherit;
        background: #121212; border: 1px solid #303030; border-radius: 7px; }
      .name::placeholder { color: #8a8a8a; }
      .you .name { display: block; }
      .playing .you { display: none; }
      .history .say { max-height: 168px; overflow-y: auto; white-space: pre-line; }
      /* In a game against you, the panel becomes the top of chess.com's own sidebar. */
      .docked { background: #262522; border: 0; border-radius: 5px 5px 0 0; box-shadow: none; }
      .docked header { background: #21201d; cursor: grab; }
      .docked h2 { text-align: center; padding-left: 32px; font-size: 16px; }
      .docked .body { padding-top: 12px; }
      .docked .card { background: #302e2b; }
      .docked .card.active { border-color: #81b64c; }
      .docked .clock { color: #a3d160; }
    </style>
    <div class="panel" role="region" aria-label="Compete">
      <header><h2>Compete</h2><button class="fold"></button></header>
      <div class="body">
        ${card('black')}${card('white')}
        <button class="go"></button>
        <p class="note" role="status"></p>
      </div>
    </div>`;
  const $ = (sel, from = root) => from.querySelector(sel);
  const panel = $('.panel');
  const cards = Object.fromEntries(SIDES.map((s) => [s, $(`[data-side=${s}]`)]));
  const save = () => chrome.storage.local.set({ settings });
  const secs = (ms) => `${(ms / 1000).toFixed(1)}s`;
  const setText = (el, text) => { if (el.textContent !== text) el.textContent = text; };

  // ---------- chess.com's page ----------
  // While you play, hide the engine's hints and make the page look like a normal game.
  // Everything here is switched by attributes, so stopping the game brings chess.com's analysis straight back.
  const pageStyle = document.createElement('style');
  pageStyle.textContent = `
    [data-compete-game] #board-layout-evaluation,
    [data-compete-game] .game-controls-secondary-component { visibility: hidden !important; }
    [data-compete-game] #board-layout-sidebar :is(.engine-lines-with-options-component, .sidebar-tabs-container, .sidebar-header-header) { display: none !important; }
    [data-compete-empty] #board-layout-sidebar .sidebar-view-content { visibility: hidden !important; }
    [data-compete-docked] #board-layout-sidebar .sidebar-view-component { box-sizing: border-box !important; padding-top: var(--compete-panel) !important; }
    [data-compete-locked] wc-chess-board { pointer-events: none !important; }`;

  const isYou = (side) => board.kind === 'analysis' && settings.human === side;
  const versusYou = () => board.kind === 'analysis' && settings.human !== null;
  const fairPlay = () => versusYou() && began && !revealed; // stays on through errors, so a failure never leaks hints
  const modelPlays = (side) => (board.kind === 'analysis' && !isYou(side)) || (board.kind === 'bot' && board.playingAs === side);
  const playerName = (side) => (isYou(side) ? settings.name || 'You' : modelLabel(settings[side].model));

  function dressPage() {
    const page = document.documentElement;
    const inGame = fairPlay();
    page.toggleAttribute('data-compete-game', inGame);
    page.toggleAttribute('data-compete-locked', inGame && !(running && board.atEnd && isYou(board.turn)));
    page.toggleAttribute('data-compete-empty', inGame && !board.sans.length); // setup tools show until the first move
    namePlayers();
    dock(inGame && !undocked);
  }

  /** Names the players on the board, in the move list and in the saved game. Tries once per move at most. */
  function namePlayers() {
    if (board.kind !== 'analysis' || !began) return;
    const names = { White: playerName('white'), Black: playerName('black') };
    const attempt = JSON.stringify([names, gameId, board.sans.length]);
    if (attempt === named || (board.names.White === names.White && board.names.Black === names.Black)) return;
    named = attempt;
    emit('compete:names', names);
  }

  /** Puts the panel at the top of chess.com's sidebar, with the move list below it. */
  function dock(wanted) {
    const page = document.documentElement;
    const bar = wanted && document.querySelector('#board-layout-sidebar')?.getBoundingClientRect();
    const docked = Boolean(bar) && bar.width >= 280 && bar.left > innerWidth / 3 && bar.top < innerHeight / 3;
    const was = panel.classList.contains('docked');
    panel.classList.toggle('docked', docked);
    page.toggleAttribute('data-compete-docked', docked);
    if (docked) {
      panel.style.width = `${bar.width}px`;
      panel.style.left = `${bar.left}px`;
      panel.style.top = `${bar.top}px`;
      page.style.setProperty('--compete-panel', `${panel.offsetHeight}px`);
    } else if (was) {
      panel.style.width = '';
      if (!undocked) place(settings.pos ?? { x: innerWidth, y: 8 });
    }
  }

  /** Turns the board so that your pieces are at the bottom. */
  const faceYou = () => { if (versusYou()) emit('compete:flip', { flipped: settings.human === 'black' }); };

  function noteText() {
    if (error) return error;
    if (serverUp === false) return 'The local server is not running. Run "npm start" in the project folder.';
    if (outdated) return 'An older server is still running. Press Control+C in its terminal, then run "npm start" again.';
    if (!board.kind) return 'Waiting for the board.';
    if (board.over) return `Game over: ${board.result}.${versusYou() ? ' Analyze it here with chess.com, or press its New button to play again.' : ''}`;
    if (!board.started) return running ? 'Ready. Pick a bot and press Play.' : 'Pick a bot, then press Play.';
    if (!board.atEnd) return 'Go to the latest move to continue.';
    if (running && versusYou() && isYou(board.turn) && settings.name) return `${settings.name} to move.`;
    if (running && !modelPlays(board.turn)) return isYou(board.turn) ? 'Your move.' : 'Waiting for the bot.';
    return '';
  }

  const nameOf = (id) => id.slice(id.indexOf(':') + 1);
  const groupOf = (id) => groups.find((g) => g.models.some((m) => m.id === id));
  const modelLabel = (id) => groupOf(id)?.models.find((m) => m.id === id).label ?? nameOf(id);

  /** Rebuilds the model menus, but never while one is open. */
  function fillModels() {
    const wanted = JSON.stringify([groups, SIDES.map((s) => settings[s].model), board.kind, settings.human, settings.name]);
    if (wanted === shownGroups || root.activeElement?.matches('.model')) return;
    shownGroups = wanted;
    for (const side of SIDES) {
      const { model } = settings[side];
      const menu = $('.model', cards[side]);
      menu.replaceChildren(...groups.map((g) => {
        const el = document.createElement('optgroup');
        el.label = g.name;
        el.append(...g.models.map((m) => new Option(m.label, m.id)));
        return el;
      }));
      // Keep a saved local model selected even while its app is closed.
      if (!groupOf(model)) menu.prepend(new Option(groups.length ? `${nameOf(model)} (not found)` : nameOf(model), model));
      if (board.kind === 'analysis') menu.prepend(new Option(settings.name || 'You', 'you'));
      menu.value = isYou(side) ? 'you' : model;
    }
  }

  function render() {
    fillModels();
    for (const side of SIDES) {
      const el = cards[side];
      const st = stats[side];
      const thinking = turn?.side === side && !turn.san;
      el.hidden = board.kind === 'bot' && !modelPlays(side);
      el.classList.toggle('active', turn?.side === side);
      el.classList.toggle('you', isYou(side));
      $('.effort', el).hidden = isYou(side) || groupOf(settings[side].model)?.effort === false;
      $('.effort', el).value = settings[side].effort;
      setText($('.san', el), st.san);
      setText($('.clock', el), thinking ? secs(performance.now() - turn.started) : st.lastMs === null ? '' : secs(st.lastMs));
      // A model's comments give its plans away, so they wait until the game against you stops.
      el.classList.toggle('history', versusYou() && !fairPlay());
      setText($('.say', el), !versusYou() ? st.say : fairPlay() ? '' : st.notes.map((n) => `${n.san}: ${n.text}`).join('\n'));
      setText($('.stats', el), [
        `${st.moves} ${st.moves === 1 ? 'move' : 'moves'}`,
        st.moves ? `${secs(st.totalMs / st.moves)} average` : '',
        `${st.illegal} illegal`,
      ].filter(Boolean).join(', '));
    }
    const go = $('.go');
    const midGame = began && versusYou() && board.sans?.length > 0 && !board.over;
    panel.classList.toggle('playing', fairPlay());
    setText(go, running ? (versusYou() ? 'Stop and analyze' : 'Pause') : midGame ? 'Keep playing' : 'Start playing');
    go.classList.toggle('stop', running);
    go.disabled = !running && (!board.kind || board.over || outdated);
    const note = $('.note');
    setText(note, noteText());
    note.classList.toggle('bad', Boolean(error) || serverUp === false || outdated);
    const title = fairPlay() ? `${playerName(settings.human)} vs ${playerName(settings.human === 'white' ? 'black' : 'white')}` : 'Compete';
    setText($('h2'), settings.collapsed ? `${title}, ${running ? 'playing' : board.over ? 'game over' : 'paused'}` : title);
    panel.classList.toggle('collapsed', settings.collapsed);
    const fold = $('.fold');
    setText(fold, settings.collapsed ? '+' : '\u2212');
    fold.setAttribute('aria-label', settings.collapsed ? 'Expand panel' : 'Collapse panel');
    dressPage();
  }

  function toggleFold() {
    settings.collapsed = !settings.collapsed;
    render();
    settle();
    save();
  }

  function place(pos) {
    const r = panel.getBoundingClientRect();
    const x = Math.max(8, Math.min(pos.x, innerWidth - r.width - 8));
    const y = Math.max(8, Math.min(pos.y, innerHeight - r.height - 8));
    panel.style.left = `${x}px`;
    panel.style.top = `${y}px`;
    return { x, y };
  }

  /** Keeps the panel on screen, unless it is part of the sidebar. */
  const settle = () => { if (panel.classList.contains('docked')) dressPage(); else place(settings.pos ?? { x: innerWidth, y: 8 }); };

  function enableDragging() {
    const header = $('header');
    let grab = null;
    header.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button')) return;
      const r = panel.getBoundingClientRect();
      grab = { x: e.clientX - r.left, y: e.clientY - r.top };
      header.setPointerCapture(e.pointerId);
    });
    header.addEventListener('pointermove', (e) => {
      if (!grab) return;
      if (panel.classList.contains('docked')) { undocked = true; dressPage(); }
      settings.pos = place({ x: e.clientX - grab.x, y: e.clientY - grab.y });
    });
    for (const type of ['pointerup', 'pointercancel']) {
      header.addEventListener(type, () => { if (grab) { grab = null; save(); } });
    }
    addEventListener('resize', settle);
  }

  // ---------- server ----------
  function connect() {
    if (port) return port;
    port = chrome.runtime.connect();
    port.onMessage.addListener(onServer);
    port.onDisconnect.addListener(() => {
      void chrome.runtime.lastError; // expected when Chrome freezes the page for the Back button; reading it stops the error report
      port = null;
      if (turn && !turn.san) stop('The connection to the extension dropped. Press the button to continue.');
    });
    return port;
  }
  const send = (msg) => {
    try { connect().postMessage(msg); } catch { stop('The extension was updated. Reload this page.'); }
  };
  const seat = (side) => ({ side, gameId, ...settings[side] });

  function onServer(msg) {
    if (msg.type === 'server') {
      if (msg.outdated && !outdated && settings.collapsed) toggleFold();
      outdated = Boolean(msg.outdated);
      if (msg.up && !serverUp) send({ type: 'models' });
      serverUp = msg.up;
      return render();
    }
    if (msg.type === 'models') { outdated = false; groups = msg.groups; return render(); }
    const speaker = msg.type === 'say' && SIDES.find((s) => speaking[s] === msg.id);
    if (speaker) {
      const st = stats[speaker];
      st.say = msg.text;
      const note = st.notes.find((n) => n.id === msg.id);
      if (note) note.text = msg.text;
      else if (turn?.id === msg.id && turn.san) st.notes.push({ id: msg.id, san: turn.san, text: msg.text });
      return render();
    }
    if (msg.id !== turn?.id) return;
    const st = stats[turn.side];
    if (msg.type === 'illegal') st.illegal += 1;
    if (msg.type === 'move') {
      serverUp = true;
      turn.san = board.legal.find((m) => m.uci === msg.uci)?.san ?? msg.uci;
      turn.ms = msg.ms;
      emit('compete:play', { id: turn.id, uci: msg.uci, fen: turn.fen });
    }
    if (msg.type === 'error') stop(msg.message);
    render();
  }

  // ---------- game loop ----------
  const emit = (name, detail) => document.dispatchEvent(new CustomEvent(name, { detail: JSON.stringify(detail) }));

  function abandonTurn() {
    if (turn) send({ type: 'cancel', id: turn.id });
    turn = null;
  }

  function stop(message = '') {
    running = false;
    error = message;
    abandonTurn();
    if (message && settings.collapsed) toggleFold(); // never hide why it stopped
    render();
  }

  /** Folds the panel after a game against you, so it doesn't cover chess.com's analysis. */
  function showAnalysis() {
    if (!versusYou()) return;
    revealed = true;
    settings.collapsed = true;
  }

  function step() {
    if (!running || !board.kind || !board.started || board.over || !board.atEnd) return;
    if (turn && !turn.played) return;
    if (!modelPlays(board.turn)) return;
    const side = board.turn;
    turn = { id: crypto.randomUUID(), side, fen: board.fen, started: performance.now(), san: '' };
    speaking[side] = turn.id;
    send({ type: 'move', id: turn.id, body: { ...seat(side), fen: board.fen, sans: board.sans, legal: board.legal } });
  }

  document.addEventListener('compete:played', (e) => {
    const { id, error: problem } = JSON.parse(e.detail);
    if (id !== turn?.id) return;
    if (problem) return stop(problem);
    const st = stats[turn.side];
    st.san = turn.san;
    st.lastMs = turn.ms;
    st.totalMs += turn.ms;
    st.moves += 1;
    turn.played = true; // stay on this turn so the rest of the comment still arrives
    render();
  });

  document.addEventListener('compete:state', (e) => {
    const next = JSON.parse(e.detail);
    const before = board;
    board = next;
    const sameLine = before.sans && next.sans
      && next.sans.slice(0, before.sans.length).every((san, i) => san === before.sans[i]);
    if (next.kind !== before.kind || !sameLine || (before.sans.length && !next.sans.length)) {
      abandonTurn();
      gameId = crypto.randomUUID();
      stats = { white: freshStats(), black: freshStats() };
      speaking.white = speaking.black = null;
      error = '';
      began = running;
      if (revealed) settings.collapsed = false; // a new game: bring Start back into view
      revealed = false;
    } else if (turn && !turn.san && next.fen !== turn.fen) {
      abandonTurn(); // the position changed under the model, such as an undo
    }
    const ended = next.over && running;
    if (next.over) running = false;
    if (ended) showAnalysis();
    step();
    render();
  });

  // ---------- start ----------
  $('.go').addEventListener('click', () => {
    if (running) { showAnalysis(); return stop(); }
    running = began = true;
    undocked = revealed = false;
    error = '';
    faceYou();
    for (const side of SIDES) if (modelPlays(side)) send({ type: 'warm', body: seat(side) });
    step();
    render();
  });
  $('.fold').addEventListener('click', toggleFold);
  for (const side of SIDES) {
    for (const key of ['model', 'effort']) {
      $(`.${key}`, cards[side]).addEventListener('change', (e) => {
        const { value } = e.target;
        const you = settings.human;
        if (key === 'model' && value === 'you') settings.human = side;
        else {
          if (key === 'model' && isYou(side)) settings.human = null;
          settings[side][key] = value;
        }
        e.target.blur();
        save();
        if (running && settings.human !== you) faceYou();
        if (turn?.side === side && !turn.san) abandonTurn();
        step();
        render();
      });
    }
  }
  for (const side of SIDES) {
    $('.name', cards[side]).addEventListener('input', (e) => {
      settings.name = e.target.value.trim();
      for (const s of SIDES) if (s !== side) $('.name', cards[s]).value = settings.name;
      save();
      render();
    });
  }
  // Keep chess.com's keyboard shortcuts from firing while the panel is in use.
  for (const type of ['keydown', 'keyup', 'keypress']) host.addEventListener(type, (e) => e.stopPropagation());

  async function mount() {
    const { settings: saved } = await chrome.storage.local.get('settings');
    for (const side of SIDES) {
      const s = saved?.[side];
      if (s?.model) settings[side].model = s.model.includes(':') ? s.model : `claude:${s.model}`;
      if (EFFORTS.some(([id]) => id === s?.effort)) settings[side].effort = s.effort;
    }
    settings.human = SIDES.includes(saved?.human) ? saved.human : null;
    settings.name = saved?.name ?? settings.name;
    for (const side of SIDES) $('.name', cards[side]).value = settings.name;
    settings.pos = saved?.pos ?? null;
    settings.collapsed = saved?.collapsed ?? false;
    document.head.append(pageStyle);
    document.documentElement.append(host);
    render();
    place(settings.pos ?? { x: innerWidth, y: 8 });
    enableDragging();
    emit('compete:hello', {});
    send({ type: 'health' });
    setInterval(() => { if (turn && !turn.san) render(); }, 100);
    setInterval(() => { if (serverUp === false) send({ type: 'health' }); else if (outdated) send({ type: 'models' }); }, 3000);
    setInterval(() => { if (serverUp && !running && !document.hidden) send({ type: 'models' }); }, 10_000); // local apps come and go
  }

  // Chrome runs this file once the page's content is ready. Don't wait for the load event:
  // chess.com's ads can hold it back for over a minute.
  setTimeout(mount, MOUNT_DELAY);
})();
