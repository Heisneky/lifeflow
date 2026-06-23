/**
 * เส้นทางอิสระ (Cashflow-style board game)
 * server.js — HTTP static server + WebSocket relay/room manager
 *
 * สถาปัตยกรรม:
 *   - Server: จัดการห้อง (room), การเชื่อมต่อ, การ broadcast/relay ข้อความ
 *   - Host client: เป็น Game Master เจ้าของ game state จริง (authoritative)
 *   - Player clients: ส่ง intent ไปหา host, รับ state กลับมา render
 *
 * รันด้วย: node server.js   (ค่าเริ่มต้น PORT=3000)
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');
const GAMEDATA_DIR = path.join(__dirname, 'game-data');

// ---------------------------------------------------------------------------
// 1) HTTP static file server
// ---------------------------------------------------------------------------

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

function safeJoin(base, target) {
  // ป้องกัน path traversal
  const targetPath = path.normalize(path.join(base, target));
  if (!targetPath.startsWith(base)) return null;
  return targetPath;
}

function serveFile(res, filePath) {
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('404 Not Found');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
    res.end(data);
  });
}

const server = http.createServer((req, res) => {
  let urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
  if (urlPath === '/') urlPath = '/index.html';

  // เสิร์ฟ game-data/*.json
  if (urlPath.startsWith('/game-data/')) {
    const rel = urlPath.replace('/game-data/', '');
    const filePath = safeJoin(GAMEDATA_DIR, rel);
    if (!filePath) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }
    serveFile(res, filePath);
    return;
  }

  // เสิร์ฟไฟล์ใน public/
  const filePath = safeJoin(PUBLIC_DIR, urlPath);
  if (!filePath) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  serveFile(res, filePath);
});

// ---------------------------------------------------------------------------
// 2) Room / player management
// ---------------------------------------------------------------------------

/** @type {Map<string, Room>} */
const rooms = new Map();

let nextClientId = 1;

function genRoomCode() {
  let code;
  do {
    code = String(Math.floor(100000 + Math.random() * 900000)); // 6 หลัก
  } while (rooms.has(code));
  return code;
}

/**
 * Room = { code, hostId, players: Map<clientId, Player>, settings, started }
 * Player = { id, name, ws, isHost, connected }
 */

function makePlayerInfo(p) {
  return { id: p.id, name: p.name, isHost: p.isHost, connected: p.connected };
}

function roomPlayerList(room) {
  return Array.from(room.players.values()).map(makePlayerInfo);
}

function send(ws, type, payload) {
  if (ws && ws.readyState === ws.OPEN) {
    ws.send(JSON.stringify({ type, ...payload }));
  }
}

function broadcast(room, type, payload, exceptId = null) {
  for (const p of room.players.values()) {
    if (p.id === exceptId) continue;
    send(p.ws, type, payload);
  }
}

function sendToHost(room, type, payload) {
  const host = room.players.get(room.hostId);
  if (host) send(host.ws, type, payload);
}

// ---------------------------------------------------------------------------
// 3) WebSocket server
// ---------------------------------------------------------------------------

const wss = new WebSocketServer({ server });

wss.on('connection', (ws) => {
  ws.meta = { clientId: nextClientId++, roomCode: null, playerId: null };

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }
    handleMessage(ws, msg);
  });

  ws.on('close', () => handleDisconnect(ws));
  ws.on('error', () => {});
});

function handleMessage(ws, msg) {
  const { type } = msg;
  switch (type) {
    case 'create_room':
      return onCreateRoom(ws, msg);
    case 'join_room':
      return onJoinRoom(ws, msg);
    case 'leave_room':
      return handleDisconnect(ws);

    // --- ข้อความที่ host เป็นคน broadcast (game state / event / announce) ---
    case 'state':        // host ส่ง game state เต็ม/บางส่วน → ทุกคน
    case 'event':        // host ประกาศ event ของเกม → ทุกคน
    case 'announce':     // host ประกาศข้อความ → ทุกคน
      return relayFromHost(ws, msg);

    // --- chat: ใครก็ส่งได้ → ทุกคนในห้อง ---
    case 'chat':
      return onChat(ws, msg);

    // --- intent: player ส่งคำขอ action → ส่งให้ host คนเดียว ---
    case 'intent':
      return relayToHost(ws, msg);

    default:
      return;
  }
}

function getRoomOf(ws) {
  const code = ws.meta.roomCode;
  if (!code) return null;
  return rooms.get(code) || null;
}

function onCreateRoom(ws, msg) {
  const name = String(msg.name || 'Host').slice(0, 20);
  const code = genRoomCode();
  const player = {
    id: ws.meta.clientId,
    name,
    ws,
    isHost: true,
    connected: true,
  };
  const room = {
    code,
    hostId: player.id,
    players: new Map([[player.id, player]]),
    settings: msg.settings || { careerMode: 'choose' }, // 'random' | 'choose'
    started: false,
  };
  rooms.set(code, room);
  ws.meta.roomCode = code;
  ws.meta.playerId = player.id;

  send(ws, 'room_created', {
    code,
    playerId: player.id,
    hostId: room.hostId,
    players: roomPlayerList(room),
    settings: room.settings,
  });
  console.log(`[room] created ${code} by ${name} (#${player.id})`);
}

function onJoinRoom(ws, msg) {
  const code = String(msg.code || '').trim();
  const name = String(msg.name || 'Player').slice(0, 20);
  const room = rooms.get(code);

  if (!room) {
    return send(ws, 'error', { code: 'ROOM_NOT_FOUND', message: 'ไม่พบห้องนี้' });
  }
  if (room.started) {
    return send(ws, 'error', { code: 'ROOM_STARTED', message: 'เกมเริ่มไปแล้ว' });
  }
  if (room.players.size >= 8) {
    return send(ws, 'error', { code: 'ROOM_FULL', message: 'ห้องเต็มแล้ว (สูงสุด 8 คน)' });
  }

  const player = {
    id: ws.meta.clientId,
    name,
    ws,
    isHost: false,
    connected: true,
  };
  room.players.set(player.id, player);
  ws.meta.roomCode = code;
  ws.meta.playerId = player.id;

  send(ws, 'room_joined', {
    code,
    playerId: player.id,
    hostId: room.hostId,
    players: roomPlayerList(room),
    settings: room.settings,
  });
  broadcast(room, 'player_joined', { player: makePlayerInfo(player), players: roomPlayerList(room) }, player.id);
  console.log(`[room] ${name} (#${player.id}) joined ${code} (${room.players.size}/8)`);
}

function onChat(ws, msg) {
  const room = getRoomOf(ws);
  if (!room) return;
  const player = room.players.get(ws.meta.playerId);
  if (!player) return;
  broadcast(room, 'chat', {
    from: player.id,
    name: player.name,
    text: String(msg.text || '').slice(0, 300),
    ts: Date.now(),
  });
}

// host → ทุกคน (state/event/announce). เฉพาะ host เท่านั้นที่ทำได้
function relayFromHost(ws, msg) {
  const room = getRoomOf(ws);
  if (!room) return;
  if (ws.meta.playerId !== room.hostId) return; // กันไม่ให้คนอื่นปลอม
  if (msg.type === 'state') room.started = true;
  const { type, ...payload } = msg;
  broadcast(room, type, payload, ws.meta.playerId); // host มี state ของตัวเองอยู่แล้ว
}

// player → host (intent). server เติม fromId/fromName ให้
function relayToHost(ws, msg) {
  const room = getRoomOf(ws);
  if (!room) return;
  const player = room.players.get(ws.meta.playerId);
  if (!player) return;
  sendToHost(room, 'intent', {
    fromId: player.id,
    fromName: player.name,
    action: msg.action,
    data: msg.data || {},
    ts: Date.now(),
  });
}

function handleDisconnect(ws) {
  const room = getRoomOf(ws);
  if (!room) return;
  const playerId = ws.meta.playerId;
  const player = room.players.get(playerId);
  if (!player) return;

  room.players.delete(playerId);
  ws.meta.roomCode = null;

  // ถ้าห้องว่าง → ลบทิ้ง
  if (room.players.size === 0) {
    rooms.delete(room.code);
    console.log(`[room] deleted ${room.code} (empty)`);
    return;
  }

  // ถ้า host ออก → ยกให้คนถัดไปเป็น host
  let hostChanged = false;
  if (playerId === room.hostId) {
    const next = room.players.values().next().value;
    room.hostId = next.id;
    next.isHost = true;
    hostChanged = true;
    console.log(`[room] ${room.code} host migrated to #${next.id}`);
  }

  broadcast(room, 'player_left', {
    playerId,
    players: roomPlayerList(room),
    hostId: room.hostId,
  });
  if (hostChanged) {
    broadcast(room, 'host_changed', { hostId: room.hostId });
  }
}

// ---------------------------------------------------------------------------
// 4) Start
// ---------------------------------------------------------------------------

server.listen(PORT, () => {
  console.log('==============================================');
  console.log('  เส้นทางอิสระ — Cashflow Board Game');
  console.log(`  เปิดเบราว์เซอร์: http://localhost:${PORT}`);
  console.log('==============================================');
});
