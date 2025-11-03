// Simple localStorage "auth" for username + per-user best scores (no guest saves)
(function () {
  const CURRENT_USER_KEY = '2048:currentUser';

  function getCurrentUser() {
    try { const raw = localStorage.getItem(CURRENT_USER_KEY); return raw ? JSON.parse(raw) : null; }
    catch { return null; }
  }
  function signIn(username) {
    if (!username || !username.trim()) throw new Error('Username is required.');
    const user = { username: username.trim() };
    localStorage.setItem(CURRENT_USER_KEY, JSON.stringify(user));
    return user;
  }
  function signOut() { localStorage.removeItem(CURRENT_USER_KEY); }
  function isGuestUsername(username) { return !username || username.toLowerCase() === 'guest'; }
  function bestKey(username) { return `2048:best:${username.toLowerCase()}`; }
  function getBestScore(username) { if (isGuestUsername(username)) return 0; const val = localStorage.getItem(bestKey(username)); return val ? Number(val) : 0; }
  function setBestScore(username, score) { if (isGuestUsername(username)) return; const k = bestKey(username); const cur = getBestScore(username); if (Number(score) > Number(cur)) localStorage.setItem(k, String(score)); }

  window.Auth = { getCurrentUser, signIn, signOut, getBestScore, setBestScore };
})();