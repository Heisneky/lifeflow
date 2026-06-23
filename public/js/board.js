/* ============================================================
   board.js — กระดาน 3D (Three.js r128)
   - วงเวียนชีวิต (24 ช่อง วงนอก) + เส้นทางอิสระ (วงใน)
   - กล้อง: Middle = หมุน, Scroll = ซูม, Left drag = pan
   - ตัวละคร = PNG billboard sprite (มี fallback ถ้าไม่มีรูป)
   - ลูกเต๋า 3D หมุน animation
   ============================================================ */

const Board = (() => {
  let scene, camera, renderer, raf;
  let boardData = null;
  const tileMeshes = { loop1: [], loop2: [] };
  const tileWorld = { loop1: [], loop2: [] };
  const playerSprites = {};   // playerId -> THREE.Sprite
  const textureCache = {};

  // กล้อง orbit (ค่าเริ่มต้น = มุมมองแบบ ref: มองจากด้านหน้า เอียงลงเล็กน้อย)
  const cam = { theta: 0.12, phi: 0.62, radius: 24, target: new THREE.Vector3(0, 0, 0) };
  const drag = { mode: null, x: 0, y: 0 };

  const TYPE_COLOR = {
    start: 0xf4c542, payday: 0x2ecc71, opportunity: 0x4caf50, expense: 0xe74c3c,
    market: 0x3aa0ff, life: 0x8e6fd6, deal: 0xf39c12, luck: 0xf4c542, rest: 0x95a5a6,
    bigdeal: 0xc0392b, charity: 0xe84393, goal: 0xffd700,
  };

  function init(canvas, data) {
    boardData = data;
    scene = new THREE.Scene();
    // canvas โปร่งใส — ปล่อยให้พื้นหลังโต๊ะ/เมือง (CSS) ทะลุขึ้นมา

    camera = new THREE.PerspectiveCamera(50, canvas.clientWidth / canvas.clientHeight, 0.1, 200);
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    renderer.setClearColor(0x000000, 0);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    resize();

    // แสง (ลดความสว่างลงให้ตัวหนังสืออ่านง่าย)
    scene.add(new THREE.AmbientLight(0xffffff, 0.72));
    const dir = new THREE.DirectionalLight(0xfff4e0, 0.5);
    dir.position.set(10, 24, 14);
    scene.add(dir);

    // ฐานกระดาน (สี่เหลี่ยมสีกรมท่า) + ขอบไม้ — ให้ดูเหมือนกระดานวางบนโต๊ะ
    const wood = new THREE.Mesh(
      new THREE.PlaneGeometry(25, 25),
      new THREE.MeshStandardMaterial({ color: 0x6b4a2f, roughness: 1 })
    );
    wood.rotation.x = -Math.PI / 2; wood.position.y = -0.5; scene.add(wood);

    const base = new THREE.Mesh(
      new THREE.BoxGeometry(22, 0.4, 22),
      new THREE.MeshStandardMaterial({ color: 0x16213e, roughness: 0.9 })
    );
    base.position.y = -0.3; scene.add(base);

    buildCenterLabel();
    buildLoop(boardData.loop1, 'loop1', boardData.loop1.radius || 9, 0.0);
    buildLoop(boardData.loop2, 'loop2', 4.6, 0.35);

    bindControls(canvas);
    updateCamera();
    animate();
    window.addEventListener('resize', resize);
  }

  function buildLoop(loop, key, radius, yLift) {
    const tiles = loop.tiles;
    const n = tiles.length;
    const square = (key === 'loop1');  // วงนอก = สี่เหลี่ยม (Monopoly), วงใน = วงกลม

    // ฐานรองใต้แทร็กให้ดูเชื่อมต่อกัน
    if (square) {
      const fr = new THREE.Mesh(
        new THREE.BoxGeometry(radius * 2 + 2.6, 0.15, radius * 2 + 2.6),
        new THREE.MeshStandardMaterial({ color: 0x0f1830, roughness: 1 })
      );
      fr.position.y = yLift - 0.12; scene.add(fr);
    } else {
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(radius - 1.0, radius + 1.0, 80),
        new THREE.MeshStandardMaterial({ color: 0x0f1830, roughness: 1 })
      );
      ring.rotation.x = -Math.PI / 2; ring.position.y = yLift - 0.12; scene.add(ring);
    }

    const perTile = square ? (radius * 8) / n : 2 * radius * Math.sin(Math.PI / n);
    const tileW = perTile * 0.9;
    const tileD = square ? perTile * 0.9 : (key === 'loop2' ? 1.4 : 1.9);

    tiles.forEach((t, i) => {
      let x, z, rotY;
      if (square) {
        const p = squarePos(i / n, radius);
        x = p.x; z = p.z; rotY = p.rot;
      } else {
        const a = (i / n) * Math.PI * 2 - Math.PI / 2;
        x = Math.cos(a) * radius; z = Math.sin(a) * radius; rotY = Math.PI / 2 - a;
      }
      const color = TYPE_COLOR[t.type] || 0x888888;
      const isGoal = t.type === 'goal';
      const h = isGoal ? 0.8 : 0.22;

      const geo = new THREE.BoxGeometry(tileW, h, tileD);
      const top = new THREE.MeshStandardMaterial({ map: makeTileTopTexture(t, color), roughness: 0.6 });
      const side = new THREE.MeshStandardMaterial({ color: darken(color, 0.55), roughness: 0.8 });
      const mesh = new THREE.Mesh(geo, [side, side, top, side, side, side]); // px,nx,py(top),ny,pz,nz
      mesh.position.set(x, yLift + h / 2 - 0.1, z);
      mesh.rotation.y = rotY;
      if (isGoal) top.emissive = new THREE.Color(0x6b5200);
      scene.add(mesh);
      tileMeshes[key].push(mesh);
      tileWorld[key].push(new THREE.Vector3(x, yLift + h - 0.1, z));

      // ป้ายชื่อแบบลอย หันหน้าหากล้องเสมอ → อ่านง่าย
      const fl = makeFloatingLabel(t.name, color);
      fl.position.set(x, yLift + (isGoal ? 1.7 : 0.95), z);
      scene.add(fl);
    });
  }

  // ป้ายลอย (billboard sprite) — พื้นเข้ม ตัวอักษรขาว
  function makeFloatingLabel(text, color) {
    const c = document.createElement('canvas'); c.width = 256; c.height = 80;
    const ctx = c.getContext('2d');
    roundRect(ctx, 4, 4, 248, 72, 16); ctx.fillStyle = 'rgba(10,8,22,0.86)'; ctx.fill();
    roundRect(ctx, 4, 4, 248, 72, 16);
    ctx.lineWidth = 5; ctx.strokeStyle = '#' + color.toString(16).padStart(6, '0'); ctx.stroke();
    ctx.fillStyle = '#fff'; ctx.font = '800 34px Sarabun, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(text, 128, 42, 230);
    const tex = new THREE.CanvasTexture(c); tex.anisotropy = 4;
    const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: true }));
    spr.scale.set(2.6, 0.8, 1);
    return spr;
  }

  // ตำแหน่งช่องบนเส้นรอบรูปสี่เหลี่ยม (t ใน [0,1)) — เริ่มมุมล่างซ้าย วนตามเข็ม
  function squarePos(t, R) {
    const s = (t * 4) % 4;
    if (s < 1)      return { x: -R + s * 2 * R,        z: -R,                  rot: 0 };
    else if (s < 2) return { x: R,                     z: -R + (s - 1) * 2 * R, rot: Math.PI / 2 };
    else if (s < 3) return { x: R - (s - 2) * 2 * R,   z: R,                   rot: 0 };
    else            return { x: -R,                    z: R - (s - 3) * 2 * R,  rot: Math.PI / 2 };
  }

  // วาดป้ายไอคอน+ชื่อ ลงบนผิวบนของช่องโดยตรง (เหมือนกระดานจริง) — เน้นอ่านง่าย
  function makeTileTopTexture(t, color) {
    const c = document.createElement('canvas'); c.width = 256; c.height = 256;
    const ctx = c.getContext('2d');
    const hex = '#' + color.toString(16).padStart(6, '0');
    // พื้นช่อง (ชื่อไปแสดงบนป้ายลอยแล้ว เหลือไอคอนใหญ่ ๆ บนช่อง)
    ctx.fillStyle = hex; ctx.fillRect(0, 0, 256, 256);
    ctx.strokeStyle = 'rgba(0,0,0,0.45)'; ctx.lineWidth = 16; ctx.strokeRect(8, 8, 240, 240);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = '150px serif';
    ctx.fillText(t.icon || '•', 128, 138);
    const tex = new THREE.CanvasTexture(c);
    tex.anisotropy = 4;
    return tex;
  }

  function darken(hex, f) {
    const r = Math.round((hex >> 16 & 255) * f);
    const g = Math.round((hex >> 8 & 255) * f);
    const b = Math.round((hex & 255) * f);
    return (r << 16) | (g << 8) | b;
  }

  function buildCenterLabel() {
    const c = document.createElement('canvas'); c.width = 512; c.height = 512;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#16213e'; ctx.beginPath(); ctx.arc(256, 256, 250, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#f4c542'; ctx.lineWidth = 12; ctx.beginPath(); ctx.arc(256, 256, 244, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = '#ffffff'; ctx.font = '800 70px Sarabun, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('วงเวียน', 256, 210);
    ctx.fillText('ชีวิต', 256, 295);
    const tex = new THREE.CanvasTexture(c);
    const top = new THREE.MeshStandardMaterial({ map: tex });
    const side = new THREE.MeshStandardMaterial({ color: 0x0f1830 });
    const disk = new THREE.Mesh(new THREE.CylinderGeometry(3, 3, 0.25, 64), [side, top, side]);
    disk.position.y = -0.05;
    scene.add(disk);
  }

  function makeLabelSprite(text, color) {
    const c = document.createElement('canvas');
    c.width = 256; c.height = 64;
    const ctx = c.getContext('2d');
    ctx.fillStyle = 'rgba(12,8,24,0.82)';
    roundRect(ctx, 2, 2, 252, 60, 10); ctx.fill();
    ctx.strokeStyle = '#' + color.toString(16).padStart(6, '0');
    ctx.lineWidth = 3; roundRect(ctx, 2, 2, 252, 60, 10); ctx.stroke();
    ctx.fillStyle = '#f4f0ff';
    ctx.font = '600 26px Sarabun, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(text, 128, 34, 240);
    const tex = new THREE.CanvasTexture(c);
    const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false }));
    return spr;
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  // ---------- player sprites ----------
  function getPlayerTexture(p) {
    if (textureCache[p.id]) return textureCache[p.id];
    // fallback: วงกลมสีพร้อมอักษรย่อ
    const c = document.createElement('canvas');
    c.width = 128; c.height = 128;
    const ctx = c.getContext('2d');
    ctx.fillStyle = p.color || '#fff';
    ctx.beginPath(); ctx.arc(64, 64, 56, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#0c0818'; ctx.lineWidth = 6; ctx.stroke();
    ctx.fillStyle = '#fff'; ctx.font = 'bold 56px Sarabun'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText((p.name || '?').slice(0, 1), 64, 68);
    const tex = new THREE.CanvasTexture(c);
    textureCache[p.id] = tex;

    // พยายามโหลด PNG จริงทับ ถ้ามี
    if (p.image) {
      const loader = new THREE.TextureLoader();
      loader.load(p.image, (real) => {
        real.magFilter = THREE.NearestFilter; // pixel art คมชัด
        if (playerSprites[p.id]) {
          playerSprites[p.id].material.map = real;
          playerSprites[p.id].material.needsUpdate = true;
        }
        textureCache[p.id] = real;
      }, undefined, () => { /* ใช้ fallback ต่อไป */ });
    }
    return tex;
  }

  function ensureSprite(p) {
    if (playerSprites[p.id]) return playerSprites[p.id];
    const tex = getPlayerTexture(p);
    const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true }));
    spr.scale.set(1.5, 1.5, 1);
    scene.add(spr);
    playerSprites[p.id] = spr;
    return spr;
  }

  function updatePlayers(state) {
    if (!state || !scene) return;
    // นับผู้เล่นต่อช่อง เพื่อกระจายไม่ให้ทับ
    const occ = {};
    Object.values(state.players).forEach((p) => {
      const key = p.loop === 1 ? 'loop1' : 'loop2';
      const wpArr = tileWorld[key];
      if (!wpArr[p.pos]) return;
      const slot = (occ[`${key}_${p.pos}`] = (occ[`${key}_${p.pos}`] || 0));
      occ[`${key}_${p.pos}`]++;
      const base = wpArr[p.pos];
      const angle = slot * 1.4;
      const off = slot === 0 ? 0 : 0.45;
      const spr = ensureSprite(p);
      const tx = base.x + Math.cos(angle) * off;
      const tz = base.z + Math.sin(angle) * off;
      // เคลื่อนนุ่ม ๆ
      spr.userData.target = new THREE.Vector3(tx, base.y + 0.9, tz);
      if (!spr.userData.cur) spr.userData.cur = spr.userData.target.clone();
      // ไฮไลต์ผู้เล่นที่ถึงตา
      const active = state.activeId === p.id;
      spr.scale.set(active ? 1.8 : 1.5, active ? 1.8 : 1.5, 1);
    });
    // ลบ sprite ผู้เล่นที่ออกไป
    Object.keys(playerSprites).forEach((id) => {
      if (!state.players[id]) { scene.remove(playerSprites[id]); delete playerSprites[id]; }
    });
  }

  // ---------- camera controls ----------
  function bindControls(canvas) {
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('mousedown', (e) => {
      if (e.button === 1) drag.mode = 'rotate';     // กลาง = หมุน
      else if (e.button === 0) drag.mode = 'pan';    // ซ้าย = pan
      drag.x = e.clientX; drag.y = e.clientY;
      e.preventDefault();
    });
    window.addEventListener('mouseup', () => { drag.mode = null; });
    window.addEventListener('mousemove', (e) => {
      if (!drag.mode) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      drag.x = e.clientX; drag.y = e.clientY;
      if (drag.mode === 'rotate') {
        cam.theta -= dx * 0.008;
        cam.phi = Math.max(0.15, Math.min(Math.PI / 2 - 0.05, cam.phi - dy * 0.006));
      } else if (drag.mode === 'pan') {
        const panSpeed = cam.radius * 0.0016;
        const right = new THREE.Vector3(Math.cos(cam.theta), 0, -Math.sin(cam.theta));
        const fwd = new THREE.Vector3(Math.sin(cam.theta), 0, Math.cos(cam.theta));
        cam.target.addScaledVector(right, -dx * panSpeed);
        cam.target.addScaledVector(fwd, -dy * panSpeed);
      }
      updateCamera();
    });
    canvas.addEventListener('wheel', (e) => {
      cam.radius = Math.max(8, Math.min(55, cam.radius + e.deltaY * 0.02));
      updateCamera();
      e.preventDefault();
    }, { passive: false });

    // รองรับสัมผัส (มือถือ): ลากนิ้วเดียว = หมุน
    canvas.addEventListener('touchstart', (e) => { drag.mode = 'rotate'; drag.x = e.touches[0].clientX; drag.y = e.touches[0].clientY; });
    canvas.addEventListener('touchmove', (e) => {
      const t = e.touches[0]; const dx = t.clientX - drag.x, dy = t.clientY - drag.y;
      drag.x = t.clientX; drag.y = t.clientY;
      cam.theta -= dx * 0.008; cam.phi = Math.max(0.15, Math.min(Math.PI / 2 - 0.05, cam.phi - dy * 0.006));
      updateCamera(); e.preventDefault();
    }, { passive: false });
    canvas.addEventListener('touchend', () => { drag.mode = null; });
  }

  function updateCamera() {
    const r = cam.radius;
    const x = cam.target.x + r * Math.sin(cam.phi) * Math.sin(cam.theta);
    const y = cam.target.y + r * Math.cos(cam.phi);
    const z = cam.target.z + r * Math.sin(cam.phi) * Math.cos(cam.theta);
    camera.position.set(x, y, z);
    camera.lookAt(cam.target);
  }

  function resize() {
    const canvas = renderer.domElement;
    const w = canvas.clientWidth || window.innerWidth;
    const h = canvas.clientHeight || window.innerHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }

  function animate() {
    raf = requestAnimationFrame(animate);
    try {
      Object.values(playerSprites).forEach((spr) => {
        if (spr.userData.target && spr.userData.cur) {
          spr.userData.cur.lerp(spr.userData.target, 0.18);
          spr.position.copy(spr.userData.cur);
        }
      });
      if (diceCube) spinDice();
      renderer.render(scene, camera);
    } catch (e) { /* อย่าให้ loop ตาย */ }
  }

  // ---------- ลูกเต๋า 3D ----------
  let diceScene, diceCam, diceRenderer, diceCube, diceAnim = null;
  const DICE_EULER = {
    1: [0, 0, 0], 6: [Math.PI, 0, 0],
    2: [0, 0, Math.PI / 2], 5: [0, 0, -Math.PI / 2],
    3: [-Math.PI / 2, 0, 0], 4: [Math.PI / 2, 0, 0],
  };

  function pipTexture(n) {
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fdfdf5'; ctx.fillRect(0, 0, 128, 128);
    ctx.strokeStyle = '#0c0818'; ctx.lineWidth = 8; ctx.strokeRect(4, 4, 120, 120);
    ctx.fillStyle = '#0c0818';
    const P = 26, M = 64, E = 102;
    const layouts = {
      1: [[M, M]], 2: [[P, P], [E, E]], 3: [[P, P], [M, M], [E, E]],
      4: [[P, P], [E, P], [P, E], [E, E]], 5: [[P, P], [E, P], [M, M], [P, E], [E, E]],
      6: [[P, P], [E, P], [P, M], [E, M], [P, E], [E, E]],
    };
    layouts[n].forEach(([x, y]) => { ctx.beginPath(); ctx.arc(x, y, 13, 0, Math.PI * 2); ctx.fill(); });
    return new THREE.CanvasTexture(c);
  }

  function initDice() {
    const canvas = document.getElementById('dice-canvas');
    diceScene = new THREE.Scene();
    diceCam = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
    diceCam.position.set(0, 0, 5);
    diceRenderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    diceRenderer.setSize(320, 320, false);
    diceScene.add(new THREE.AmbientLight(0xffffff, 0.9));
    const dl = new THREE.DirectionalLight(0xffffff, 0.6); dl.position.set(3, 5, 4); diceScene.add(dl);
    // faces: px=2,nx=5,py=1,ny=6,pz=3,nz=4
    const mats = [2, 5, 1, 6, 3, 4].map((n) => new THREE.MeshStandardMaterial({ map: pipTexture(n) }));
    diceCube = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), mats);
    diceScene.add(diceCube);
  }

  function rollDice(value, cb) {
    try {
      const overlay = document.getElementById('dice-overlay');
      if (!diceScene) initDice();
      overlay.classList.remove('hidden');
      diceAnim = {
        t: 0, duration: 1100, value, cb,
        spin: { x: 0.3 + Math.random() * 0.3, y: 0.3 + Math.random() * 0.3 },
        done: false,
      };
    } catch (e) {
      console.error('rollDice error:', e);
      if (cb) cb(); // อย่าให้เทิร์นค้างเพราะ 3D ลูกเต๋า
    }
  }

  function spinDice() {
    diceRenderer && diceRenderer.render(diceScene, diceCam);
    if (!diceAnim) return;
    const a = diceAnim;
    a.t += 16;
    const p = Math.min(1, a.t / a.duration);
    if (p < 0.75) {
      diceCube.rotation.x += a.spin.x * (1 - p);
      diceCube.rotation.y += a.spin.y * (1 - p);
    } else {
      // ease ไปยังหน้าที่ถูกต้อง
      const tgt = DICE_EULER[a.value];
      diceCube.rotation.x += (tgt[0] - diceCube.rotation.x) * 0.25;
      diceCube.rotation.y += (tgt[1] - diceCube.rotation.y) * 0.25;
      diceCube.rotation.z += (tgt[2] - diceCube.rotation.z) * 0.25;
    }
    if (p >= 1 && !a.done) {
      a.done = true;
      diceCube.rotation.set(...DICE_EULER[a.value]);
      const resEl = document.getElementById('dice-result');
      if (resEl) resEl.textContent = a.value;
      setTimeout(() => {
        const ov = document.getElementById('dice-overlay');
        if (ov) ov.classList.add('hidden');
        const cb = a.cb; diceAnim = null;
        try { if (cb) cb(); } catch (e) { console.error('dice cb error:', e); }
      }, 650);
    }
  }

  return { init, updatePlayers, rollDice };
})();
