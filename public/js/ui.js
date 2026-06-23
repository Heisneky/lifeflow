/* ============================================================
   ui.js — จัดการ DOM ทุกหน้าจอ + งบการเงิน + modal + แชท
   ============================================================ */

const UI = (() => {
  let el = {};
  let currentModalSig = null;

  function init() {
    el = {
      announce: document.getElementById('announce-text'),
      turnLabel: document.getElementById('turn-label'),
      turnFoot: document.getElementById('turn-foot'),
      roomCardCount: document.getElementById('room-card-count'),
      btnRoll: document.getElementById('btn-roll'),
      btnEnd: document.getElementById('btn-end-turn'),
      diceResult: document.getElementById('dice-result'),
      financePanel: document.getElementById('finance-panel'),
      financeBody: document.getElementById('finance-body'),
      chatMessages: document.getElementById('chat-messages'),
      modalRoot: document.getElementById('modal-root'),
      modalCard: document.getElementById('modal-card'),
      hostBroadcastRow: document.getElementById('host-broadcast-row'),
      lobbyCode: document.getElementById('lobby-code'),
      playerList: document.getElementById('player-list'),
      playerCount: document.getElementById('player-count'),
      careerGrid: document.getElementById('career-grid'),
      careerStatus: document.getElementById('career-status'),
      lobbyStatus: document.getElementById('lobby-status'),
      revealGrid: document.getElementById('reveal-grid'),
      revealStatus: document.getElementById('reveal-status'),
      btnBegin: document.getElementById('btn-begin'),
      playersBody: document.getElementById('players-body'),
    };
  }

  // ---------- helpers ----------
  function money(n) {
    const neg = n < 0;
    const s = Math.abs(Math.round(n)).toLocaleString('en-US');
    return (neg ? '-฿' : '฿') + s;
  }

  function showScreen(id) {
    document.querySelectorAll('.screen').forEach((s) => s.classList.remove('active'));
    document.getElementById(id).classList.add('active');
  }

  function setAnnounce(text) { if (el.announce) el.announce.textContent = text; }

  function addChat(name, text, kind = '') {
    if (!el.chatMessages) return;
    const div = document.createElement('div');
    div.className = 'chat-msg ' + kind;
    if (kind === 'system') div.textContent = text;
    else div.innerHTML = `<span class="c-name">${esc(name)}:</span>${esc(text)}`;
    el.chatMessages.appendChild(div);
    el.chatMessages.scrollTop = el.chatMessages.scrollHeight;
  }

  function esc(s) { return String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])); }

  // ---------- lobby ----------
  function renderLobby({ code, players, hostId, myId }) {
    if (el.lobbyCode) el.lobbyCode.textContent = code;
    if (el.playerCount) el.playerCount.textContent = players.length;
    el.playerList.innerHTML = '';
    players.forEach((p) => {
      const li = document.createElement('li');
      li.innerHTML = `<span class="player-dot" style="background:${colorFor(p.id)}"></span>${esc(p.name)}
        ${p.id === hostId ? '<span class="badge-host">HOST</span>' : ''}`;
      el.playerList.appendChild(li);
    });
  }

  const palette = ['#e74c3c', '#3aa0ff', '#2ecc71', '#f4c542', '#8e6fd6', '#1abc9c', '#e84393', '#e67e22'];
  function colorFor(id) { return palette[Math.abs(hashId(id)) % palette.length]; }
  function hashId(id) { let h = 0; const s = String(id); for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return h; }

  // ---------- career grid ----------
  function renderCareerGrid(careers, takenMap, myPick, onPick) {
    el.careerGrid.innerHTML = '';
    careers.forEach((c) => {
      const cf = Game.compute.monthlyCashflow(Game.buildSheet(c));
      const takenBy = takenMap[c.id];
      const card = document.createElement('div');
      card.className = 'career-card' + (takenBy ? ' taken' : '') + (myPick === c.id ? ' selected' : '');
      card.innerHTML = `
        <img class="career-portrait" src="${c.image}" alt="${c.name}"
             onerror="this.style.background='${c.color}';this.removeAttribute('src');" />
        <h4 style="color:${c.color}">${c.name}</h4>
        <div class="career-stat">เงินเดือน <b>${money(c.salary)}</b></div>
        <div class="career-stat">cashflow <b>${money(cf)}</b></div>
        ${takenBy ? `<div class="career-stat" style="color:#e74c3c">เลือกโดย ${esc(takenBy)}</div>` : ''}
      `;
      if (!takenBy || myPick === c.id) card.addEventListener('click', () => onPick(c.id));
      el.careerGrid.appendChild(card);
    });
  }
  function setCareerStatus(t) { if (el.careerStatus) el.careerStatus.textContent = t; }
  function setLobbyStatus(t) { if (el.lobbyStatus) el.lobbyStatus.textContent = t; }

  // ---------- reveal: โชว์ผู้เล่น+อาชีพก่อนเริ่ม ----------
  function renderReveal(state, isHost) {
    if (!el.revealGrid) return;
    el.revealGrid.innerHTML = '';
    state.turnOrder.forEach((pid) => {
      const p = state.players[pid];
      if (!p) return;
      const c = Game.careerById(p.careerId) || {};
      const cf = Game.compute.monthlyCashflow(p.sheet);
      const card = document.createElement('div');
      card.className = 'career-card';
      card.innerHTML = `
        <img class="career-portrait" src="${c.image}" alt="${esc(c.name || '')}"
             onerror="this.style.background='${c.color || '#666'}';this.removeAttribute('src');" />
        <h4 style="color:${c.color || '#fff'}">${esc(p.name)}</h4>
        <div class="career-stat">อาชีพ: <b>${esc(c.name || '-')}</b></div>
        <div class="career-stat">เงินเดือน <b>${money(p.sheet.salary)}</b></div>
        <div class="career-stat">cashflow <b>${money(cf)}</b></div>`;
      el.revealGrid.appendChild(card);
    });
    if (el.btnBegin) el.btnBegin.style.display = isHost ? '' : 'none';
    if (el.revealStatus) el.revealStatus.textContent = isHost ? 'กด "เริ่มเกม" เมื่อพร้อม' : 'รอ Host กดเริ่มเกม...';
  }

  // ---------- panel: ดูสถานะผู้เล่นทุกคนคร่าวๆ ----------
  function renderPlayersPanel(state) {
    if (!el.playersBody || !state) return;
    const C = Game.compute;
    const myId = Game.getMyId();
    let html = '';
    state.turnOrder.forEach((pid) => {
      const p = state.players[pid];
      if (!p) return;
      const c = Game.careerById(p.careerId) || {};
      const passive = C.passiveIncome(p.sheet);
      const exp = C.totalExpense(p.sheet);
      const freedom = exp > 0 ? Math.min(100, Math.round((passive / exp) * 100)) : 100;
      const active = state.activeId === pid;
      html += `
        <div class="player-status ${active ? 'active' : ''}">
          <div class="ps-head">
            <span class="player-dot" style="background:${c.color || '#888'}"></span>
            <b>${esc(p.name)}${pid == myId ? ' (คุณ)' : ''}</b>
            <span class="ps-loop">${p.loop === 2 ? '🏁 เส้นทางอิสระ' : 'วงเวียนชีวิต'}</span>
          </div>
          <div class="ps-row"><span>อาชีพ</span><span>${esc(c.name || '-')}</span></div>
          <div class="ps-row"><span>เงินสด</span><span class="${p.sheet.cash >= 0 ? 'pos' : 'neg'}">${money(p.sheet.cash)}</span></div>
          <div class="ps-row"><span>Passive / รายจ่าย</span><span>${money(passive)} / ${money(exp)}</span></div>
          <div class="ps-row"><span>Cashflow/เดือน</span><span class="${C.monthlyCashflow(p.sheet) >= 0 ? 'pos' : 'neg'}">${money(C.monthlyCashflow(p.sheet))}</span></div>
          <div class="freedom-meter"><div class="freedom-fill" style="width:${freedom}%"></div></div>
        </div>`;
    });
    el.playersBody.innerHTML = html;
  }

  // ---------- game render ----------
  function renderGame(state) {
    if (!state) return;
    const myId = Game.getMyId();
    const me = state.players[myId];
    const isMine = state.activeId === myId;
    const ended = state.phase === 'ended';

    // ส่วน HUD: ถ้าพังต้องไม่บล็อก modal ตัดสินใจ
    try {
      const active = state.players[state.activeId];
      if (active) {
        const ac = Game.careerById(active.careerId) || {};
        const who = `${esc(active.name)} <span class="career-tag">${esc(ac.name || '')}</span>`;
        const txt = ended
          ? '🏆 จบเกมแล้ว'
          : isMine ? `<span class="me">▶ ถึงตาคุณ</span> — ${who}` : `รอ ${who} เล่น...`;
        el.turnLabel.innerHTML = txt;
        if (el.turnFoot) el.turnFoot.innerHTML = ended ? txt : `ถึงตา: ${who}${isMine ? ' <span class="me">(คุณ)</span>' : ''}`;
      }
      if (el.roomCardCount) el.roomCardCount.textContent = Object.keys(state.players).length;
      if (el.playersBody && !document.getElementById('players-panel').classList.contains('hidden')) renderPlayersPanel(state);

      const canRoll = isMine && state.phase === 'turn-start' && !state.pending && !ended;
      const canEnd = isMine && state.phase === 'turn-end' && !state.pending && !ended;
      el.btnRoll.disabled = !canRoll;
      el.btnEnd.disabled = !canEnd;

      if (el.hostBroadcastRow) el.hostBroadcastRow.classList.toggle('hidden', !Game.amIHost());
      if (me && !el.financePanel.classList.contains('hidden')) renderFinance(state, me);
    } catch (e) { console.error('renderGame HUD error:', e); }

    // pending modal — รันแยกเสมอ (สำคัญที่สุด)
    try { renderPending(state); } catch (e) { console.error('renderPending error:', e); }
  }

  // ---------- finance sheet ----------
  function renderFinance(state, p) {
    const s = p.sheet;
    const C = Game.compute;
    const passive = C.passiveIncome(s);
    const totalExp = C.totalExpense(s);
    const cashflow = C.monthlyCashflow(s);
    const freedom = totalExp > 0 ? Math.min(100, Math.round((passive / totalExp) * 100)) : 100;

    const expLines = {
      tax: 'ภาษี', home: 'ผ่อนบ้าน', car: 'ผ่อนรถ', creditCard: 'บัตรเครดิต', living: 'ค่ากินอยู่', other: 'อื่น ๆ',
    };
    let expHtml = '';
    Object.keys(s.expenses).forEach((k) => { expHtml += frow(expLines[k] || k, money(s.expenses[k]), 'neg'); });
    if (s.children > 0) expHtml += frow(`ค่าเลี้ยงดูบุตร (${s.children})`, money(C.childExpense(s)), 'neg');
    if (C.loanInterestTotal(s) > 0) expHtml += frow('ดอกเบี้ยเงินกู้ผู้เล่น', money(C.loanInterestTotal(s)), 'neg');

    let assetHtml = s.assets.length ? '' : '<div class="hint">ยังไม่มีสินทรัพย์</div>';
    s.assets.forEach((a) => {
      assetHtml += `<div class="asset-item">
        <div class="a-name">${esc(a.name)}</div>
        <div class="a-meta">มูลค่า ${money(a.value)}${a.shares ? ` · ${a.shares} หน่วย` : ''} · cashflow +${money(a.cashflow || 0)}/ด.</div>
      </div>`;
    });

    const liabLines = { homeLoan: 'เงินกู้บ้าน', carLoan: 'เงินกู้รถ', creditCard: 'หนี้บัตรเครดิต', studentLoan: 'กยศ.' };
    let liabHtml = '';
    Object.keys(s.liabilities).forEach((k) => { if (s.liabilities[k] > 0) liabHtml += `<div class="liab-item">${liabLines[k] || k}: ${money(s.liabilities[k])}</div>`; });
    s.loans.forEach((l) => { liabHtml += `<div class="liab-item">กู้จาก ${esc(l.fromName)}: ${money(l.amount)} (ดบ. ${money(l.interest)}/ด.)</div>`; });
    s.assets.filter((a) => a.mortgage > 0).forEach((a) => { liabHtml += `<div class="liab-item">จำนอง ${esc(a.name)}: ${money(a.mortgage)}</div>`; });

    el.financeBody.innerHTML = `
      <div class="fin-cashflow">
        <div class="lbl">กระแสเงินสด/เดือน</div>
        <div class="big-num ${cashflow >= 0 ? 'pos' : 'neg'}">${money(cashflow)}</div>
      </div>

      <div class="fin-section">
        <h4>เงินสดปัจจุบัน</h4>
        ${frow('เงินสด', money(s.cash), s.cash >= 0 ? 'pos' : 'neg')}
      </div>

      <div class="fin-section">
        <h4>รายรับ</h4>
        ${frow('เงินเดือน', money(s.salary), 'pos')}
        ${frow('Passive income', money(passive), 'pos')}
        ${frow('รวมรายรับ', money(C.totalIncome(s)), 'pos').replace('fin-row', 'fin-row total')}
      </div>

      <div class="fin-section">
        <h4>รายจ่าย</h4>
        ${expHtml}
        ${frow('รวมรายจ่าย', money(totalExp), 'neg').replace('fin-row', 'fin-row total')}
      </div>

      <div class="fin-section">
        <h4>เป้าหมายอิสรภาพ (passive ≥ รายจ่าย)</h4>
        <div class="fin-row"><span class="lbl">${money(passive)} / ${money(totalExp)}</span><span class="val">${freedom}%</span></div>
        <div class="freedom-meter"><div class="freedom-fill" style="width:${freedom}%"></div></div>
      </div>

      <div class="fin-section">
        <h4>สินทรัพย์</h4>
        ${assetHtml}
      </div>

      <div class="fin-section">
        <h4>หนี้สิน</h4>
        ${liabHtml || '<div class="hint">ไม่มีหนี้</div>'}
      </div>

      ${lendFormHtml(state, p)}
    `;
    wireLendForm(state, p);
  }

  function frow(lbl, val, cls = '') {
    return `<div class="fin-row"><span class="lbl">${lbl}</span><span class="val ${cls}">${val}</span></div>`;
  }

  // ---------- lend form (ปล่อยกู้ระหว่างผู้เล่นได้ตลอดเวลา) ----------
  function lendFormHtml(state, me) {
    const others = Object.values(state.players).filter((p) => p.id !== me.id && !p.finished);
    if (others.length === 0) return '';
    const opts = others.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('');
    return `
      <div class="fin-section">
        <h4>ปล่อยกู้ให้ผู้เล่นอื่น</h4>
        <div class="modal-field"><label>ผู้กู้</label><select id="lend-target">${opts}</select></div>
        <div class="modal-field"><label>จำนวนเงิน (บาท)</label><input id="lend-amount" type="number" min="1000" step="1000" value="50000" /></div>
        <div class="modal-field"><label>ดอกเบี้ย/เดือน (บาท)</label><input id="lend-interest" type="number" min="0" step="100" value="2000" /></div>
        <button id="lend-btn" class="pixel-btn small primary">เสนอปล่อยกู้</button>
        <p class="hint">เงินสดของคุณ: ${money(me.sheet.cash)}</p>
      </div>`;
  }
  function wireLendForm(state, me) {
    const b = document.getElementById('lend-btn');
    if (!b) return;
    b.addEventListener('click', () => {
      const toId = document.getElementById('lend-target').value;
      const amount = +document.getElementById('lend-amount').value;
      const interest = +document.getElementById('lend-interest').value;
      if (!toId || amount <= 0) return;
      if (me.sheet.cash < amount) { alert('เงินสดของคุณไม่พอ'); return; }
      Game.requestOfferLoan(isNaN(+toId) ? toId : +toId, amount, interest);
      setAnnounce('ส่งข้อเสนอปล่อยกู้แล้ว...');
    });
  }

  // ---------- pending modal ----------
  function renderPending(state) {
    const myId = Game.getMyId();
    const me = state.players[myId];

    // 1) ชนะเกม
    if (state.winner) {
      const sig = 'win:' + state.winner;
      if (sig !== currentModalSig) { showModal(winNode(state)); currentModalSig = sig; }
      return;
    }
    // 2) มีข้อเสนอเงินกู้ถึงเรา
    if (state.loanOffer && state.loanOffer.toId == myId) {
      const o = state.loanOffer;
      const sig = 'loan:' + o.fromId + o.amount + o.interest;
      if (sig !== currentModalSig) { showModal(loanNode(o)); currentModalSig = sig; }
      return;
    }
    // 3) pending ต่าง ๆ
    const pd = state.pending;
    if (!pd) { hideModal(); return; }

    if (pd.kind === 'card') {
      const sig = 'card:' + pd.card.id + ':' + pd.forId;
      if (sig !== currentModalSig) {
        const forMe = String(pd.forId) === String(myId);
        let node;
        try { node = Cards.buildCard(pd, forMe, state, me); }
        catch (e) { console.error('buildCard error:', e); node = fallbackCardNode(pd, forMe, state); }
        showModal(node);
        currentModalSig = sig;
      }
    } else if (pd.kind === 'deal') {
      const sig = 'deal:' + pd.forId;
      if (sig !== currentModalSig) { showModal(dealNode(state, pd, pd.forId == myId)); currentModalSig = sig; }
    } else if (pd.kind === 'charity') {
      const sig = 'charity:' + pd.forId;
      if (sig !== currentModalSig) { showModal(charityNode(state, pd, pd.forId == myId)); currentModalSig = sig; }
    }
  }

  function showModal(node) {
    el.modalCard.innerHTML = '';
    el.modalCard.appendChild(node);
    el.modalRoot.classList.remove('hidden');
  }
  function hideModal() {
    if (currentModalSig !== null) { el.modalRoot.classList.add('hidden'); currentModalSig = null; }
  }

  function dealNode(state, pd, forMe) {
    const d = document.createElement('div');
    const who = state.players[pd.forId];
    d.innerHTML = `<span class="card-tag tag-life">ดีลผู้เล่น</span>
      <h3>เจรจากู้ยืมระหว่างผู้เล่น 🤝</h3>
      <p class="card-text">${forMe ? 'เปิดแผง "การเงิน" เพื่อปล่อยกู้ให้ผู้อื่น หรือรอข้อเสนอ จากนั้นกดดำเนินเกมต่อ' : `${esc(who ? who.name : 'ผู้เล่น')} อยู่ในช่วงเจรจาดีล — คุณสามารถเปิดแผงการเงินเพื่อยื่นข้อเสนอปล่อยกู้ได้`}</p>
      <div class="modal-actions"></div>`;
    const act = d.querySelector('.modal-actions');
    if (forMe) act.appendChild(Cards.btn('ดำเนินเกมต่อ', 'primary', () => Game.closeDeal()));
    return d;
  }

  function charityNode(state, pd, forMe) {
    const d = document.createElement('div');
    d.innerHTML = `<span class="card-tag tag-luck">การกุศล</span>
      <h3>ทำบุญการกุศล ❤️</h3>
      <p class="card-text">บริจาค 10% ของเงินสด เพื่อรับพรแห่งโชคลาภ (ตัวเลือกเสริม)</p>
      <div class="modal-actions"></div>`;
    const act = d.querySelector('.modal-actions');
    if (forMe) {
      act.appendChild(Cards.btn('บริจาค', 'primary', () => Game.resolveCharity(true)));
      act.appendChild(Cards.btn('ไม่บริจาค', '', () => Game.resolveCharity(false)));
    } else {
      const n = document.createElement('p'); n.className = 'hint'; n.textContent = 'ผู้เล่นกำลังตัดสินใจ...';
      act.appendChild(n);
    }
    return d;
  }

  // modal สำรอง (ใช้เมื่อ buildCard มีปัญหา) — ผู้เล่นจะได้ไม่ค้าง
  function fallbackCardNode(pd, forMe, state) {
    const d = document.createElement('div');
    const c = pd.card || {};
    d.innerHTML = `<span class="card-tag">${pd.deck || ''}</span>
      <h3>${esc(c.title || 'การ์ด')}</h3>
      <p class="card-text">${esc(c.text || '')}</p>
      <div class="modal-actions"></div>`;
    const act = d.querySelector('.modal-actions');
    if (forMe) {
      act.appendChild(Cards.btn('ตกลง/ซื้อ', 'primary', () => Game.requestCardChoice('buy')));
      act.appendChild(Cards.btn('ผ่าน', '', () => Game.requestCardChoice('skip')));
    } else {
      const who = state.players[pd.forId];
      const n = document.createElement('p'); n.className = 'hint';
      n.textContent = `${who ? who.name : 'ผู้เล่น'} กำลังตัดสินใจ...`;
      act.appendChild(n);
    }
    return d;
  }

  function loanNode(o) {
    const d = document.createElement('div');
    d.innerHTML = `<span class="card-tag tag-market">ข้อเสนอเงินกู้</span>
      <h3>มีคนเสนอปล่อยกู้ให้คุณ</h3>
      <p class="card-text"><b>${esc(o.fromName)}</b> เสนอให้กู้ <b>${money(o.amount)}</b> ดอกเบี้ย <b>${money(o.interest)}/เดือน</b></p>
      <div class="modal-actions"></div>`;
    const act = d.querySelector('.modal-actions');
    act.appendChild(Cards.btn('รับเงินกู้', 'primary', () => Game.requestLoanResponse(true, o)));
    act.appendChild(Cards.btn('ปฏิเสธ', '', () => Game.requestLoanResponse(false, o)));
    return d;
  }

  function winNode(state) {
    const w = state.players[state.winner];
    const d = document.createElement('div');
    d.innerHTML = `<h3 style="text-align:center">🏆 ${esc(w.name)} ชนะ!</h3>
      <p class="card-text" style="text-align:center">ถึงเป้าหมายอิสรภาพทางการเงินเป็นคนแรก<br>ขอแสดงความยินดี!</p>
      <div class="modal-actions"></div>`;
    d.querySelector('.modal-actions').appendChild(Cards.btn('กลับหน้าแรก', 'primary', () => location.reload()));
    return d;
  }

  return {
    init, money, showScreen, setAnnounce, addChat,
    renderLobby, renderCareerGrid, setCareerStatus, setLobbyStatus,
    renderReveal, renderPlayersPanel,
    renderGame, renderFinance, showModal, hideModal,
  };
})();
