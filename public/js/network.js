/* ============================================================
   network.js — WebSocket client wrapper
   ส่ง/รับข้อความกับ server.js แล้ว emit เป็น event ให้โมดูลอื่น
   ============================================================ */

const Net = (() => {
  let ws = null;
  const handlers = {};          // type -> [callbacks]
  let connected = false;
  const queue = [];             // ข้อความที่ค้างก่อน connect

  function url() {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    return `${proto}://${location.host}`;
  }

  function connect() {
    return new Promise((resolve, reject) => {
      try {
        ws = new WebSocket(url());
      } catch (e) {
        return reject(e);
      }
      ws.onopen = () => {
        connected = true;
        while (queue.length) ws.send(queue.shift());
        emit('_open', {});
        resolve();
      };
      ws.onclose = () => {
        connected = false;
        emit('_close', {});
      };
      ws.onerror = (e) => { emit('_error', { error: e }); };
      ws.onmessage = (ev) => {
        let msg;
        try { msg = JSON.parse(ev.data); } catch { return; }
        emit(msg.type, msg);
      };
    });
  }

  function send(type, payload = {}) {
    const data = JSON.stringify({ type, ...payload });
    if (connected && ws && ws.readyState === WebSocket.OPEN) ws.send(data);
    else queue.push(data);
  }

  // --- helpers ตามโปรโตคอล ---
  function createRoom(name, settings) { send('create_room', { name, settings }); }
  function joinRoom(code, name)       { send('join_room', { code, name }); }
  function leaveRoom()                { send('leave_room'); }

  // host → ทุกคน
  function broadcastState(state)      { send('state', { state }); }
  function broadcastEvent(event)      { send('event', { event }); }
  function announce(text)             { send('announce', { text }); }

  // player → host
  function sendIntent(action, data = {}) { send('intent', { action, data }); }

  // ใครก็ได้ → ทุกคน
  function chat(text)                 { send('chat', { text }); }

  // --- event system ---
  function on(type, cb) {
    (handlers[type] = handlers[type] || []).push(cb);
  }
  function off(type, cb) {
    if (!handlers[type]) return;
    handlers[type] = handlers[type].filter((f) => f !== cb);
  }
  function emit(type, msg) {
    (handlers[type] || []).forEach((cb) => {
      try { cb(msg); } catch (e) { console.error('handler error', type, e); }
    });
  }

  return {
    connect, send, on, off,
    createRoom, joinRoom, leaveRoom,
    broadcastState, broadcastEvent, announce, sendIntent, chat,
    get connected() { return connected; },
  };
})();
