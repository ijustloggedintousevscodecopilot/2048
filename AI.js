// AI Race engine (mini 2048 + simple heuristic) — 30% slower speeds
// Crypto RNG for all randomness. Supports pause/resume.
// Dispatches ai:ready when loaded.
(function () {
  const SPEEDS = { 1: 910, 2: 546, 3: 312, 4: 169, 5: 91 }; // ~30% slower

  let size = 4;
  let grid = [];
  let running = false;
  let paused = false;
  let tickTimer = null;
  let startTs = 0;
  let elapsedMs = 0;
  let timerRaf = 0;

  let onFinish = null;

  // DOM
  let gridEl, tilesEl, boardEl, timerEl, speedLabelEl;

  // Secure RNG
  function srnd() {
    const c = globalThis.crypto || globalThis.msCrypto;
    if (c?.getRandomValues) { const u = new Uint32Array(1); c.getRandomValues(u); return u[0] / 2**32; }
    return Math.random();
  }
  function randInt(max) { return Math.floor(srnd() * max); }

  function emptyGrid() { return Array.from({ length: size }, () => Array(size).fill(0)); }
  function getEmptyCells(g = grid) { const out = []; for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) if (!g[r][c]) out.push({ r, c }); return out; }
  function addRandomTile(g = grid) { const e = getEmptyCells(g); if (!e.length) return false; const s = e[randInt(e.length)]; g[s.r][s.c] = srnd() < 0.9 ? 2 : 4; return true; }

  function slideRowLeft(row) {
    const vals = row.filter(v => v !== 0); let gained = 0;
    for (let i = 0; i < vals.length - 1; i++) if (vals[i] === vals[i + 1]) { vals[i] *= 2; gained += vals[i]; vals.splice(i + 1, 1); }
    while (vals.length < size) vals.push(0);
    return { row: vals, gained };
  }
  function cloneGrid(g = grid) { return g.map(r => r.slice()); }
  function move(g, dir) {
    let moved = false, gainedTotal = 0, n = size;
    if (dir === 'left') {
      for (let r = 0; r < n; r++) { const { row, gained } = slideRowLeft(g[r]); if (String(row) !== String(g[r])) moved = true; g[r] = row; gainedTotal += gained; }
    } else if (dir === 'right') {
      for (let r = 0; r < n; r++) { const { row, gained } = slideRowLeft([...g[r]].reverse()); const rr = row.reverse(); if (String(rr) !== String(g[r])) moved = true; g[r] = rr; gainedTotal += gained; }
    } else if (dir === 'up') {
      for (let c = 0; c < n; c++) { const col = g.map(r => r[c]); const { row, gained } = slideRowLeft(col); for (let r = 0; r < n; r++) if (g[r][c] !== row[r]) moved = true; for (let r = 0; r < n; r++) g[r][c] = row[r]; gainedTotal += gained; }
    } else if (dir === 'down') {
      for (let c = 0; c < n; c++) { const col = g.map(r => r[c]).reverse(); const { row, gained } = slideRowLeft(col); const rr = row.reverse(); for (let r = 0; r < n; r++) if (g[r][c] !== rr[r]) moved = true; for (let r = 0; r < n; r++) g[r][c] = rr[r]; gainedTotal += gained; }
    }
    return { moved, gainedTotal, grid: g };
  }
  function anyMovesAvailable(g = grid) {
    if (getEmptyCells(g).length) return true;
    for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) {
      const v = g[r][c]; if (!v) continue;
      if (r + 1 < size && g[r + 1][c] === v) return true;
      if (c + 1 < size && g[r][c + 1] === v) return true;
    }
    return false;
  }
  function reached2048(g = grid) { for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) if (g[r][c] >= 2048) return true; return false; }

  // Heuristic
  function evaluate(g) {
    const empties = getEmptyCells(g).length;
    let smooth = 0;
    for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) {
      const v = g[r][c]; if (!v) continue; const lv = Math.log2(v);
      if (c + 1 < size && g[r][c + 1]) smooth += Math.abs(lv - Math.log2(g[r][c + 1]));
      if (r + 1 < size && g[r + 1][c]) smooth += Math.abs(lv - Math.log2(g[r + 1][c]));
    }
    let merges = 0; for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) { const v = g[r][c]; if (!v) continue; if (c + 1 < size && g[r][c + 1] === v) merges++; if (r + 1 < size && g[r + 1][c] === v) merges++; }
    let max = 0, rp = 0, cp = 0; for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) if (g[r][c] > max) { max = g[r][c]; rp = r; cp = c; }
    const corner = (rp === 0 || rp === size - 1) && (cp === 0 || cp === size - 1);
    return empties * 50 + merges * 20 + (corner ? Math.log2(max) * 60 : 0) - smooth * 4;
  }
  function chooseMove(g) {
    const dirs = ['left', 'up', 'right', 'down'];
    let best = -Infinity, bestDir = null;
    for (const d of dirs) { const sim = move(cloneGrid(g), d); if (!sim.moved) continue; const val = evaluate(sim.grid); if (val > best) { best = val; bestDir = d; } }
    if (bestDir) return bestDir;
    for (const d of dirs) { const sim = move(cloneGrid(g), d); if (sim.moved) return d; }
    return 'left';
  }

  // Mini-board rendering
  function buildBackground() {
    if (!gridEl || !boardEl) return;
    boardEl.style.setProperty('--ai-size', String(size));
    const gap = size > 10 ? 4 : 6; boardEl.style.setProperty('--ai-gap', `${gap}px`);
    gridEl.innerHTML = '';
    for (let i = 0; i < size * size; i++) { const cell = document.createElement('div'); cell.className = 'cell'; gridEl.appendChild(cell); }
    requestAnimationFrame(() => {
      const first = gridEl.children[0];
      if (first) {
        const rect = first.getBoundingClientRect();
        boardEl.style.setProperty('--ai-cell', `${rect.width}px`);
        const radius = Math.min(8, Math.max(2, Math.round(rect.width * 0.25)));
        boardEl.style.setProperty('--ai-radius', `${radius}px`);
      }
    });
  }
  function render() {
    if (!tilesEl) return;
    tilesEl.innerHTML = '';
    for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) {
      const v = grid[r][c]; if (!v) continue;
      const tile = document.createElement('div');
      tile.className = `ai-tile tile-${v <= 2048 ? v : 'super'}`;
      tile.textContent = v; tile.style.gridRowStart = String(r + 1); tile.style.gridColumnStart = String(c + 1);
      tilesEl.appendChild(tile);
    }
  }

  // Timer
  function formatMs(ms) { const s = Math.floor(ms / 1000), m = Math.floor(s / 60), sec = s % 60, t = Math.floor((ms % 1000) / 100); return `${String(m).padStart(2,'0')}:${String(sec).padStart(2,'0')}.${t}`; }
  function updateTimer() { if (!running || paused) return; elapsedMs = performance.now() - startTs; if (timerEl) timerEl.textContent = formatMs(elapsedMs); timerRaf = requestAnimationFrame(updateTimer); }

  // API
  function init(opts = {}) {
    if (opts.gridId) gridEl = document.getElementById(opts.gridId);
    if (opts.tilesId) tilesEl = document.getElementById(opts.tilesId);
    if (opts.boardId) boardEl = document.getElementById(opts.boardId);
    if (opts.timerId) timerEl = document.getElementById(opts.timerId);
    if (opts.speedLabelId) speedLabelEl = document.getElementById(opts.speedLabelId);
    if (typeof opts.onFinish === 'function') onFinish = opts.onFinish;
    grid = emptyGrid(); buildBackground(); render(); if (timerEl) timerEl.textContent = '00:00.0';
  }
  function setSize(sz) { size = Math.max(3, Math.min(16, Math.floor(Number(sz) || 4))); grid = emptyGrid(); buildBackground(); render(); }
  function setSpeed(level) {
    const lvl = Number(level) || 3; setSpeed.level = lvl;
    if (speedLabelEl) { const names = {1:'Very Slow',2:'Slow',3:'Normal',4:'Fast',5:'Insane'}; speedLabelEl.textContent = names[lvl] || 'Normal'; }
  }
  setSpeed.level = 3;

  function reset() { stop(); paused = false; grid = emptyGrid(); addRandomTile(grid); addRandomTile(grid); render(); elapsedMs = 0; if (timerEl) timerEl.textContent = '00:00.0'; }
  function step() {
    if (!running || paused) return;
    const dir = chooseMove(grid); const { moved } = move(grid, dir);
    if (!moved) { stop(); return; }
    addRandomTile(grid); render();
    if (reached2048(grid)) { stop(); if (typeof onFinish === 'function') onFinish(elapsedMs); }
    else if (!anyMovesAvailable(grid)) { stop(); }
  }
  function start() {
    stop(); paused = false; running = true; startTs = performance.now();
    if (timerEl) timerEl.textContent = '00:00.0';
    updateTimer();
    const delay = SPEEDS[setSpeed.level] || SPEEDS[3];
    tickTimer = setInterval(step, delay);
  }
  function pause() {
    if (!running || paused) return;
    paused = true;
    if (tickTimer) { clearInterval(tickTimer); tickTimer = null; }
    if (timerRaf) { cancelAnimationFrame(timerRaf); timerRaf = 0; }
    // keep elapsedMs; startTs will be recomputed on resume
  }
  function resume() {
    if (!running || !paused) return;
    paused = false;
    // continue timer from elapsedMs
    startTs = performance.now() - elapsedMs;
    updateTimer();
    const delay = SPEEDS[setSpeed.level] || SPEEDS[3];
    tickTimer = setInterval(step, delay);
  }
  function stop() {
    running = false; paused = false;
    if (tickTimer) { clearInterval(tickTimer); tickTimer = null; }
    if (timerRaf) { cancelAnimationFrame(timerRaf); timerRaf = 0; }
  }
  function getElapsedMs() { return elapsedMs; }

  window.AI = { init, setSize, setSpeed, reset, start, stop, pause, resume, getElapsedMs };
  window.dispatchEvent(new Event('ai:ready'));
})();