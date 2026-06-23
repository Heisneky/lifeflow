/* ============================================================
   game.js — แกนหลักของเกม (Host เป็น authoritative)
   - Host: ถือ state จริง, ประมวลผล intent, ใช้ผลการ์ด, broadcast state
   - Player อื่น: รับ state มา render, ส่ง intent กลับไปหา host
   ============================================================ */

const Game = (() => {
  let DATA = { careers: [], board: null, cards: null };
  let myId = null;
  let isHost = false;

  /** state เกมทั้งหมด (host เป็นเจ้าของ; client อื่น clone มาจาก host) */
  let state = null;

  // -------------------- setup --------------------
  function setData(careers, board, cards) {
    DATA.careers = careers.careers || careers;
    DATA.board = board;
    DATA.cards = cards;
  }
  function setIdentity(id, host) { myId = id; isHost = host; }
  function getState() { return state; }
  function getMyId() { return myId; }
  function amIHost() { return isHost; }
  function careerById(id) { return DATA.careers.find((c) => c.id === id); }

  // -------------------- financial helpers --------------------
  function buildSheet(career) {
    const sheet = {
      careerId: career.id,
      salary: career.salary,
      expenses: { ...career.expenses },
      perChild: career.perChild,
      children: 0,
      liabilities: { ...career.liabilities },
      loans: [],     // หนี้ที่กู้จากผู้เล่นอื่น {fromId, fromName, amount, interest}
      lentOut: [],   // เงินที่ปล่อยกู้ {toId, toName, amount, interest}
      assets: [],
      cash: career.startCash,
    };
    // สินทรัพย์เริ่มต้น (นักลงทุน)
    if (career.startAssets) {
      career.startAssets.forEach((a, i) => {
        sheet.assets.push({ uid: `start_${career.id}_${i}`, ...a });
      });
    }
    return sheet;
  }

  function childExpense(s) { return s.perChild * s.children; }
  function loanInterestTotal(s) { return s.loans.reduce((t, l) => t + l.interest, 0); }
  function lentInterestTotal(s) { return s.lentOut.reduce((t, l) => t + l.interest, 0); }
  function expensesSum(s) { return Object.values(s.expenses).reduce((t, v) => t + v, 0); }

  function totalExpense(s) { return expensesSum(s) + childExpense(s) + loanInterestTotal(s); }
  function passiveIncome(s) {
    return s.assets.reduce((t, a) => t + (a.cashflow || 0), 0) + lentInterestTotal(s);
  }
  function totalIncome(s) { return s.salary + passiveIncome(s); }
  function monthlyCashflow(s) { return totalIncome(s) - totalExpense(s); }
  function canEnterLoop2(s) { return passiveIncome(s) >= totalExpense(s); }

  // expose computed สำหรับ UI
  const compute = { childExpense, loanInterestTotal, lentInterestTotal, expensesSum, totalExpense, passiveIncome, totalIncome, monthlyCashflow, canEnterLoop2 };

  // -------------------- start game (host) --------------------
  function hostStartGame(careerMode, lobbyPlayers, assignments) {
    // assignments: { playerId: careerId }  (โหมด choose) หรือ null (โหมด random)
    const careers = [...DATA.careers];
    const players = {};
    const turnOrder = [];

    let pool = shuffle([...careers]);
    lobbyPlayers.forEach((p) => {
      let career;
      if (careerMode === 'random' || !assignments || !assignments[p.id]) {
        career = pool.pop() || careers[Math.floor(Math.random() * careers.length)];
      } else {
        career = careerById(assignments[p.id]) || pool.pop();
      }
      players[p.id] = {
        id: p.id, name: p.name,
        careerId: career.id, color: career.color, image: career.image,
        pos: 0, loop: 1, skip: false, finished: false, bankrupt: false,
        sheet: buildSheet(career),
      };
      turnOrder.push(p.id);
    });

    state = {
      started: true, phase: 'reveal', // โชว์ผู้เล่น+อาชีพก่อน แล้ว host กดเริ่ม
      turnOrder, turnIndex: 0, activeId: turnOrder[0],
      players, pending: null, winner: null, lastDice: 0,
    };
    broadcast();
  }

  // host กดเริ่มเล่นจริงหลังหน้าโชว์อาชีพ
  function hostBeginPlay() {
    if (!isHost || !state) return;
    state.phase = 'turn-start';
    state.turnIndex = 0;
    state.activeId = state.turnOrder[0];
    broadcast();
    announceTurn();
  }

  function shuffle(a) {
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  // -------------------- broadcast / apply --------------------
  function broadcast() {
    if (isHost) Net.broadcastState(state);
    render();
  }
  function applyState(s) {
    state = s;
    render();
  }

  // -------------------- turn flow --------------------
  function activePlayer() { return state ? state.players[state.activeId] : null; }
  function isMyTurn() { return state && state.activeId === myId; }

  function announceTurn() {
    const p = activePlayer();
    if (!p) return;
    const msg = `ถึงตาของ ${p.name}`;
    if (isHost) Net.announce(msg);
    UI.setAnnounce(msg);
  }

  /** ผู้เล่นกดทอย — ถ้าเป็น host ทำเลย, ไม่ใช่ก็ส่ง intent */
  function requestRoll() {
    if (!isMyTurn()) return;
    if (isHost) hostDoRoll(myId);
    else Net.sendIntent('roll', {});
  }

  function hostDoRoll(playerId) {
    if (!isHost) return;
    if (state.activeId !== playerId) return;
    if (state.phase !== 'turn-start') return;
    const p = state.players[playerId];
    if (p.skip) { // พักรอบ
      p.skip = false;
      Log.add(`${p.name} พักรอบนี้ (งดเล่น 1 ตา)`, 'event');
      state.phase = 'turn-end';
      broadcast();
      setTimeout(() => hostEndTurn(playerId), 800);
      return;
    }
    const value = 1 + Math.floor(Math.random() * 6);
    state.lastDice = value;
    state.phase = 'rolling';
    // ให้ทุกคนเห็นลูกเต๋าเดียวกัน
    Net.broadcastEvent({ kind: 'dice', value, playerId });
    broadcast();
    if (window.Sound) window.Sound.play('dice');
    // ลูกเต๋า 3D เป็นแค่ภาพประกอบ — การเดินใช้ timer การันตี (ไม่ผูกกับ animation)
    try { Board.rollDice(value); } catch (e) { console.error('rollDice', e); }
    setTimeout(() => hostMove(playerId, value), 1200);
  }

  function hostMove(playerId, steps) {
    const p = state.players[playerId];
    const tiles = (p.loop === 1 ? DATA.board.loop1 : DATA.board.loop2).tiles;
    const len = tiles.length;

    // เดินทีละช่อง เก็บเงินเดือนเมื่อผ่าน payday/start
    for (let i = 0; i < steps; i++) {
      if (p.loop === 1) {
        p.pos = (p.pos + 1) % len;
        const t = tiles[p.pos];
        if ((t.type === 'payday' || t.type === 'start') && i < steps - 1) {
          grantPayday(p, true); // ผ่าน (ไม่ใช่ช่องที่หยุด) ก็ได้เงินเดือน
        }
      } else {
        // Loop2 เป็นเส้นตรง ไม่วน
        if (p.pos < len - 1) p.pos++;
      }
    }
    Log.add(`${p.name} ทอยได้ ${steps} → ช่อง "${tiles[p.pos].name}"`, 'info');
    broadcast();
    setTimeout(() => hostResolveTile(playerId), 600);
  }

  function grantPayday(p, passing) {
    const cf = monthlyCashflow(p.sheet);
    p.sheet.cash += cf;
    const label = passing ? 'ผ่านวันรับเงิน' : 'รับเงินเดือน';
    Log.add(`${p.name} ${label}: ${cf >= 0 ? '+' : ''}${UI.money(cf)} (cashflow/เดือน)`, cf >= 0 ? 'money-pos' : 'money-neg');
    if (window.Sound && cf > 0) window.Sound.play('money');
  }

  function hostResolveTile(playerId) {
    const p = state.players[playerId];
    const tiles = (p.loop === 1 ? DATA.board.loop1 : DATA.board.loop2).tiles;
    const tile = tiles[p.pos];
    state.phase = 'resolving';

    switch (tile.type) {
      case 'payday':
        grantPayday(p, false);
        return finishResolve(playerId);
      case 'start':
        grantPayday(p, false);
        return finishResolve(playerId);
      case 'rest':
        p.skip = true;
        Log.add(`${p.name} ต้องพักรอบถัดไป`, 'event');
        return finishResolve(playerId);
      case 'opportunity': return drawAndOffer(playerId, 'opportunity');
      case 'expense':     return drawAndOffer(playerId, 'expense');
      case 'market':      return drawAndOffer(playerId, 'market');
      case 'life':        return drawAndOffer(playerId, 'life');
      case 'luck':        return drawAndOffer(playerId, 'luck');
      case 'bigdeal':     return drawAndOffer(playerId, 'bigdeal');
      case 'deal':
        // เปิดโอกาสปล่อยกู้/ดีลระหว่างผู้เล่น
        state.pending = { kind: 'deal', forId: playerId };
        Log.add(`${p.name} ถึงช่องดีลผู้เล่น — เสนอกู้ยืมกันได้`, 'event');
        broadcast();
        return;
      case 'charity':
        state.pending = { kind: 'charity', forId: playerId };
        broadcast();
        return;
      case 'goal':
        return hostWin(playerId);
      default:
        return finishResolve(playerId);
    }
  }

  function drawCard(deck) {
    const arr = DATA.cards[deck];
    return arr[Math.floor(Math.random() * arr.length)];
  }

  function drawAndOffer(playerId, deck) {
    const card = drawCard(deck);
    state.pending = { kind: 'card', deck, card, forId: playerId };
    const p = state.players[playerId];
    Log.add(`${p.name} เปิดการ์ด${deckThai(deck)}: ${card.title}`, 'event');
    if (isHost) Net.announce(`${p.name} เปิดการ์ด: ${card.title}`);
    broadcast();
  }

  function deckThai(d) {
    return ({ opportunity: 'โอกาส', expense: 'ค่าใช้จ่าย', market: 'ตลาด', life: 'เหตุการณ์ชีวิต', luck: 'ลุ้นโชค', bigdeal: 'ดีลใหญ่' })[d] || d;
  }

  // -------------------- card decisions --------------------
  /** active player ตัดสินใจ: choice='buy'|'skip'|'sell'|'ok', data={qty, assetUid} */
  function requestCardChoice(choice, data = {}) {
    if (!state.pending || state.pending.forId !== myId) return;
    if (isHost) hostResolveCard(myId, choice, data);
    else Net.sendIntent('cardChoice', { choice, data });
  }

  function hostResolveCard(playerId, choice, data) {
    if (!isHost || !state.pending || state.pending.forId !== playerId) return;
    const { deck, card } = state.pending;
    const p = state.players[playerId];
    const eff = card.effect;
    const effects = Array.isArray(eff) ? eff : [eff];

    if (choice === 'skip') {
      Log.add(`${p.name} ขอผ่านการ์ดนี้`, 'info');
      return clearPendingAndEnd(playerId);
    }

    effects.forEach((e) => applyEffect(p, e, choice, data, card));
    recalcLog(p);
    clearPendingAndEnd(playerId);
  }

  function applyEffect(p, e, choice, data, card) {
    const s = p.sheet;
    switch (e.action) {
      case 'realestate':
      case 'business':
      case 'bigdeal': {
        const sub = e.subtype || (e.action === 'business' ? 'business' : 'realestate');
        const down = e.downPayment != null ? e.downPayment : e.price;
        s.cash -= down;
        s.assets.push({
          uid: uid(), name: e.name, type: e.action === 'bigdeal' ? sub : e.action,
          value: e.price, cashflow: e.cashflow || 0, mortgage: e.mortgage || 0, downPayment: down,
        });
        Log.add(`${p.name} ซื้อ "${e.name}" จ่ายดาวน์ ${UI.money(down)} (+cashflow ${UI.money(e.cashflow || 0)}/เดือน)`, 'money-neg');
        if (window.Sound) window.Sound.play('money');
        break;
      }
      case 'stock': {
        const qty = Math.max(1, parseInt(data.qty || 1, 10));
        const cost = qty * e.price;
        s.cash -= cost;
        s.assets.push({
          uid: uid(), name: card.title, type: 'stock', symbol: e.symbol,
          shares: qty, pricePerShare: e.price, value: cost,
          cashflow: Math.round((e.dividend || 0) * qty),
        });
        Log.add(`${p.name} ซื้อ ${e.symbol} ${qty} หน่วย รวม ${UI.money(cost)}`, 'money-neg');
        if (window.Sound) window.Sound.play('money');
        break;
      }
      case 'expense': {
        let amt = e.amount || 0;
        if (e.perChild) amt += e.perChild * s.children;
        if (e.requireChild && s.children === 0) {
          Log.add(`${p.name} ยังไม่มีบุตร — ไม่ต้องจ่าย`, 'info');
          break;
        }
        s.cash -= amt;
        Log.add(`${p.name} จ่ายค่าใช้จ่าย ${UI.money(amt)}`, 'money-neg');
        break;
      }
      case 'cash': {
        if (e.applyTo === 'all') {
          Object.values(state.players).forEach((pl) => {
            pl.sheet.cash += e.amount;
            Log.add(`${pl.name} ${e.amount >= 0 ? 'ได้รับ' : 'เสีย'} ${UI.money(Math.abs(e.amount))}`, e.amount >= 0 ? 'money-pos' : 'money-neg');
          });
        } else {
          s.cash += e.amount;
          Log.add(`${p.name} ${e.amount >= 0 ? 'ได้รับ' : 'เสีย'} ${UI.money(Math.abs(e.amount))}`, e.amount >= 0 ? 'money-pos' : 'money-neg');
          if (window.Sound && e.amount > 0) window.Sound.play('money');
        }
        break;
      }
      case 'salary':
        s.salary += e.delta;
        Log.add(`${p.name} เงินเดือน ${e.delta >= 0 ? 'เพิ่ม' : 'ลด'} ${UI.money(Math.abs(e.delta))}`, e.delta >= 0 ? 'money-pos' : 'money-neg');
        break;
      case 'child':
        s.children += e.delta;
        Log.add(`${p.name} มีบุตรเพิ่ม ${e.delta} คน (รวม ${s.children})`, 'event');
        break;
      case 'expenseLine':
        s.expenses[e.key] = (s.expenses[e.key] || 0) + e.delta;
        Log.add(`${p.name} ค่าใช้จ่าย(${e.key}) ${e.delta >= 0 ? '+' : ''}${UI.money(e.delta)}/เดือน`, 'info');
        break;
      case 'marketSell': {
        // ขายสินทรัพย์ที่ตรงเงื่อนไข (active player เลือก uid ผ่าน data.assetUid หรือขายทั้งหมด)
        const targets = s.assets.filter((a) => matchAsset(a, e));
        if (targets.length === 0) { Log.add(`${p.name} ไม่มีสินทรัพย์ที่ตรงเงื่อนไขขาย`, 'info'); break; }
        const toSell = data.assetUid ? targets.filter((a) => a.uid === data.assetUid) : targets;
        toSell.forEach((a) => {
          const price = e.pricePerUnit
            ? (a.shares || 1) * e.pricePerUnit
            : Math.round(a.value * (e.multiplier || 1));
          s.cash += price;
          s.assets = s.assets.filter((x) => x.uid !== a.uid);
          Log.add(`${p.name} ขาย "${a.name}" ได้ ${UI.money(price)}`, 'money-pos');
          if (window.Sound) window.Sound.play('money');
        });
        break;
      }
      case 'dividendBonus': {
        Object.values(state.players).forEach((pl) => {
          const shares = pl.sheet.assets.filter((a) => a.type === 'stock').reduce((t, a) => t + (a.shares || 0), 0);
          if (shares > 0) {
            const bonus = Math.round(shares * e.perShare);
            pl.sheet.cash += bonus;
            Log.add(`${pl.name} รับปันผลพิเศษ ${UI.money(bonus)}`, 'money-pos');
          }
        });
        break;
      }
      case 'cashflowBoost': {
        Object.values(state.players).forEach((pl) => {
          pl.sheet.assets.forEach((a) => { if (a.type === 'realestate') a.cashflow += e.perAsset; });
        });
        Log.add(`ค่าเช่าตลาดปรับขึ้น (+${UI.money(e.perAsset)}/อสังหา ทุกคน)`, 'event');
        break;
      }
      default: break;
    }
  }

  function matchAsset(a, e) {
    if (e.assetType === 'realestate' && a.type !== 'realestate') return false;
    if (e.assetType === 'stock' && a.type !== 'stock') return false;
    if (e.assetType === 'business' && a.type !== 'business') return false;
    if (e.match) {
      if (a.symbol && a.symbol === e.match) return true;
      if (a.name && a.name.includes(e.match)) return true;
      return false;
    }
    return true;
  }

  function recalcLog(p) {
    // ตรวจว่าเข้า Loop2 ได้ไหม
    if (p.loop === 1 && canEnterLoop2(p.sheet)) {
      Log.add(`🎉 ${p.name} มี passive income มากกว่ารายจ่ายแล้ว! พร้อมเข้าสู่ "เส้นทางอิสระ"`, 'event');
      if (isHost) Net.announce(`${p.name} ปลดล็อกเส้นทางอิสระแล้ว!`);
    }
  }

  function clearPendingAndEnd(playerId) {
    state.pending = null;
    broadcast();
    setTimeout(() => maybeEnterLoop2(playerId), 300);
  }

  function maybeEnterLoop2(playerId) {
    const p = state.players[playerId];
    if (p.loop === 1 && canEnterLoop2(p.sheet)) {
      // ย้ายเข้า Loop2 อัตโนมัติเมื่อกลับมาถึงจุดเริ่มต้น หรือทันที — ที่นี่เลือก: ทันทีเมื่อปลดล็อก
      p.loop = 2; p.pos = 0;
      Log.add(`${p.name} ก้าวเข้าสู่กระดาน "เส้นทางอิสระ" แล้ว!`, 'event');
    }
    finishResolve(playerId);
  }

  function finishResolve(playerId) {
    state.phase = 'turn-end';
    broadcast();
  }

  // -------------------- deal / loan ระหว่างผู้เล่น --------------------
  /** ผู้เล่นเสนอปล่อยกู้ให้คนอื่น: lender -> borrower */
  function requestOfferLoan(toId, amount, interest) {
    Net.sendIntent('offerLoan', { toId, amount: +amount, interest: +interest });
    // host จะจัดการ และตั้ง pending ฝั่งผู้กู้
  }
  function requestLoanResponse(accept, offer) {
    Net.sendIntent('loanResponse', { accept, offer });
  }

  function hostHandleOfferLoan(fromId, data) {
    const lender = state.players[fromId];
    const borrower = state.players[data.toId];
    if (!lender || !borrower) return;
    if (lender.sheet.cash < data.amount) {
      Log.add(`${lender.name} มีเงินสดไม่พอปล่อยกู้`, 'info');
      return broadcast();
    }
    state.loanOffer = { fromId, fromName: lender.name, toId: data.toId, toName: borrower.name, amount: data.amount, interest: data.interest };
    Log.add(`${lender.name} เสนอปล่อยกู้ ${UI.money(data.amount)} ให้ ${borrower.name} (ดอกเบี้ย ${UI.money(data.interest)}/เดือน)`, 'event');
    broadcast();
  }

  function hostHandleLoanResponse(fromId, data) {
    const offer = state.loanOffer;
    if (!offer || offer.toId !== fromId) return;
    if (data.accept) {
      const lender = state.players[offer.fromId];
      const borrower = state.players[offer.toId];
      lender.sheet.cash -= offer.amount;
      borrower.sheet.cash += offer.amount;
      lender.sheet.lentOut.push({ toId: offer.toId, toName: offer.toName, amount: offer.amount, interest: offer.interest });
      borrower.sheet.loans.push({ fromId: offer.fromId, fromName: offer.fromName, amount: offer.amount, interest: offer.interest });
      Log.add(`${borrower.name} รับเงินกู้ ${UI.money(offer.amount)} จาก ${lender.name}`, 'money-pos');
      if (window.Sound) window.Sound.play('money');
    } else {
      Log.add(`${offer.toName} ปฏิเสธข้อเสนอกู้ยืม`, 'info');
    }
    state.loanOffer = null;
    broadcast();
  }

  function closeDeal() {
    if (!state.pending || state.pending.kind !== 'deal') { if (isHost) {} }
    if (isHost) {
      state.pending = null;
      broadcast();
      setTimeout(() => finishResolve(state.activeId), 100);
    } else {
      Net.sendIntent('closeDeal', {});
    }
  }

  function resolveCharity(donate) {
    if (isHost) {
      const p = activePlayer();
      if (donate) {
        const amt = Math.round(p.sheet.cash * 0.1);
        p.sheet.cash -= amt;
        p.charityBoost = 2; // (ออปชัน) ทอย 2 ลูกในตาถัดไป — ไว้ต่อยอด
        Log.add(`${p.name} บริจาคการกุศล ${UI.money(amt)} ❤️`, 'money-neg');
      }
      state.pending = null;
      broadcast();
      setTimeout(() => finishResolve(state.activeId), 100);
    } else {
      Net.sendIntent('charity', { donate });
    }
  }

  // -------------------- end turn / win --------------------
  function requestEndTurn() {
    if (!isMyTurn()) return;
    if (state.phase !== 'turn-end' && state.phase !== 'turn-start') return;
    if (isHost) hostEndTurn(myId);
    else Net.sendIntent('endTurn', {});
  }

  function hostEndTurn(playerId) {
    if (!isHost) return;
    if (state.activeId !== playerId) return;
    if (state.pending) return; // ยังมีเรื่องค้าง
    // เลื่อนเทิร์น
    let idx = state.turnIndex;
    const n = state.turnOrder.length;
    for (let k = 0; k < n; k++) {
      idx = (idx + 1) % n;
      const nextId = state.turnOrder[idx];
      if (!state.players[nextId].finished) break;
    }
    state.turnIndex = idx;
    state.activeId = state.turnOrder[idx];
    state.phase = 'turn-start';
    broadcast();
    announceTurn();
  }

  function hostWin(playerId) {
    const p = state.players[playerId];
    p.finished = true;
    state.winner = playerId;
    state.phase = 'ended';
    Log.add(`🏆 ${p.name} ถึงเป้าหมายอิสรภาพทางการเงินเป็นคนแรก — ชนะเกม!`, 'event');
    if (isHost) Net.announce(`🏆 ${p.name} ชนะเกม! ถึงอิสรภาพทางการเงินแล้ว`);
    broadcast();
  }

  function uid() { return 'a' + Math.random().toString(36).slice(2, 9); }

  // -------------------- host: รับ intent จาก player --------------------
  function bindHostIntents() {
    Net.on('intent', (msg) => {
      if (!isHost) return;
      const { fromId, action, data } = msg;
      switch (action) {
        case 'roll':         return hostDoRoll(fromId);
        case 'cardChoice':   return hostResolveCard(fromId, data.choice, data.data || {});
        case 'endTurn':      return hostEndTurn(fromId);
        case 'offerLoan':    return hostHandleOfferLoan(fromId, data);
        case 'loanResponse': return hostHandleLoanResponse(fromId, data);
        case 'closeDeal':    return (state.pending = null, broadcast(), finishResolve(state.activeId));
        case 'charity':      return hostResolveCharityIntent(fromId, data);
        default: break;
      }
    });
  }
  function hostResolveCharityIntent(fromId, data) {
    if (state.activeId !== fromId) return;
    resolveCharity(data.donate);
  }

  // -------------------- client: รับ state/event --------------------
  function bindClientEvents() {
    Net.on('state', (msg) => { applyState(msg.state); });
    Net.on('event', (msg) => {
      const ev = msg.event;
      if (ev.kind === 'dice') {
        if (window.Sound) window.Sound.play('dice');
        Board.rollDice(ev.value, () => {});
      }
    });
  }

  function render() {
    // หมายเหตุ: โมดูลประกาศด้วย const จึงไม่อยู่บน window — ต้องอ้างชื่อตรง ๆ
    try { if (typeof UI !== 'undefined') UI.renderGame(state); } catch (e) { console.error('UI.renderGame error:', e); }
    try { if (typeof Board !== 'undefined' && state) Board.updatePlayers(state); } catch (e) { console.error('Board.updatePlayers error:', e); }
  }

  return {
    setData, setIdentity, getState, getMyId, amIHost, careerById,
    hostStartGame, hostBeginPlay, applyState, getCareers: () => DATA.careers, getBoard: () => DATA.board,
    compute, buildSheet,
    requestRoll, requestEndTurn, requestCardChoice,
    requestOfferLoan, requestLoanResponse, closeDeal, resolveCharity,
    bindHostIntents, bindClientEvents,
    isMyTurn, activePlayer,
  };
})();
