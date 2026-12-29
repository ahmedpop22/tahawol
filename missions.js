/* =========================================================================
   أسطورة التحول — طبقة المهام  |  missions.js  |  v1
   Add-on layer: 5 regional missions, one per animal, with a golden world
   beacon, a HUD card, progress that survives a reload, and XP rewards.

   Load AFTER the main game script (see INTEGRATION.md). It edits nothing in
   index.html and never touches the renderer: it reads the game's own state,
   pushes a few particles through the game's burst(), and spawns a handful of
   mobs when a mission needs targets.

   Debug / test API: window.__missions
   ========================================================================= */
(function () {
  'use strict';
  if (window.__MISSIONS_LOADED) return;
  window.__MISSIONS_LOADED = true;

  /* ---------------------------------------------------------------- handles
     Top-level let/const of the main classic script live in the shared global
     lexical scope, so they are reachable by name here. Everything is grabbed
     defensively: if this file loads too early we retry. */
  var st = null, pl = null, mobs = null, specs = null, camera = null, gH = null, obst = null, WATER = 0.28;
  var ready = false, lastErr = '';

  function bind() {
    try {
      if (typeof G === 'undefined' || typeof P === 'undefined' || typeof MOBS === 'undefined' ||
          typeof SPECIES === 'undefined' || typeof groundH !== 'function') return false;
      st = G; pl = P; mobs = MOBS; specs = SPECIES; gH = groundH;
      try { camera = cam; } catch (e) { camera = null; }
      try { obst = OBST; } catch (e) { obst = null; }
      try { if (typeof WATER_Y === 'number') WATER = WATER_Y; } catch (e) {}
      return true;
    } catch (e) { return false; }
  }

  /* ---------------------------------------------------------------- content
     One mission per species, in that species' own place. Objectives only use
     controls the game already has: move, attack, transform. */
  var MISSIONS = [
    { id: 'wolf', sp: 'wolf', title: 'مهمة الذئب', place: 'وادي الذئب',
      obj: 'اصطد 3 ذئاب', type: 'hunt', n: 3, xp: 250 },
    { id: 'fox', sp: 'fox', title: 'مهمة الثعلب', place: 'تلال الثعالب',
      obj: 'الثعلب بيهرب — اضربه 3 مرات', type: 'hits', n: 3, xp: 300 },
    { id: 'tiger', sp: 'tiger', title: 'مهمة النمر', place: 'غابة النمر',
      obj: 'اقتل نمر قبل ما الـ45 ثانية تخلص', type: 'timed', n: 1, time: 45, xp: 400 },
    { id: 'bear', sp: 'bear', title: 'مهمة الدب', place: 'عرين الدب',
      obj: 'اقتل دب وصحتك فوق النص', type: 'hpfloor', n: 1, xp: 450 },
    { id: 'lion', sp: 'lion', title: 'مهمة الأسد', place: 'أرض الأسد',
      obj: 'اقتل أسد وانت متحوّل لحيوان', type: 'form', n: 1, xp: 600 }
  ];

  var RR = 20;                 // region radius, in world units
  var SAVE_KEY = 'tahawol.missions.v1';
  var save = { done: {} };
  var REGION = {};             // species -> {x,z} : where that animal lives
  var cur = null;              // active mission runtime
  var deadSeen = new WeakSet(), hpSeen = new WeakMap();
  var lastPHP = 0, beaconAcc = 0, uiAcc = 0, lastT = 0, started = false;
  var el = {};

  function allDone() {
    for (var i = 0; i < MISSIONS.length; i++) if (!save.done[MISSIONS[i].id]) return false;
    return true;
  }
  function activeIndex() {
    for (var i = 0; i < MISSIONS.length; i++) if (!save.done[MISSIONS[i].id]) return i;
    return -1;
  }
  function loadSave() {
    try {
      var raw = localStorage.getItem(SAVE_KEY);
      if (raw) { var s = JSON.parse(raw); if (s && s.done) save = { done: s.done }; }
    } catch (e) {}
  }
  function persist() {
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(save)); } catch (e) {}
  }
  function say(msg, ms) {
    try { if (typeof toast === 'function') { toast(msg, ms || 2200); return; } } catch (e) {}
    try { if (typeof window.toast === 'function') window.toast(msg, ms || 2200); } catch (e) {}
  }

  /* ---------------------------------------------------------------- regions
     A species' place = where its king stands. Captured the first time that
     mission opens, i.e. after the world has been running, so it is the real
     spot and not the raw spawn constant. */
  function regionFor(sp) {
    if (REGION[sp]) return REGION[sp];
    var best = null;
    for (var i = 0; i < mobs.length; i++) if (mobs[i].king && mobs[i].sp === sp) { best = mobs[i]; break; }
    if (!best) {
      var sx = 0, sz = 0, c = 0;
      for (var j = 0; j < mobs.length; j++) if (mobs[j].sp === sp) { sx += mobs[j].x; sz += mobs[j].z; c++; }
      best = c ? { x: sx / c, z: sz / c } : { x: 0, z: 0 };
    }
    REGION[sp] = { x: best.x, z: best.z };
    return REGION[sp];
  }

  /* ------------------------------------------------------------ target mobs
     The world only ships a few mobs per species and they never respawn, so a
     mission tops its own hunting ground back up before it opens. Max 4 added
     per mission, ordinary mobs only, never a king. */
  function spawnMob(sp, R) {
    for (var k = 0; k < 50; k++) {
      var a = Math.random() * 6.2832, r = 6 + Math.random() * (RR - 9);
      var x = R.x + Math.cos(a) * r, z = R.z + Math.sin(a) * r;
      if (gH(x, z) < WATER + 0.25) continue;
      if (obst) {
        var bad = false;
        for (var i = 0; i < obst.length; i++) {
          var o = obst[i];
          if (Math.hypot(x - o[0], z - o[1]) < o[2] + 1.5) { bad = true; break; }
        }
        if (bad) continue;
      }
      if (Math.hypot(x - pl.x, z - pl.z) < 7) continue;
      var S = specs[sp];
      mobs.push({ sp: sp, king: false, x: x, z: z, hp: S.hp, maxHp: S.hp, ang: 0, st: 'patrol',
        tx: x, tz: z, cool: 0, vx: 0, vz: 0, phase: 0, dead: false, flash: 0, stun: 0 });
      return true;
    }
    return false;
  }
  function ensureMobs(M, R) {
    var want = M.type === 'hits' ? M.n + 2 : M.n + 1;
    var alive = 0, made = [];
    for (var i = 0; i < mobs.length; i++) {
      var o = mobs[i];
      if (!o.dead && o.sp === M.sp && Math.hypot(o.x - R.x, o.z - R.z) < RR * 1.3) alive++;
    }
    var add = Math.min(4, Math.max(0, want - alive));
    for (var k = 0; k < add; k++) if (spawnMob(M.sp, R)) made.push(mobs[mobs.length - 1]);
    return made;
  }
  /* the game's own patrol picks targets around the world origin, so a spawned
     animal drifts off. Keep the mission's animals in their own place. */
  function herd() {
    if (!cur || !cur.mine) return;
    var R = cur.R;
    for (var i = 0; i < cur.mine.length; i++) {
      var m = cur.mine[i];
      if (m.dead) { cur.mine.splice(i, 1); i--; continue; }
      if (m.st === 'patrol' && Math.hypot(m.x - R.x, m.z - R.z) > RR * 0.7) {
        var a = Math.random() * 6.2832, r = 2 + Math.random() * (RR * 0.5);
        m.tx = R.x + Math.cos(a) * r; m.tz = R.z + Math.sin(a) * r;
      }
    }
  }
  function cleanupMine() {
    if (!cur || !cur.mine) return;
    for (var i = mobs.length - 1; i >= 0; i--) {
      if (cur.mine.indexOf(mobs[i]) >= 0 && !mobs[i].dead) mobs.splice(i, 1);
    }
  }

  /* ------------------------------------------------------------- HUD card */
  function buildUI() {
    if (document.getElementById('mcard')) { el.card = document.getElementById('mcard'); return cacheUI(); }
    var hud = document.getElementById('hud');
    if (!hud) return;
    var css = document.createElement('style');
    css.textContent =
      '#mcard{position:absolute;top:calc(162px + env(safe-area-inset-top));left:50%;transform:translateX(-50%);' +
      'width:min(86vw,320px);padding:8px 12px 9px;border-radius:14px;background:rgba(7,18,31,.80);' +
      'border:1px solid rgba(255,215,106,.32);backdrop-filter:blur(4px);font-size:12.5px;font-weight:700;' +
      'line-height:1.45;text-align:right;box-shadow:0 4px 14px rgba(0,0,0,.28)}' +
      '#mcard.hide{display:none}' +
      '#mcard .mh{display:flex;align-items:center;justify-content:space-between;gap:8px;color:#ffd76a;font-size:12.5px}' +
      '#mcard .mgem{display:inline-block;width:7px;height:7px;border-radius:2px;transform:rotate(45deg);' +
      'background:#ffd76a;box-shadow:0 0 8px rgba(255,200,60,.65);margin-left:6px;vertical-align:middle}' +
      '#mcard .md{display:flex;align-items:center;gap:4px;color:#8ff4ff;font-size:11.5px;font-weight:800;white-space:nowrap}' +
      '#mcard .marr{display:inline-block;font-size:11px;color:#ffd76a;transition:transform .12s linear}' +
      '#mcard .mo{color:#eaf6ff;margin-top:2px}' +
      '#mcard .mbar{margin-top:5px;height:5px;border-radius:4px;background:rgba(255,255,255,.16);overflow:hidden}' +
      '#mcard .mbar i{display:block;height:100%;width:0;background:linear-gradient(90deg,#ffd76a,#ffb020);transition:width .25s}' +
      '#mcard .mhint{color:#9fc4dd;font-size:11px;margin-top:4px;font-weight:600}';
    document.head.appendChild(css);
    var d = document.createElement('div');
    d.id = 'mcard';
    d.className = 'hide';
    d.innerHTML = '<div class="mh"><span><i class="mgem"></i><span id="mtitle"></span></span><span class="md"><span class="marr" id="marr">▲</span>' +
      '<span id="mdist"></span></span></div><div class="mo" id="mobj"></div>' +
      '<div class="mbar"><i id="mprog"></i></div><div class="mhint" id="mhint"></div>';
    hud.appendChild(d);
    cacheUI();
  }
  function cacheUI() {
    el.card = document.getElementById('mcard');
    el.title = document.getElementById('mtitle');
    el.obj = document.getElementById('mobj');
    el.dist = document.getElementById('mdist');
    el.arr = document.getElementById('marr');
    el.prog = document.getElementById('mprog');
    el.hint = document.getElementById('mhint');
  }

  function paint() {
    if (!el.card) return;
    if (!cur) {
      if (allDone()) {
        el.card.classList.remove('hide');
        el.title.textContent = 'كل المهام خلصت';
        el.obj.textContent = 'بقيت ملك الغابة — كل نوع خد مهمته في مكانه';
        el.hint.textContent = 'تقدر تكمّل تقتل ملوك وتاخد DNA';
        el.dist.textContent = ''; el.arr.style.display = 'none';
        el.prog.style.width = '100%';
      } else {
        el.card.classList.add('hide');
      }
      return;
    }
    var M = cur.M, R = cur.R;
    var dx = R.x - pl.x, dz = R.z - pl.z, d = Math.hypot(dx, dz);
    el.card.classList.remove('hide');
    el.title.textContent = M.title;
    el.obj.textContent = M.obj;
    el.arr.style.display = '';
    el.dist.textContent = Math.round(d) + 'م';
    var a = Math.atan2(dx, dz) - (camera ? camera.yaw : 0) - Math.PI;
    el.arr.style.transform = 'rotate(' + (a * 180 / Math.PI).toFixed(0) + 'deg)';

    var pct = 0, progTxt = '';
    if (M.type === 'hunt' || M.type === 'hits') {
      pct = Math.min(1, cur.prog / M.n);
      progTxt = cur.prog + '/' + M.n;
    } else if (M.type === 'timed') {
      if (cur.t0) { var left = Math.max(0, M.time - (st.t - cur.t0)); pct = left / M.time; progTxt = Math.ceil(left) + 'ث'; }
      else { pct = 1; progTxt = M.time + 'ث'; }
    } else if (M.type === 'hpfloor') {
      pct = Math.max(0, Math.min(1, st.hp / st.maxHp)); progTxt = 'صحتك ' + Math.round(pct * 100) + '%';
    } else {
      pct = Math.min(1, cur.prog / M.n); progTxt = cur.prog + '/' + M.n;
    }
    el.prog.style.width = (pct * 100).toFixed(1) + '%';
    el.obj.textContent = M.obj + (progTxt ? '  ·  ' + progTxt : '');

    var hint;
    if (d > RR) {
      hint = 'روح للعلامة الدهبية في ' + M.place;
    } else if (M.type === 'hits') {
      hint = 'اقرب منه واضرب — بيهرب بسرعة';
    } else if (M.type === 'timed') {
      hint = cur.t0 ? 'الوقت بيجري!' : 'العداد بيبدأ أول ضربة';
    } else if (M.type === 'hpfloor') {
      hint = 'اضربه وارجع لورا — لو نزلت تحت النص تخسر';
    } else if (M.type === 'form') {
      hint = st.form === 'human' ? 'اتحوّل الأول من زرار التحوّل' : 'كمّل وانت في شكل ' + ((specs[st.form] && specs[st.form].ar) || '');
    } else {
      hint = 'الهدف جوه المنطقة';
    }
    el.hint.textContent = hint;
  }

  /* --------------------------------------------------------------- beacon
     Gold sparks rising out of the ground at the mission spot. Uses the game's
     own particle pool, so it costs nothing new to draw. */
  function beacon(dt) {
    if (!cur) return;
    beaconAcc += dt;
    if (beaconAcc < 0.1) return;
    beaconAcc = 0;
    if (typeof burst !== 'function') return;
    var R = cur.R, gy = gH(R.x, R.z), k, a, r;
    for (k = 0; k < 3; k++) {                       // solid gold column
      a = Math.random() * 6.2832; r = Math.random() * 0.22;
      burst(R.x + Math.cos(a) * r, gy + 0.2 + Math.random() * 0.5, R.z + Math.sin(a) * r,
        [(Math.random() - 0.5) * 0.5, 7.5 + Math.random() * 3.0, (Math.random() - 0.5) * 0.5], [1, 0.86, 0.34], 1.35);
    }
    for (k = 0; k < 3; k++) {                       // glowing ring on the ground
      a = Math.random() * 6.2832; r = 1.0 + Math.random() * 0.35;
      burst(R.x + Math.cos(a) * r, gy + 0.12, R.z + Math.sin(a) * r,
        [Math.cos(a) * 0.5, 1.2 + Math.random() * 1.0, Math.sin(a) * 0.5], [1, 0.78, 0.28], 1.0);
    }
  }
  function ring(R, n, col) {
    if (typeof burst !== 'function') return;
    var gy = gH(R.x, R.z);
    for (var i = 0; i < (n || 28); i++) {
      var a = i / (n || 28) * 6.2832;
      burst(R.x, gy + 0.7, R.z, [Math.cos(a) * 5, 2.2, Math.sin(a) * 5], col || [1, 0.86, 0.4], 1.1);
    }
  }

  /* -------------------------------------------------------------- mission */
  function startMission(i) {
    var M = MISSIONS[i];
    if (!M) return;
    var R = regionFor(M.sp);
    // everything already dead must not count towards the new mission
    for (var k = 0; k < mobs.length; k++) if (mobs[k].dead) deadSeen.add(mobs[k]);
    var made = ensureMobs(M, R);
    cur = { M: M, R: R, prog: 0, t0: null, mine: made };
    say(M.title + ': ' + M.obj, 3200);
    ring(R, 20, [1, 0.86, 0.4]);
    paint();
  }
  function startActive() {
    if (cur) return;
    var i = activeIndex();
    if (i < 0) { paint(); return; }
    startMission(i);
  }
  function finish() {
    if (!cur) return;
    var M = cur.M, R = cur.R;
    cleanupMine();
    save.done[M.id] = true; persist();
    try { st.xp += M.xp; st.hp = st.maxHp; } catch (e) {}
    ring(R, 40, [1, 0.9, 0.5]);
    say('خلصت ' + M.title + '! +' + M.xp + ' XP', 3400);
    cur = null;
    paint();
    setTimeout(startActive, 2400);
  }
  function fail(msg) {
    if (!cur) return;
    cur.prog = 0; cur.t0 = null;
    say(msg, 2400);
  }

  /* --------------------------------------------------------------- step */
  function step(dt) {
    var i, m;
    if (!cur) { paintThrottled(dt); beacon(dt); return; }

    // player took damage?
    if (st.hp < lastPHP - 0.5 && cur.M.type === 'hpfloor') {
      if (st.hp < st.maxHp * 0.5) fail('نزلت تحت النص — الدب غلبك، حاول تاني');
    }
    lastPHP = st.hp;

    for (i = 0; i < mobs.length; i++) {
      m = mobs[i];
      if (m.dead) {
        if (!deadSeen.has(m)) {
          deadSeen.add(m);
          if (m.sp === cur.M.sp) { onKill(); if (!cur) return; }
        }
        continue;
      }
      var prev = hpSeen.get(m);
      if (prev !== undefined && m.hp < prev - 0.01 && m.sp === cur.M.sp) { onHit(); if (!cur) return; }
      hpSeen.set(m, m.hp);
    }

    herd();

    // self-heal: never leave an open mission with nothing to hunt
    var aliveHere = 0;
    for (i = 0; i < mobs.length; i++) {
      m = mobs[i];
      if (!m.dead && m.sp === cur.M.sp && Math.hypot(m.x - cur.R.x, m.z - cur.R.z) < RR * 1.6) aliveHere++;
    }
    if (aliveHere === 0) {
      cur.healT = (cur.healT || 0) + dt;
      if (cur.healT > 2.5 && (cur.spawned || 0) < 6) {
        cur.healT = 0; cur.spawned = (cur.spawned || 0) + 1;
        if (spawnMob(cur.M.sp, cur.R)) cur.mine.push(mobs[mobs.length - 1]);
      }
    } else { cur.healT = 0; }

    // the tiger clock starts on the first hit
    if (cur && cur.M.type === 'timed' && cur.t0 && st.t - cur.t0 > cur.M.time) {
      fail('الوقت خلص! حاول تاني');
    }
    beacon(dt);
    paintThrottled(dt);
  }
  function paintThrottled(dt) {
    uiAcc += dt;
    if (uiAcc < 0.12) return;
    uiAcc = 0;
    try { paint(); } catch (e) { lastErr = String(e && e.message || e); }
  }
  function onKill() {
    if (!cur) return;
    var M = cur.M;
    if (M.type === 'hits') return;              // hits only, the kill itself is not the goal
    if (M.type === 'form' && st.form === 'human') { say('لازم تقتله وانت متحوّل', 1800); return; }
    cur.prog++;
    if (cur.prog >= M.n) finish();
  }
  function onHit() {
    if (!cur) return;
    var M = cur.M;
    if (M.type === 'hits') {
      cur.prog++;
      if (cur.prog >= M.n) finish();
    } else if (M.type === 'timed' && !cur.t0) {
      cur.t0 = st.t;
    }
  }

  /* --------------------------------------------------------------- loop */
  function loop() {
    requestAnimationFrame(loop);
    if (!ready) return;
    var now = performance.now();
    var dt = lastT ? Math.min(0.05, (now - lastT) / 1000) : 0.016;
    lastT = now;
    try {
      if (st.state === 'play' || st.state === 'trans') {
        if (!started) { started = true; lastPHP = st.hp; setTimeout(startActive, 1200); }
        step(dt);
      }
    } catch (e) { lastErr = String(e && e.message || e); }
  }

  /* --------------------------------------------------------------- boot */
  function boot() {
    if (!bind()) { setTimeout(boot, 150); return; }
    loadSave();
    buildUI();
    lastPHP = st.hp;
    ready = true;
    requestAnimationFrame(loop);
  }

  /* ------------------------------------------------------- debug / test */
  window.__missions = {
    get info() {
      return {
        ready: ready, err: lastErr, active: cur ? cur.M.id : null, prog: cur ? cur.prog : 0,
        t0: cur ? cur.t0 : null, done: Object.keys(save.done), regions: REGION,
        card: el.card ? el.card.innerText : null, cardVisible: el.card ? !el.card.classList.contains('hide') : false
      };
    },
    goto: function (i) {
      if (i < 0 || i >= MISSIONS.length) return false;
      for (var k = 0; k < i; k++) save.done[MISSIONS[k].id] = true;
      delete save.done[MISSIONS[i].id];
      persist(); cur = null; startMission(i); return true;
    },
    complete: function () { if (cur) { finish(); return true; } return false; },
    reset: function () { save = { done: {} }; persist(); cur = null; startActive(); return true; }
  };

  boot();
})();
