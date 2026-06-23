/* ============================================================
   main.js — bootstrap, wiring ปุ่มทุกตัว, orchestrate flow, Sound FX
   ============================================================ */

(() => {
  // ---------------- Sound (Web Audio API) ----------------
  const Sound = (() => {
    let ctx = null;
    function ensure() {
      if (!ctx) { try { ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch { return null; } }
      if (ctx.state === 'suspended') ctx.resume();
      return ctx;
    }
    function tone(freq, start, dur, type = 'sine', gain = 0.18) {
      const c = ensure(); if (!c) return;
      const o = c.createOscillator(), g = c.createGain();
      o.type = type; o.frequency.value = freq;
      o.connect(g); g.connect(c.destination);
      const t = c.currentTime + start;
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(gain, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.001, t + dur);
      o.start(t); o.stop(t + dur);
    }
    function dice() {
      // เสียงลูกเต๋ากระทบ — clack หลายครั้งถี่ ๆ
      const c = ensure(); if (!c) return;
      for (let i = 0; i < 5; i++) tone(180 + Math.random() * 120, i * 0.09, 0.07, 'square', 0.12);
    }
    function money() {
      tone(880, 0, 0.12, 'sine', 0.2);
      tone(1318, 0.09, 0.18, 'sine', 0.2);
    }
    function play(name) { if (name === 'dice') dice(); else if (name === 'money') money(); }
    return { play, resume: ensure };
  })();
  window.Sound = Sound;

  // ---------------- shared state ----------------
  const app = {
    name: '', code: '', myId: null, isHost: false,
    players: [], hostId: null, settings: { careerMode: 'choose' },
    assignments: {}, myPick: null, gameEntered: false, boardData: null,
  };

  function playerName(id) { const p = app.players.find((x) => x.id == id); return p ? p.name : 'ผู้เล่น'; }

  // ---------------- bootstrap ----------------
  async function boot() {
    UI.init(); Log.init();

    const [careers, board, cards] = await Promise.all([
      fetch('game-data/careers.json').then((r) => r.json()),
      fetch('game-data/board.json').then((r) => r.json()),
      fetch('game-data/cards.json').then((r) => r.json()),
    ]);
    app.boardData = board;
    Game.setData(careers, board, cards);
    Game.bindClientEvents();
    Game.bindHostIntents();

    bindDom();
    bindNet();

    try { await Net.connect(); }
    catch { document.getElementById('home-error').textContent = 'เชื่อมต่อเซิร์ฟเวอร์ไม่ได้'; }
  }

  // ---------------- DOM wiring ----------------
  function bindDom() {
    const $ = (id) => document.getElementById(id);

    $('btn-create').addEventListener('click', () => {
      const name = $('input-name').value.trim();
      if (!name) return setHomeError('กรุณาใส่ชื่อผู้เล่น');
      app.name = name;
      Net.createRoom(name, { careerMode: $('career-mode') ? $('career-mode').value : 'choose' });
    });

    $('btn-join').addEventListener('click', () => {
      const name = $('input-name').value.trim();
      const code = $('input-code').value.trim();
      if (!name) return setHomeError('กรุณาใส่ชื่อผู้เล่น');
      if (code.length !== 6) return setHomeError('รหัสห้องต้องมี 6 หลัก');
      app.name = name;
      Net.joinRoom(code, name);
    });

    $('btn-copy-code').addEventListener('click', () => {
      navigator.clipboard && navigator.clipboard.writeText(app.code);
      UI.setLobbyStatus('คัดลอกรหัสแล้ว: ' + app.code);
    });

    $('btn-start').addEventListener('click', hostStartFlow);
    $('btn-begin').addEventListener('click', () => {
      if (!app.isHost) return;
      Game.hostBeginPlay();
      enterGame();
    });

    // panel toggles
    $('btn-toggle-finance').addEventListener('click', () => togglePanel('finance-panel', true));
    $('btn-toggle-players').addEventListener('click', () => {
      const p = document.getElementById('players-panel');
      p.classList.toggle('hidden');
      const st = Game.getState();
      if (st && !p.classList.contains('hidden')) UI.renderPlayersPanel(st);
    });
    $('btn-toggle-log').addEventListener('click', () => togglePanel('log-panel'));
    $('btn-toggle-chat').addEventListener('click', () => togglePanel('chat-panel'));
    document.querySelectorAll('.panel-close').forEach((b) =>
      b.addEventListener('click', () => document.getElementById(b.dataset.close).classList.add('hidden')));

    // controls
    $('btn-roll').addEventListener('click', () => { Sound.resume(); Game.requestRoll(); });
    $('btn-end-turn').addEventListener('click', () => Game.requestEndTurn());
    $('btn-loan').addEventListener('click', () => {
      const p = document.getElementById('finance-panel');
      p.classList.remove('hidden');
      const st = Game.getState();
      if (st) UI.renderFinance(st, st.players[app.myId]);
      UI.setAnnounce('เปิดแผงการเงิน → เลื่อนลงไปที่ "ปล่อยกู้ให้ผู้เล่นอื่น"');
    });
    $('btn-announce').addEventListener('click', () => {
      if (!app.isHost) return alert('เฉพาะ Host เท่านั้นที่ประกาศได้');
      const t = prompt('ข้อความประกาศถึงผู้เล่นทุกคน:');
      if (t && t.trim()) { Net.announce('📢 ' + app.name + ': ' + t.trim()); UI.setAnnounce('📢 ' + t.trim()); }
    });

    // chat
    const sendChat = () => {
      const t = $('chat-input').value.trim();
      if (!t) return;
      Net.chat(t); $('chat-input').value = '';
    };
    $('btn-send-chat').addEventListener('click', sendChat);
    $('chat-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') sendChat(); });

    $('btn-broadcast').addEventListener('click', () => {
      const t = $('broadcast-input').value.trim();
      if (!t) return;
      Net.announce('📢 ' + app.name + ': ' + t);
      UI.setAnnounce('📢 ' + t);
      $('broadcast-input').value = '';
    });

    $('input-code').addEventListener('input', (e) => { e.target.value = e.target.value.replace(/\D/g, '').slice(0, 6); });
  }

  function setHomeError(t) { document.getElementById('home-error').textContent = t; }

  function togglePanel(id, renderFin) {
    const p = document.getElementById(id);
    p.classList.toggle('hidden');
    if (id === 'finance-panel' && !p.classList.contains('hidden')) {
      const st = Game.getState();
      if (st) UI.renderFinance(st, st.players[app.myId]);
    }
  }

  // ---------------- network handlers ----------------
  function bindNet() {
    Net.on('room_created', (m) => {
      app.myId = m.playerId; app.isHost = true; app.code = m.code;
      app.hostId = m.hostId; app.players = m.players; app.settings = m.settings || app.settings;
      Game.setIdentity(app.myId, true);
      enterLobby();
    });

    Net.on('room_joined', (m) => {
      app.myId = m.playerId; app.isHost = false; app.code = m.code;
      app.hostId = m.hostId; app.players = m.players; app.settings = m.settings || app.settings;
      Game.setIdentity(app.myId, false);
      enterLobby();
    });

    Net.on('error', (m) => setHomeError(m.message || 'เกิดข้อผิดพลาด'));

    Net.on('player_joined', (m) => { app.players = m.players; refreshLobby(); });
    Net.on('player_left', (m) => {
      app.players = m.players; app.hostId = m.hostId;
      if (app.hostId == app.myId && !app.isHost) { app.isHost = true; Game.setIdentity(app.myId, true); }
      refreshLobby();
    });
    Net.on('host_changed', (m) => {
      app.hostId = m.hostId;
      if (app.hostId == app.myId) { app.isHost = true; Game.setIdentity(app.myId, true); }
      refreshLobby();
    });

    Net.on('chat', (m) => UI.addChat(m.name, m.text));
    Net.on('announce', (m) => { UI.setAnnounce(m.text); UI.addChat('', m.text, 'system'); });

    // เกมเริ่ม / อัปเดต state — แยกหน้าโชว์อาชีพ (reveal) กับหน้าเล่น
    Net.on('state', (m) => {
      const st = m.state;
      if (st && st.phase === 'reveal') gotoReveal(st);
      else enterGame();
    });

    // event: career phase / updates (dice จัดการใน game.js แล้ว)
    Net.on('event', (m) => {
      const ev = m.event;
      if (ev.kind === 'careerPhase') startCareerSelect();
      else if (ev.kind === 'careerUpdate') { app.assignments = ev.assignments; refreshCareerGrid(); }
    });

    // host รับ intent เลือกอาชีพ
    Net.on('intent', (m) => {
      if (!app.isHost) return;
      if (m.action === 'pickCareer') {
        app.assignments[m.fromId] = m.data.careerId;
        broadcastCareerUpdate();
        checkAllChosen();
      }
    });
  }

  // ---------------- lobby ----------------
  function enterLobby() {
    UI.showScreen('screen-lobby');
    refreshLobby();
  }
  function refreshLobby() {
    UI.renderLobby({ code: app.code, players: app.players, hostId: app.hostId, myId: app.myId });
    const startBtn = document.getElementById('btn-start');
    const modeSel = document.getElementById('career-mode');
    if (app.isHost) {
      startBtn.style.display = '';
      modeSel.disabled = false;
      startBtn.disabled = app.players.length < 2;
      UI.setLobbyStatus(app.players.length < 2 ? 'รอผู้เล่นเพิ่ม (อย่างน้อย 2 คน)' : 'พร้อมเริ่มเกม!');
    } else {
      startBtn.style.display = 'none';
      modeSel.disabled = true;
      UI.setLobbyStatus('รอ Host เริ่มเกม...');
    }
  }

  // ---------------- start / career select ----------------
  function hostStartFlow() {
    if (!app.isHost || app.players.length < 2) return;
    const mode = document.getElementById('career-mode').value;
    app.settings.careerMode = mode;
    if (mode === 'random') {
      Game.hostStartGame('random', app.players, null);
      gotoReveal(Game.getState());
    } else {
      app.assignments = {};
      Net.broadcastEvent({ kind: 'careerPhase' });
      startCareerSelect();
    }
  }

  function startCareerSelect() {
    UI.showScreen('screen-career');
    refreshCareerGrid();
    UI.setCareerStatus('เลือกอาชีพของคุณ (อาชีพที่ถูกเลือกแล้วจะเลือกซ้ำไม่ได้)');
  }

  function refreshCareerGrid() {
    const takenMap = {};
    Object.keys(app.assignments).forEach((pid) => { takenMap[app.assignments[pid]] = playerName(pid); });
    const myPick = app.assignments[app.myId] || app.myPick;
    UI.renderCareerGrid(Game.getCareers(), takenMap, myPick, onPickCareer);
  }

  function onPickCareer(careerId) {
    app.myPick = careerId;
    if (app.isHost) {
      app.assignments[app.myId] = careerId;
      broadcastCareerUpdate();
      checkAllChosen();
    } else {
      Net.sendIntent('pickCareer', { careerId });
      // อัปเดต UI ฝั่งตัวเองทันที (รอ host ยืนยันผ่าน careerUpdate)
      app.assignments[app.myId] = careerId;
      refreshCareerGrid();
      UI.setCareerStatus('เลือกแล้ว: รอผู้เล่นอื่น...');
    }
  }

  function broadcastCareerUpdate() {
    Net.broadcastEvent({ kind: 'careerUpdate', assignments: app.assignments });
    refreshCareerGrid();
  }

  function checkAllChosen() {
    const chosen = app.players.filter((p) => app.assignments[p.id]).length;
    UI.setCareerStatus(`เลือกแล้ว ${chosen}/${app.players.length} คน`);
    if (chosen >= app.players.length) {
      UI.setCareerStatus('ครบทุกคนแล้ว! ไปหน้าโชว์อาชีพ...');
      setTimeout(() => {
        Game.hostStartGame('choose', app.players, app.assignments);
        gotoReveal(Game.getState()); // host ไม่ได้รับ state ของตัวเอง ต้องไปเอง
      }, 700);
    }
  }

  // ---------------- reveal ----------------
  function gotoReveal(state) {
    UI.showScreen('screen-reveal');
    UI.renderReveal(state, app.isHost);
  }

  // ---------------- enter game ----------------
  function enterGame() {
    if (!app.gameEntered) {
      app.gameEntered = true;
      UI.showScreen('screen-game');
      const rc = document.getElementById('room-card-code');
      if (rc) rc.textContent = app.code;
      document.getElementById('btn-announce').style.display = app.isHost ? '' : 'none';
      // init board หลังจาก canvas แสดง (มีขนาดจริง)
      requestAnimationFrame(() => {
        const canvas = document.getElementById('board-canvas');
        Board.init(canvas, app.boardData);
        const st = Game.getState();
        if (st) Board.updatePlayers(st);
        UI.renderGame(st);
      });
      UI.addChat('', 'เกมเริ่มแล้ว! ขอให้สนุกกับเส้นทางสู่อิสรภาพ 🎉', 'system');
    } else {
      UI.renderGame(Game.getState());
    }
  }

  // ---------------- go ----------------
  window.addEventListener('DOMContentLoaded', boot);
})();
