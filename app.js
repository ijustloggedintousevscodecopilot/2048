(() => {
  // Timings
  const MOVE_MS = 140;
  const AFTER_MOVE_DELAY = 10;

  // State
  let size = 4;
  let grid = [];
  let tiles = [];
  let nextId = 1;

  let score = 0;
  let hasWon = false;
  let keepPlaying = false;
  let isOver = false;
  let animating = false;
  let paused = false;

  // Race state
  const race = {
    active: false, started: false, finished: false,
    startAt: 0, raf: 0,
    pauseAt: null,           // when player paused
    playerFinishMs: null, aiFinishMs: null
  };

  // Nudge
  let nudgeShownThisGame = false;
  let toastTimer = null;

  // DOM
  const tilesEl = document.getElementById('tiles');
  const gridEl = document.getElementById('grid');
  const boardEl = document.getElementById('board');
  const scoreEl = document.getElementById('score');
  const bestEl = document.getElementById('best-score');
  const newGameBtn = document.getElementById('new-game');
  const restartBtn = document.getElementById('restart');
  const keepBtn = document.getElementById('keep-playing');
  const resumeBtn = document.getElementById('resume');
  const pauseBtn = document.getElementById('pause-btn');
  const hintBtn = document.getElementById('hint-btn');
  const messageEl = document.getElementById('message');
  const messageTextEl = document.getElementById('message-text');

  const signInBtn = document.getElementById('sign-in');
  const signOutBtn = document.getElementById('sign-out');
  const userLabel = document.getElementById('user-label');

  const toastEl = document.getElementById('toast');
  const toastTextEl = document.getElementById('toast-text');
  const toastCloseBtn = document.getElementById('toast-close');

  // Selects
  const modeSelectEl = document.getElementById('mode-select');
  const customFieldEl = document.getElementById('custom-field');
  const sizeSelectEl = document.getElementById('size-select');

  const opponentSelectEl = document.getElementById('opponent-select');
  const aiSpeedFieldEl = document.getElementById('ai-speed-field');
  const aiSpeedSelectEl = document.getElementById('ai-speed-select');

  const themeSelectEl = document.getElementById('theme-select');

  // Timer
  const raceTimerEl = document.getElementById('race-timer');

  // Layout cache
  let cellRects = null;
  let measuring = false;

  // Secure RNG helpers
  function srnd() {
    const c = globalThis.crypto || globalThis.msCrypto;
    if (c?.getRandomValues) {
      const u = new Uint32Array(1);
      c.getRandomValues(u);
      return u[0] / 2**32; // [0,1)
    }
    return Math.random();
  }
  function randInt(max) { return Math.floor(srnd() * max); }

  // Utilities
  function emptyGrid() { return Array.from({ length: size }, () => Array(size).fill(null)); }
  function getEmptyCells() {
    const out = [];
    for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) if (!grid[r][c]) out.push({ r, c });
    return out;
  }

  // Build background
  function applyGridTemplate() {
    const t = `repeat(${size}, 1fr)`;
    gridEl.style.gridTemplateColumns = t;
    gridEl.style.gridTemplateRows = t;
  }
  function buildBackground() {
    applyGridTemplate();
    gridEl.innerHTML = '';
    for (let i = 0; i < size * size; i++) {
      const cell = document.createElement('div');
      cell.className = 'cell';
      gridEl.appendChild(cell);
    }
    measureLayoutTwoPass();
  }

  // CSS vars scaling
  function setBoardVars(cellSide) {
    if (!cellSide || !isFinite(cellSide)) return;
    boardEl.style.setProperty('--cell', `${cellSide}px`);
    const dynRadius = Math.min(10, Math.max(2, Math.round(cellSide * 0.25)));
    boardEl.style.setProperty('--radius', `${dynRadius}px`);
    const dynGap = size > 10 ? Math.max(2, Math.min(10, Math.round(cellSide * 0.2))) : '';
    if (dynGap) boardEl.style.setProperty('--gap', `${dynGap}px`); else boardEl.style.removeProperty('--gap');
  }

  // Two-pass measurement to avoid race with CSS variable updates
  function computeRects() {
    const base = tilesEl.getBoundingClientRect();
    const rects = Array.from({ length: size }, () => Array(size).fill(null));
    const cells = gridEl.children;
    for (let i = 0; i < size * size; i++) {
      const r = Math.floor(i / size), c = i % size;
      const rect = cells[i].getBoundingClientRect();
      rects[r][c] = { left: rect.left - base.left, top: rect.top - base.top, w: rect.width, h: rect.height };
    }
    return rects;
  }
  function measureLayoutTwoPass() {
    if (measuring) return;
    measuring = true;
    requestAnimationFrame(() => {
      const firstPass = computeRects();
      const firstCell = firstPass?.[0]?.[0];
      if (firstCell) setBoardVars(firstCell.w);
      requestAnimationFrame(() => {
        cellRects = computeRects();
        measuring = false;
        tilesEl.classList.add('no-animate');
        renderTiles();
        requestAnimationFrame(() => tilesEl.classList.remove('no-animate'));
      });
    });
  }
  window.addEventListener('resize', () => measureLayoutTwoPass());

  // Tiles
  function createTile(r, c, value, opts = {}) {
    const t = { id: ++nextId, value, r, c, previous: null, removed: false, keep: false, hidden: !!opts.hidden, isNew: !!opts.isNew, justMerged: !!opts.justMerged };
    tiles.push(t);
    if (r != null && c != null) grid[r][c] = t;
    return t;
  }
  function addRandomTile() {
    const empties = getEmptyCells();
    if (!empties.length) return false;
    const spot = empties[randInt(empties.length)];
    const value = srnd() < 0.9 ? 2 : 4;
    createTile(spot.r, spot.c, value, { isNew: true });
    return true;
  }

  // Rendering with inner wrapper
  const tileEls = new Map();
  function classForValue(v) { return `tile-${v <= 2048 ? v : 'super'}`; }
  function ensureTileEl(tile) {
    let el = tileEls.get(tile.id);
    if (!el) {
      el = document.createElement('div');
      el.className = 'tile';
      el.dataset.id = tile.id;
      const inner = document.createElement('div');
      inner.className = 'inner';
      el.appendChild(inner);
      tileEls.set(tile.id, el);
      tilesEl.appendChild(el);
    }
    return el;
  }
  function renderTiles() {
    if (!cellRects) { measureLayoutTwoPass(); return; }
    const visible = new Set();
    for (const t of tiles) {
      if ((!t.hidden && !t.removed) || t.keep) {
        visible.add(t.id);
        const el = ensureTileEl(t);
        const inner = el.firstElementChild;
        el.className = `tile ${classForValue(t.value)}${t.isNew ? ' tile-new' : ''}${t.justMerged ? ' tile-merged' : ''}`;
        if (inner) inner.textContent = t.value;
        const cell = cellRects?.[t.r]?.[t.c];
        if (cell) {
          el.style.width = `${cell.w}px`;
          el.style.height = `${cell.h}px`;
          el.style.transform = `translate(${cell.left}px, ${cell.top}px)`;
        }
      }
    }
    for (const [id, el] of [...tileEls.entries()]) if (!visible.has(id)) { el.remove(); tileEls.delete(id); }
    for (const t of tiles) {
      if (t.isNew) t.isNew = false;
      if (t.justMerged) { setTimeout(() => tileEls.get(t.id)?.classList.remove('tile-merged'), 200); t.justMerged = false; }
    }
    scoreEl.textContent = String(score);
    updateBest();
  }

  // Movement
  function slideLine(line) {
    const ops = [], idxs = []; for (let i = 0; i < size; i++) if (line[i]) idxs.push(i);
    let target = 0, i = 0, gained = 0;
    while (i < idxs.length) {
      const a = idxs[i], t1 = line[a], b = idxs[i + 1], t2 = b != null ? line[b] : null;
      if (t2 && t1.value === t2.value) { const v = t1.value * 2; ops.push({ type: 'merge', t1, t2, dest: target, mergedVal: v }); gained += v; i += 2; }
      else { ops.push({ type: 'move', t: t1, dest: target }); i += 1; }
      target++;
    }
    return { ops, gained };
  }
  function moveLeft() {
    let moved = false, gainedTotal = 0;
    for (let r = 0; r < size; r++) {
      const { ops, gained } = slideLine(grid[r]); gainedTotal += gained;
      for (let c = 0; c < size; c++) grid[r][c] = null;
      for (const op of ops) {
        if (op.type === 'move') {
          const t = op.t; if (t.c !== op.dest || t.r !== r) moved = true;
          t.previous = { r: t.r, c: t.c }; t.r = r; t.c = op.dest; grid[r][op.dest] = t;
        } else {
          const { t1, t2, dest, mergedVal } = op;
          for (const s of [t1, t2]) { s.previous = { r: s.r, c: s.c }; s.r = r; s.c = dest; s.removed = true; s.keep = true; moved = true; }
          const merged = createTile(r, dest, mergedVal, { hidden: true, justMerged: true }); grid[r][dest] = merged;
        }
      }
    }
    return { moved, gainedTotal };
  }
  function moveRight() {
    let moved = false, gainedTotal = 0;
    for (let r = 0; r < size; r++) {
      const { ops, gained } = slideLine([...grid[r]].reverse()); gainedTotal += gained;
      for (let c = 0; c < size; c++) grid[r][c] = null;
      for (const op of ops) {
        if (op.type === 'move') {
          const t = op.t, dc = size - 1 - op.dest; if (t.c !== dc || t.r !== r) moved = true;
          t.previous = { r: t.r, c: t.c }; t.r = r; t.c = dc; grid[r][dc] = t;
        } else {
          const { t1, t2, dest, mergedVal } = op, dc = size - 1 - dest;
          for (const s of [t1, t2]) { s.previous = { r: s.r, c: s.c }; s.r = r; s.c = dc; s.removed = true; s.keep = true; moved = true; }
          const merged = createTile(r, dc, mergedVal, { hidden: true, justMerged: true }); grid[r][dc] = merged;
        }
      }
    }
    return { moved, gainedTotal };
  }
  function moveUp() {
    let moved = false, gainedTotal = 0;
    for (let c = 0; c < size; c++) {
      const col = []; for (let r = 0; r < size; r++) col.push(grid[r][c]);
      const { ops, gained } = slideLine(col); gainedTotal += gained;
      for (let r = 0; r < size; r++) grid[r][c] = null;
      for (const op of ops) {
        if (op.type === 'move') {
          const t = op.t; if (t.r !== op.dest || t.c !== c) moved = true;
          t.previous = { r: t.r, c: t.c }; t.r = op.dest; t.c = c; grid[op.dest][c] = t;
        } else {
          const { t1, t2, dest, mergedVal } = op;
          for (const s of [t1, t2]) { s.previous = { r: s.r, c: s.c }; s.r = dest; s.c = c; s.removed = true; s.keep = true; moved = true; }
          const merged = createTile(dest, c, mergedVal, { hidden: true, justMerged: true }); grid[dest][c] = merged;
        }
      }
    }
    return { moved, gainedTotal };
  }
  function moveDown() {
    let moved = false, gainedTotal = 0;
    for (let c = 0; c < size; c++) {
      const col = []; for (let r = 0; r < size; r++) col.push(grid[r][c]);
      const { ops, gained } = slideLine(col.reverse()); gainedTotal += gained;
      for (let r = 0; r < size; r++) grid[r][c] = null;
      for (const op of ops) {
        if (op.type === 'move') {
          const t = op.t, dr = size - 1 - op.dest; if (t.r !== dr || t.c !== c) moved = true;
          t.previous = { r: t.r, c: t.c }; t.r = dr; t.c = c; grid[dr][c] = t;
        } else {
          const { t1, t2, dest, mergedVal } = op, dr = size - 1 - dest;
          for (const s of [t1, t2]) { s.previous = { r: s.r, c: s.c }; s.r = dr; s.c = c; s.removed = true; s.keep = true; moved = true; }
          const merged = createTile(dr, c, mergedVal, { hidden: true, justMerged: true }); grid[dr][c] = merged;
        }
      }
    }
    return { moved, gainedTotal };
  }
  function anyMovesAvailable() {
    for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) if (!grid[r][c]) return true;
    for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) {
      const t = grid[r][c]; if (!t) continue;
      if (r + 1 < size && grid[r + 1][c] && grid[r + 1][c].value === t.value) return true;
      if (c + 1 < size && grid[r][c + 1] && grid[r][c + 1].value === t.value) return true;
    }
    return false;
  }
  function reached2048() { return tiles.some(t => !t.removed && t.value >= 2048); }

  // Messages
  function showMessage(text, { pauseUI = false } = {}) {
    messageTextEl.textContent = text;
    messageEl.classList.remove('hidden');
    keepBtn.style.display = text.includes('win') ? 'inline-block' : 'none';
    resumeBtn.hidden = !pauseUI;
  }
  function hideMessage() { messageEl.classList.add('hidden'); }

  // Best score
  function isGuest() { return !window.Auth?.getCurrentUser(); }
  function updateBest() {
    const user = window.Auth?.getCurrentUser();
    if (!user) { bestEl.textContent = '—'; return; }
    const best = window.Auth?.getBestScore(user.username) ?? 0;
    if (score > best) { window.Auth?.setBestScore(user.username, score); bestEl.textContent = String(score); }
    else bestEl.textContent = String(best);
  }

  // Start / finalize
  function startNewGame() {
    grid = emptyGrid(); tiles = []; nextId = 0; score = 0;
    hasWon = false; keepPlaying = false; isOver = false; animating = false; paused = false; nudgeShownThisGame = false;
    addRandomTile(); addRandomTile();
    measureLayoutTwoPass();
    renderTiles();
    hideMessage();
    if (race.active) startRace();
    maybeShowLoginNudge(0.3);
  }
  function finalizeTurn(gain) {
    const toRemove = tiles.filter(t => t.removed);
    for (const t of toRemove) { const el = tileEls.get(t.id); if (el) { el.remove(); tileEls.delete(t.id); } }
    tiles = tiles.filter(t => !t.removed);
    for (const t of tiles) if (t.hidden) { t.hidden = false; t.justMerged = true; }
    if (gain > 0) score += gain;
    addRandomTile();
    renderTiles();

    if (!keepPlaying && !hasWon && reached2048()) {
      hasWon = true;
      if (race.active && race.started && !race.finished) {
        race.finished = true; race.playerFinishMs = performance.now() - race.startAt; stopPlayerTimer(); window.AI?.stop();
        showMessage(`You win the race! 🏁 Your time: ${formatMs(race.playerFinishMs)}`);
      } else { showMessage('You win! 🎉'); maybeShowLoginNudge(0.35); }
    } else if (!anyMovesAvailable()) {
      isOver = true;
      if (race.active && race.started && !race.finished) { race.finished = true; stopPlayerTimer(); window.AI?.stop(); showMessage('Game over 💥  (Race ended)'); }
      else { showMessage('Game over 💥'); maybeShowLoginNudge(0.5); }
    }
    animating = false;
  }

  // Moves
  function handleMove(direction) {
    if (paused || animating || isOver) return;
    if (hasWon && !keepPlaying) return;

    for (const t of tiles) { t.previous = null; t.keep = false; t.justMerged = false; }

    let res;
    if (direction === 'left') res = moveLeft();
    if (direction === 'right') res = moveRight();
    if (direction === 'up') res = moveUp();
    if (direction === 'down') res = moveDown();
    if (!res || !res.moved) return;

    animating = true;
    renderTiles();
    setTimeout(() => finalizeTurn(res.gainedTotal), MOVE_MS + AFTER_MOVE_DELAY);
  }

  // Pause / resume (also pauses/resumes AI)
  function pauseGame() {
    if (paused) return;
    paused = true;
    race.pauseAt = performance.now();
    if (race.active && race.started && !race.finished) {
      stopPlayerTimer();
      window.AI?.pause?.();
    }
    showMessage('Paused ⏸️', { pauseUI: true });
  }
  function resumeGame() {
    if (!paused) return;
    paused = false;
    hideMessage();
    if (race.active && race.started && !race.finished) {
      if (race.pauseAt) {
        const delta = performance.now() - race.pauseAt;
        race.startAt += delta;     // keep elapsed continuous
        race.pauseAt = null;
      }
      window.AI?.resume?.();
      startPlayerTimer();
    }
  }

  // Hint (simple heuristic suggestion like AI)
  function suggestMove() {
    const numbers = Array.from({ length: size }, (_, r) => Array.from({ length: size }, (_, c) => grid[r][c]?.value || 0));
    const dirs = ['left', 'up', 'right', 'down'];
    function slideRowLeft(row) {
      const vals = row.filter(v => v !== 0); let g = 0;
      for (let i = 0; i < vals.length - 1; i++) if (vals[i] === vals[i + 1]) { vals[i] *= 2; g += vals[i]; vals.splice(i + 1, 1); }
      while (vals.length < size) vals.push(0);
      return { row: vals, gain: g };
    }
    function simulate(g, d) {
      g = g.map(r => r.slice()); let moved = false; let gain = 0;
      if (d === 'left') {
        for (let r = 0; r < size; r++) { const { row, gain: g2 } = slideRowLeft(g[r]); if (String(row) !== String(g[r])) moved = true; g[r] = row; gain += g2; }
      } else if (d === 'right') {
        for (let r = 0; r < size; r++) { const { row, gain: g2 } = slideRowLeft([...g[r]].reverse()); const rr = row.reverse(); if (String(rr) !== String(g[r])) moved = true; g[r] = rr; gain += g2; }
      } else if (d === 'up') {
        for (let c = 0; c < size; c++) { const col = g.map(r => r[c]); const { row, gain: g2 } = slideRowLeft(col); for (let r = 0; r < size; r++) if (g[r][c] !== row[r]) moved = true; for (let r = 0; r < size; r++) g[r][c] = row[r]; gain += g2; }
      } else if (d === 'down') {
        for (let c = 0; c < size; c++) { const col = g.map(r => r[c]).reverse(); const { row, gain: g2 } = slideRowLeft(col); const rr = row.reverse(); for (let r = 0; r < size; r++) if (g[r][c] !== rr[r]) moved = true; for (let r = 0; r < size; r++) g[r][c] = rr[r]; gain += g2; }
      }
      let empties = 0; for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) if (!g[r][c]) empties++;
      let smooth = 0; for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) { const v = g[r][c]; if (!v) continue; const lv = Math.log2(v); if (c + 1 < size && g[r][c + 1]) smooth += Math.abs(lv - Math.log2(g[r][c + 1])); if (r + 1 < size && g[r + 1][c]) smooth += Math.abs(lv - Math.log2(g[r + 1][c])); }
      let max = 0, rp = 0, cp = 0; for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) if (g[r][c] > max) { max = g[r][c]; rp = r; cp = c; }
      const corner = (rp === 0 || rp === size - 1) && (cp === 0 || cp === size - 1);
      const score = empties * 50 + gain + (corner ? Math.log2(max) * 40 : 0) - smooth * 4;
      return { moved, score };
    }
    let best = -Infinity, bestDir = null;
    for (const d of dirs) { const sim = simulate(numbers, d); if (sim.moved && sim.score > best) { best = sim.score; bestDir = d; } }
    showToast(bestDir ? `Hint: try ${bestDir.toUpperCase()}` : 'No good moves 😬', 2200);
  }

  // Race timer + AI controls
  function formatMs(ms) { const s = Math.floor(ms / 1000), m = Math.floor(s / 60), sec = s % 60, t = Math.floor((ms % 1000) / 100); return `${String(m).padStart(2,'0')}:${String(sec).padStart(2,'0')}.${t}`; }
  function startPlayerTimer() {
    raceTimerEl.classList.remove('hidden');
    const tick = () => { if (!race.started || race.finished) return; raceTimerEl.textContent = formatMs(performance.now() - race.startAt); race.raf = requestAnimationFrame(tick); };
    cancelAnimationFrame(race.raf); race.raf = requestAnimationFrame(tick);
  }
  function stopPlayerTimer() { cancelAnimationFrame(race.raf); }
  function ensureAIInitialized() {
    if (!window.AI || !document.getElementById('ai-grid')) return;
    if (!ensureAIInitialized._inited) {
      window.AI.init({
        gridId: 'ai-grid', tilesId: 'ai-tiles', boardId: 'ai-board',
        timerId: 'ai-timer', speedLabelId: 'ai-speed-label',
        onFinish: (ms) => {
          if (!race.finished) { race.finished = true; stopPlayerTimer(); showMessage(`AI wins the race in ${formatMs(ms)}. Try again!`); }
        }
      });
      ensureAIInitialized._inited = true;
    }
  }
  function startRace() {
    race.started = true; race.finished = false; race.playerFinishMs = null; race.aiFinishMs = null; race.startAt = performance.now(); race.pauseAt = null;
    raceTimerEl.textContent = '00:00.0'; startPlayerTimer();
    ensureAIInitialized(); window.AI?.setSize(size); window.AI?.setSpeed(Number(aiSpeedSelectEl.dataset.value || '3')); window.AI?.reset(); window.AI?.start();
  }
  function stopRace() { race.active = false; race.started = false; race.finished = false; stopPlayerTimer(); raceTimerEl.classList.add('hidden'); window.AI?.stop(); }

  // Toast
  function showToast(text, duration = 4000) {
    if (!toastEl) return; clearTimeout(toastTimer);
    toastTextEl.textContent = text; toastEl.hidden = false; toastEl.offsetHeight; toastEl.classList.add('show');
    if (duration > 0) toastTimer = setTimeout(hideToast, duration);
  }
  function hideToast() { if (!toastEl) return; clearTimeout(toastTimer); toastEl.classList.remove('show'); setTimeout(() => { toastEl.hidden = true; }, 200); }
  function showLoginNudge() { showToast('Login to save your best score.'); }
  function maybeShowLoginNudge(prob = 0.35) { if (isGuest() && !nudgeShownThisGame && srnd() < prob) { nudgeShownThisGame = true; showLoginNudge(); } }
  toastCloseBtn?.addEventListener('click', hideToast);

  // Inputs
  document.addEventListener('keydown', (e) => {
    const key = e.key.toLowerCase();
    if (['arrowleft','arrowright','arrowup','arrowdown','a','d','w','s','p','h'].includes(key)) e.preventDefault();
    if (key === 'p') { paused ? resumeGame() : pauseGame(); return; }
    if (key === 'h') { suggestMove(); return; }
    if (paused) return;
    if (key === 'arrowleft' || key === 'a') handleMove('left');
    if (key === 'arrowright' || key === 'd') handleMove('right');
    if (key === 'arrowup' || key === 'w') handleMove('up');
    if (key === 'arrowdown' || key === 's') handleMove('down');
  });

  // Touch
  let touchStartX = 0, touchStartY = 0;
  boardEl.addEventListener('touchstart', (e) => { const t = e.touches[0]; touchStartX = t.clientX; touchStartY = t.clientY; }, { passive: true });
  boardEl.addEventListener('touchend', (e) => {
    if (paused) return;
    const t = e.changedTouches[0], dx = t.clientX - touchStartX, dy = t.clientY - touchStartY;
    const ax = Math.abs(dx), ay = Math.abs(dy), th = 24; if (Math.max(ax, ay) < th) return;
    handleMove(ax > ay ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up'));
  }, { passive: true });

  // Buttons
  newGameBtn.addEventListener('click', startNewGame);
  restartBtn?.addEventListener('click', startNewGame);
  keepBtn?.addEventListener('click', () => { keepPlaying = true; hideMessage(); });
  pauseBtn?.addEventListener('click', () => (paused ? resumeGame() : pauseGame()));
  resumeBtn?.addEventListener('click', resumeGame);
  hintBtn?.addEventListener('click', suggestMove);

  // Auth
  function updateAuthUI() {
    const user = window.Auth?.getCurrentUser();
    if (user) { userLabel.textContent = user.username; signInBtn.hidden = true; signOutBtn.hidden = false; }
    else { userLabel.textContent = 'Guest'; signInBtn.hidden = false; signOutBtn.hidden = true; }
    hideToast(); updateBest();
  }
  signInBtn.addEventListener('click', () => { const name = prompt('Enter a username to sign in:')?.trim(); if (!name) return; try { window.Auth?.signIn(name); updateAuthUI(); } catch (e) { alert(e.message || 'Unable to sign in.'); } });
  signOutBtn.addEventListener('click', () => { window.Auth?.signOut(); updateAuthUI(); });

  // Custom selects
  function initCustomSelect(rootEl, onChange) {
    if (!rootEl) return;
    const valueSpan = rootEl.querySelector('.select-value') || document.createElement('span');
    const list = rootEl.querySelector('.select-list');
    const options = () => Array.from(list.querySelectorAll('[role="option"]'));
    const getSelected = () => options().find(o => o.getAttribute('aria-selected') === 'true');
    function setValue(val) {
      const opt = options().find(o => o.dataset.value === String(val)); if (!opt) return;
      options().forEach(o => o.setAttribute('aria-selected', o === opt ? 'true' : 'false'));
      rootEl.dataset.value = String(val); valueSpan.textContent = opt.textContent; onChange?.(String(val));
    }
    function toggle(open) { const show = open ?? !rootEl.classList.contains('open'); rootEl.classList.toggle('open', show); rootEl.setAttribute('aria-expanded', String(show)); }
    rootEl.addEventListener('click', (e) => { const li = e.target.closest('[role="option"]'); if (li) { setValue(li.dataset.value); toggle(false); } else { toggle(); } });
    rootEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); }
      else if (e.key === 'Escape') toggle(false);
      else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault(); const opts = options(); const cur = getSelected(); let i = Math.max(0, opts.indexOf(cur)); i += e.key === 'ArrowDown' ? 1 : -1; i = Math.min(Math.max(i, 0), opts.length - 1); setValue(opts[i].dataset.value);
      }
    });
    document.addEventListener('click', (e) => { if (!rootEl.contains(e.target)) toggle(false); });
    if (!valueSpan.classList.contains('select-value')) { valueSpan.classList.add('select-value'); rootEl.prepend(valueSpan); }
    const initVal = rootEl.dataset.value || options()[0]?.dataset.value; setValue(initVal);
    return { setValue };
  }

  // Mode / Size
  initCustomSelect(modeSelectEl, (val) => {
    if (val === 'custom') { customFieldEl.classList.remove('hidden'); sizeSelectEl.focus(); }
    else { customFieldEl.classList.add('hidden'); setBoardSize(Number(val)); }
  });
  initCustomSelect(sizeSelectEl, (val) => setBoardSize(Number(val)));

  // Opponent + speed
  function toggleAIUI(isAI) {
    document.getElementById('ai-hud').classList.toggle('hidden', !isAI);
    aiSpeedFieldEl.classList.toggle('hidden', !isAI);
    race.active = !!isAI;
  }
  window.addEventListener('ai:ready', () => {
    if (opponentSelectEl.dataset.value === 'ai') { ensureAIInitialized(); window.AI?.setSize(size); window.AI?.setSpeed(Number(aiSpeedSelectEl.dataset.value || '3')); }
  });
  initCustomSelect(opponentSelectEl, (val) => {
    const isAI = val === 'ai';
    toggleAIUI(isAI);
    if (isAI) { ensureAIInitialized(); window.AI?.setSize(size); window.AI?.setSpeed(Number(aiSpeedSelectEl.dataset.value || '3')); startNewGame(); }
    else { stopRace(); }
  });
  initCustomSelect(aiSpeedSelectEl, (val) => window.AI?.setSpeed(Number(val)));

  // Theme
  initCustomSelect(themeSelectEl, (val) => {
    document.body.classList.remove('theme-classic', 'theme-dark', 'theme-disco');
    document.body.classList.add(`theme-${val}`);
  });

  function setBoardSize(newSize) {
    const clamped = Math.max(3, Math.min(16, Math.floor(Number(newSize) || 4)));
    if (clamped !== size) { size = clamped; buildBackground(); }
    startNewGame();
  }

  // Init
  buildBackground();
  updateAuthUI();
  customFieldEl.classList.toggle('hidden', modeSelectEl.dataset.value !== 'custom');
  toggleAIUI(opponentSelectEl.dataset.value === 'ai');
  startNewGame();
})();