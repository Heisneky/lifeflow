/* ============================================================
   log.js — บันทึกทุก action, render panel ประวัติ + mini-log toast
   ============================================================ */

const Log = (() => {
  const entries = [];           // { text, kind, ts }
  let bodyEl, miniEl;

  function init() {
    bodyEl = document.getElementById('log-body');
    miniEl = document.getElementById('mini-log');
  }

  function time(ts) {
    const d = new Date(ts);
    return d.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  }

  /** kind: 'info' | 'money-pos' | 'money-neg' | 'event' */
  function add(text, kind = 'info') {
    const e = { text, kind, ts: Date.now() };
    entries.push(e);
    renderEntry(e);
    toast(text, kind);
  }

  function renderEntry(e) {
    if (!bodyEl) return;
    const div = document.createElement('div');
    div.className = `log-entry ${e.kind}`;
    div.innerHTML = `<span class="log-time">${time(e.ts)}</span>${escapeHtml(e.text)}`;
    bodyEl.appendChild(div);
    bodyEl.scrollTop = bodyEl.scrollHeight;
  }

  function toast(text, kind) {
    if (!miniEl) return;
    const t = document.createElement('div');
    t.className = 'toast';
    t.textContent = text;
    miniEl.appendChild(t);
    setTimeout(() => {
      t.style.transition = 'opacity .4s';
      t.style.opacity = '0';
      setTimeout(() => t.remove(), 400);
    }, 4200);
    // จำกัดจำนวน toast บนจอ
    while (miniEl.children.length > 5) miniEl.firstChild.remove();
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  }

  function all() { return entries.slice(); }

  return { init, add, all };
})();
