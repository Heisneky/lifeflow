/* ============================================================
   cards.js — สร้าง modal การ์ด พร้อมปุ่มตัดสินใจ
   เรียกใช้โดย ui.js เมื่อ state.pending.kind === 'card'
   ============================================================ */

const Cards = (() => {
  const TAG = {
    opportunity: { cls: 'tag-opportunity', label: 'โอกาส' },
    expense:     { cls: 'tag-expense', label: 'ค่าใช้จ่ายพิเศษ' },
    market:      { cls: 'tag-market', label: 'ตลาด' },
    life:        { cls: 'tag-life', label: 'เหตุการณ์ชีวิต' },
    luck:        { cls: 'tag-luck', label: 'ลุ้นโชค' },
    bigdeal:     { cls: 'tag-bigdeal', label: 'ดีลใหญ่' },
  };

  function firstEffect(card) { return Array.isArray(card.effect) ? card.effect[0] : card.effect; }

  function modeOf(card) {
    const e = firstEffect(card);
    if (['realestate', 'business', 'bigdeal'].includes(e.action)) return 'invest';
    if (e.action === 'stock') return 'stock';
    if (e.action === 'expense') return 'expense';
    if (e.action === 'marketSell') return 'sell';
    return 'ack';
  }

  function row(lbl, val, cls = '') {
    return `<div class="fin-row"><span class="lbl">${lbl}</span><span class="val ${cls}">${val}</span></div>`;
  }

  /** สร้าง element การ์ดสำหรับผู้ที่ต้องตัดสินใจ (isForMe=true) หรือดูเฉย ๆ */
  function buildCard(pending, isForMe, state, myPlayer) {
    const { card, deck } = pending;
    const tag = TAG[deck] || { cls: '', label: deck };
    const root = document.createElement('div');
    const e = firstEffect(card);
    const mode = modeOf(card);

    let figures = '';
    if (mode === 'invest') {
      const down = e.downPayment != null ? e.downPayment : e.price;
      figures = `<div class="card-figures">
        ${row('ราคา', UI.money(e.price))}
        ${row('เงินดาวน์', UI.money(down), 'neg')}
        ${e.mortgage ? row('เงินกู้คงเหลือ', UI.money(e.mortgage)) : ''}
        ${row('กระแสเงินสด/เดือน', '+' + UI.money(e.cashflow || 0), 'pos')}
      </div>`;
    } else if (mode === 'stock') {
      figures = `<div class="card-figures">
        ${row('ราคา/หน่วย', UI.money(e.price))}
        ${row('ปันผล/หน่วย/เดือน', UI.money(e.dividend || 0), 'pos')}
      </div>`;
    } else if (mode === 'expense') {
      let amt = e.amount || 0;
      if (e.perChild && myPlayer) amt += e.perChild * myPlayer.sheet.children;
      figures = `<div class="card-figures">${row('ต้องจ่าย', UI.money(amt), 'neg')}</div>`;
    }

    root.innerHTML = `
      <span class="card-tag ${tag.cls}">${tag.label}</span>
      <h3>${card.title}</h3>
      <p class="card-text">${card.text || ''}</p>
      ${figures}
      <div class="modal-actions"></div>
    `;
    const actions = root.querySelector('.modal-actions');

    if (!isForMe) {
      const who = state.players[pending.forId];
      const note = document.createElement('p');
      note.className = 'hint';
      note.textContent = `${who ? who.name : 'ผู้เล่น'} กำลังตัดสินใจ...`;
      actions.appendChild(note);
      return root;
    }

    // ---- ปุ่มสำหรับผู้ตัดสินใจ ----
    if (mode === 'invest') {
      const down = e.downPayment != null ? e.downPayment : e.price;
      const buy = btn(`ซื้อ (จ่าย ${UI.money(down)})`, 'primary', () => Game.requestCardChoice('buy'));
      if (myPlayer.sheet.cash < down) { buy.disabled = true; buy.textContent = 'เงินสดไม่พอ'; }
      actions.appendChild(buy);
      actions.appendChild(btn('ผ่าน', '', () => Game.requestCardChoice('skip')));
    } else if (mode === 'stock') {
      const max = Math.max(0, Math.floor(myPlayer.sheet.cash / e.price));
      const field = document.createElement('div');
      field.className = 'modal-field';
      field.innerHTML = `<label>จำนวนหน่วย (ซื้อได้สูงสุด ${max})</label>
        <input id="stock-qty" type="number" min="1" max="${max}" value="${Math.min(max, 10) || 1}" />`;
      root.insertBefore(field, actions);
      const buy = btn('ซื้อ', 'primary', () => {
        const qty = parseInt(document.getElementById('stock-qty').value, 10) || 1;
        Game.requestCardChoice('buy', { qty });
      });
      if (max < 1) { buy.disabled = true; buy.textContent = 'เงินสดไม่พอ'; }
      actions.appendChild(buy);
      actions.appendChild(btn('ผ่าน', '', () => Game.requestCardChoice('skip')));
    } else if (mode === 'expense') {
      actions.appendChild(btn('จ่ายเงิน', 'primary', () => Game.requestCardChoice('buy')));
    } else if (mode === 'sell') {
      const matches = myPlayer.sheet.assets.filter((a) => matchAsset(a, e));
      if (matches.length === 0) {
        const p = document.createElement('p'); p.className = 'hint'; p.textContent = 'คุณไม่มีสินทรัพย์ที่ขายได้ในเหตุการณ์นี้';
        actions.appendChild(p);
        actions.appendChild(btn('ตกลง', 'primary', () => Game.requestCardChoice('skip')));
      } else {
        matches.forEach((a) => {
          const price = e.pricePerUnit ? (a.shares || 1) * e.pricePerUnit : Math.round(a.value * (e.multiplier || 1));
          actions.appendChild(btn(`ขาย "${a.name}" (+${UI.money(price)})`, 'primary', () => Game.requestCardChoice('buy', { assetUid: a.uid })));
        });
        actions.appendChild(btn('ไม่ขาย', '', () => Game.requestCardChoice('skip')));
      }
    } else {
      // ack (life / luck / cash-all / dividend / boost)
      actions.appendChild(btn('รับทราบ', 'primary', () => Game.requestCardChoice('buy')));
    }
    return root;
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

  function btn(label, cls, onClick) {
    const b = document.createElement('button');
    b.className = 'pixel-btn ' + cls;
    b.textContent = label;
    b.addEventListener('click', onClick);
    return b;
  }

  return { buildCard, btn };
})();
