/* Travel & Tourism Quiz — sunucu kontrollü sınıf oyunu
   A / D: kırmızı / mavi +1 (Shift ile -1)   SPACE: cevabı göster
   ← / →: önceki / sonraki (cevap gösterilmeden → kilitli)
   F: tam ekran   M: ses   R: sıfırla (2 kez bas)                     */
(() => {
  "use strict";

  const QUESTIONS = [
    { question: "A place where tourists sleep", answer: "Hotel" },
    { question: "A person who travels", answer: "Tourist" },
    { question: "A bag for travelling", answer: "Suitcase" },
    { question: "A document for travelling abroad", answer: "Passport" },
    { question: "A place where planes arrive and leave", answer: "Airport" },
    { question: "A place where people eat", answer: "Restaurant" },
    { question: "A room where guests sleep", answer: "Bedroom" },
    { question: "A person who welcomes guests", answer: "Receptionist" }
  ];
  const N = QUESTIONS.length;
  const WIN_SCORE = 3; // ilk 3 puana ulaşan kazanır
  const STORE_KEY = "quiz-arena-v2";
  const REDUCED = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const ALPHA = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

  const $ = (id) => document.getElementById(id);
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const pad = (n) => String(n).padStart(2, "0");

  /* ============ ZAMAN ÇİZELGESİ (Hyperframes mantığı) ============
     Her tween saf bir fonksiyondur: seek(t) aynı t için hep aynı görüntüyü üretir.
     Rastgelelik ve Date.now() yok; oynatma sadece seek'i zamanla çağırır.            */
  const EASE = {
    lin: (t) => t,
    out: (t) => 1 - Math.pow(1 - t, 4),
    back: (t) => 1 + 2.70158 * Math.pow(t - 1, 3) + 1.70158 * Math.pow(t - 1, 2)
  };
  const REST = { x: 0, y: 0, s: 1, r: 0, o: 1 };
  const poses = new WeakMap();

  function setPose(el, props) {
    let p = poses.get(el);
    if (!p) poses.set(el, (p = { ...REST }));
    Object.assign(p, props);
    el.style.opacity = p.o;
    el.style.transform = `translate(${p.x}px,${p.y}px) rotate(${p.r}deg) scale(${p.s})`;
  }

  function tween(el, from, at, dur, { ease = "out", to = null, pre = true } = {}) {
    const target = to || Object.fromEntries(Object.keys(from).map((k) => [k, REST[k]]));
    return {
      at, dur, pre, ease: EASE[ease],
      run(e) {
        const v = {};
        for (const k in from) v[k] = from[k] + (target[k] - from[k]) * e;
        setPose(el, v);
      }
    };
  }

  function timeline(tweens) {
    const total = tweens.reduce((m, t) => Math.max(m, t.at + t.dur), 0);
    let raf = 0;
    const api = {
      seek(t) {
        for (const tw of tweens) {
          if (t < tw.at && !tw.pre) continue;
          // t >= bitiş ise tam 1: kayan nokta hatası son kareyi yarım bırakmasın
          const p = t >= tw.at + tw.dur ? 1 : clamp((t - tw.at) / tw.dur);
          tw.run(tw.ease(p), p);
        }
      },
      play() {
        cancelAnimationFrame(raf);
        if (REDUCED) { api.seek(total); return api; }
        api.seek(0);
        const t0 = performance.now();
        const step = (now) => {
          const t = (now - t0) / 1000;
          api.seek(Math.min(t, total));
          if (t < total) raf = requestAnimationFrame(step);
        };
        raf = requestAnimationFrame(step);
        return api;
      },
      end() { cancelAnimationFrame(raf); api.seek(total); return api; },
      stop() { cancelAnimationFrame(raf); }
    };
    return api;
  }

  // HTML'deki data-anim / data-start / data-duration → tween listesi
  const PRESETS = {
    rise: { y: 48, o: 0 }, drop: { y: -32, o: 0 }, fade: { o: 0 },
    left: { x: -110, o: 0 }, right: { x: 110, o: 0 }
  };
  function sceneTweens(els, dir = 1) {
    return els.map((el) => {
      const a = el.dataset.anim;
      const from = a === "slide" ? { x: 90 * dir, o: 0 } : PRESETS[a];
      return tween(el, from, parseFloat(el.dataset.start || 0), parseFloat(el.dataset.duration || 0.6));
    });
  }

  /* ============ SES (dosyasız, Web Audio) ============
     Zincir: ses -> filtre -> ana kanal (sıkıştırıcı) + hafif yankı */
  let audioCtx = null;
  let bus = null;
  let soundOn = true;
  function ctx() {
    if (!soundOn) return null;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    if (!audioCtx) {
      audioCtx = new AC();
      const comp = audioCtx.createDynamicsCompressor();
      const master = audioCtx.createGain();
      master.gain.value = 0.9;
      const echo = audioCtx.createDelay(0.5);
      const fb = audioCtx.createGain();
      const wet = audioCtx.createGain();
      echo.delayTime.value = 0.17; fb.gain.value = 0.28; wet.gain.value = 0.22;
      bus = audioCtx.createGain();
      bus.connect(comp);
      bus.connect(echo); echo.connect(fb); fb.connect(echo); echo.connect(wet); wet.connect(comp);
      comp.connect(master); master.connect(audioCtx.destination);
    }
    if (audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
    return audioCtx;
  }
  // Çift osilatör (hafif detune) + alçak geçiren filtre + zarf; isteğe bağlı perde kayması
  function tone(freq, dur, { type = "triangle", vol = 0.14, delay = 0, slide = 0, lp = 6000, attack = 0.012 } = {}) {
    const c = ctx();
    if (!c) return;
    const t = c.currentTime + delay;
    const g = c.createGain();
    const f = c.createBiquadFilter();
    f.type = "lowpass"; f.frequency.value = lp;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    [-7, 7].forEach((cents) => {
      const o = c.createOscillator();
      o.type = type;
      o.detune.value = cents;
      o.frequency.setValueAtTime(freq, t);
      if (slide) o.frequency.exponentialRampToValueAtTime(freq * slide, t + dur);
      o.connect(f);
      o.start(t);
      o.stop(t + dur + 0.05);
    });
    f.connect(g); g.connect(bus);
  }
  // Gürültü patlaması: tık / hışırtı
  function noise(dur, { vol = 0.1, delay = 0, hp = 1500, sweep = 0 } = {}) {
    const c = ctx();
    if (!c) return;
    const t = c.currentTime + delay;
    const buf = c.createBuffer(1, Math.ceil(c.sampleRate * dur), c.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const src = c.createBufferSource();
    src.buffer = buf;
    const f = c.createBiquadFilter();
    f.type = "bandpass"; f.Q.value = 0.8;
    f.frequency.setValueAtTime(hp, t);
    if (sweep) f.frequency.exponentialRampToValueAtTime(hp * sweep, t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f); f.connect(g); g.connect(bus);
    src.start(t);
  }
  // Çan benzeri nota: temel + 2. harmonik, uzun sönümlü
  const bell = (f, delay = 0, vol = 0.13) => {
    tone(f, 0.9, { type: "sine", vol, delay, attack: 0.005 });
    tone(f * 2, 0.45, { type: "sine", vol: vol * 0.35, delay, attack: 0.005 });
  };
  const sfx = {
    red() { bell(659.25); bell(987.77, 0.08); },
    blue() { bell(698.46); bell(1046.5, 0.08); },
    down() { tone(440, 0.28, { type: "sine", vol: 0.12, slide: 0.7 }); },
    // harfler split-flap gibi tıkırdar, sonda majör akor çalar
    reveal(n = 6) {
      noise(0.35, { vol: 0.05, hp: 600, sweep: 6 });
      for (let k = 0; k < n; k++) noise(0.03, { vol: 0.09, delay: 0.1 + k * 0.08, hp: 2800 });
      const end = 0.15 + n * 0.08;
      [523.25, 659.25, 783.99].forEach((f, i) => bell(f, end + i * 0.06, 0.1));
    },
    locked() {
      tone(140, 0.16, { type: "square", vol: 0.06, lp: 900 });
      tone(110, 0.22, { type: "square", vol: 0.06, lp: 900, delay: 0.12 });
    },
    nav() { tone(520, 0.12, { type: "sine", vol: 0.08, slide: 0.75 }); noise(0.04, { vol: 0.04, hp: 3000 }); },
    fanfare() {
      [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => { bell(f, i * 0.11, 0.14); tone(f / 2, 0.5, { type: "sawtooth", vol: 0.04, lp: 1200, delay: i * 0.11 }); });
      [523.25, 659.25, 783.99, 1046.5].forEach((f) => tone(f, 1.4, { type: "triangle", vol: 0.07, delay: 0.5, lp: 3000 }));
      for (let k = 0; k < 6; k++) bell(1568 + k * 110, 0.55 + k * 0.07, 0.05);
    }
  };

  /* ============ DURUM (yenilemede kaybolmaz) ============ */
  const shuffled = () => {
    const a = QUESTIONS.map((_, k) => k);
    for (let k = a.length - 1; k > 0; k--) { const j = Math.floor(Math.random() * (k + 1)); [a[k], a[j]] = [a[j], a[k]]; }
    return a;
  };
  const fresh = () => ({ i: 0, red: 0, blue: 0, revealed: QUESTIONS.map(() => false), done: false, order: shuffled() });
  function load() {
    try {
      const s = JSON.parse(localStorage.getItem(STORE_KEY));
      const ok = s && Number.isInteger(s.i) && s.i >= 0 && s.i < N &&
        Number.isInteger(s.red) && s.red >= 0 && Number.isInteger(s.blue) && s.blue >= 0 &&
        Array.isArray(s.revealed) && s.revealed.length === N && s.revealed.every((v) => typeof v === "boolean") &&
        typeof s.done === "boolean" &&
        Array.isArray(s.order) && s.order.length === N && new Set(s.order).size === N && s.order.every((v) => Number.isInteger(v) && v >= 0 && v < N);
      return ok ? s : null;
    } catch { return null; }
  }
  const save = () => { try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch { /* özel mod */ } };
  const state = load() || fresh();

  /* ============ DOM ============ */
  const stage = $("stage");
  const ticket = $("ticket");
  const el = {
    counter: $("counter"), segments: $("segments"), qNum: $("qNum"), status: $("status"), statusText: $("statusText"),
    qText: $("questionText"), locked: $("answerLocked"), revealed: $("answerRevealed"), tiles: $("tiles"),
    label: $("answerLabel"), stamp: $("stamp"), toast: $("toast"),
    winner: $("winner"), winnerCard: $("winnerCard"), winnerTitle: $("winnerTitle"), winnerSub: $("winnerSub"),
    finalRed: $("finalRed"), finalBlue: $("finalBlue"), btnSound: $("btnSound"), btnReset: $("btnReset")
  };
  let tileEls = [];
  let sceneTl = null;
  let answerTl = null;

  // Sahneyi ekrana oranı bozmadan sığdır (bozuk/taşan düzen sorununun kökü)
  function fit() {
    const s = Math.min(innerWidth / 1920, innerHeight / 1080);
    stage.style.transform = `scale(${s})`;
    sizeConfetti();
  }

  /* ============ SORU EKRANI ============ */
  function renderProgress() {
    el.segments.textContent = "";
    QUESTIONS.forEach((_, k) => {
      const i = document.createElement("i");
      if (state.revealed[k]) i.className = "revealed";
      if (!state.done && k === state.i) i.classList.add("active");
      el.segments.appendChild(i);
    });
    el.counter.textContent = `SORU ${state.i + 1} / ${N}`;
  }

  function buildTiles(word) {
    el.tiles.textContent = "";
    const n = word.length;
    el.tiles.style.setProperty("--tw", `${Math.min(104, Math.floor((820 - (n - 1) * 8) / n))}px`);
    tileEls = [...word.toLocaleUpperCase("en")].map((ch) => {
      const t = document.createElement("span");
      t.className = "tile";
      t.dataset.ch = ch;
      el.tiles.appendChild(t);
      return t;
    });
  }

  // Cevap: harfler "split-flap" tabela gibi karışıp yerine oturur (deterministik)
  function revealTimeline() {
    const tws = tileEls.map((t, k) => ({
      at: 0.1 + k * 0.08, dur: 0.5, pre: true, ease: EASE.lin,
      run(_, p) {
        if (p <= 0) { t.textContent = ""; t.style.opacity = 0; return; }
        t.style.opacity = 1;
        if (p >= 1) { t.textContent = t.dataset.ch; t.style.transform = "none"; return; }
        const step = Math.floor(p * 7);
        t.textContent = ALPHA[(k * 7 + step * 11) % 26];
        t.style.transform = `scaleY(${0.55 + 0.45 * Math.abs(Math.sin(p * 7 * Math.PI))})`;
      }
    }));
    tws.push(tween(el.label, { o: 0, y: -10 }, 0, 0.4));
    tws.push(tween(el.stamp, { s: 1.9, o: 0, r: -22 }, 0.15 + tileEls.length * 0.08, 0.35,
      { ease: "back", to: { s: 1, o: 1, r: -8 } }));
    return timeline(tws);
  }

  function setAnswerState(isRevealed) {
    el.locked.hidden = isRevealed;
    el.revealed.hidden = !isRevealed;
    el.status.classList.toggle("on", isRevealed);
    el.statusText.textContent = isRevealed ? "CEVAP AÇIK" : "CEVAP BEKLENİYOR";
    el.locked.classList.remove("warn");
  }

  function renderQuestion(dir = 1, animate = true) {
    const item = QUESTIONS[state.order[state.i]];
    el.qNum.textContent = `SORU ${pad(state.i + 1)}`;

    el.qText.textContent = "";
    item.question.split(" ").forEach((word, k, all) => {
      const w = document.createElement("span");
      const inner = document.createElement("span");
      w.className = "w";
      inner.className = "wi";
      inner.textContent = word;
      w.appendChild(inner);
      el.qText.appendChild(w);
      if (k < all.length - 1) el.qText.appendChild(document.createTextNode(" "));
    });

    buildTiles(item.answer);
    const isRevealed = state.revealed[state.i];
    setAnswerState(isRevealed);
    renderProgress();
    hideToast();

    answerTl && answerTl.stop();
    if (isRevealed) answerTl = revealTimeline().end();

    sceneTl && sceneTl.stop();
    const tws = sceneTweens([ticket, ...ticket.querySelectorAll("[data-anim]")], dir);
    el.qText.querySelectorAll(".wi").forEach((w, k) => tws.push(tween(w, { y: 135 }, 0.25 + k * 0.07, 0.6)));
    sceneTl = timeline(tws);
    animate ? sceneTl.play() : sceneTl.end();
  }

  /* ============ BİLDİRİM ============ */
  let toastTimer = 0;
  function toast(msg, ms = 2000) {
    el.toast.textContent = msg;
    el.toast.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(hideToast, ms);
  }
  function hideToast() {
    el.toast.classList.remove("show");
    el.locked.classList.remove("warn");
  }
  function flashKey(code, cls = "is-pressed") {
    const b = document.querySelector(`.key[data-key="${code}"]`);
    if (!b) return;
    b.classList.add(cls);
    setTimeout(() => b.classList.remove(cls), 240);
  }

  /* ============ PUAN ============ */
  function addScore(team, delta) {
    const next = Math.max(0, state[team] + delta);
    if (next === state[team]) return;
    state[team] = next;
    save();

    const num = $(team + "Score");
    const flash = $(team + "Flash");
    const layer = $(team + "Delta");
    num.textContent = next;

    const f = document.createElement("span");
    f.className = "delta " + (delta > 0 ? "up" : "down");
    f.textContent = (delta > 0 ? "+" : "−") + Math.abs(delta);
    layer.appendChild(f);

    timeline([
      tween(num, { s: 1 }, 0, 0.14, { to: { s: 1.18 } }),
      tween(num, { s: 1.18 }, 0.14, 0.4, { ease: "back", pre: false }),
      tween(flash, { o: 0.45 }, 0, 0.55, { to: { o: 0 } }),
      { at: 0, dur: 1, pre: true, ease: EASE.lin, run: (e) => setPose(f, { y: 30 - 120 * e, o: e < 0.2 ? e / 0.2 : (1 - e) / 0.8 }) }
    ]).play();
    setTimeout(() => f.remove(), 1100);

    delta > 0 ? sfx[team]() : sfx.down();
    if (state.done) renderWinner();
    else if (delta > 0 && next >= WIN_SCORE) setTimeout(showWinner, 700);
  }

  /* ============ GEZİNME ============ */
  function reveal() {
    if (state.done || state.revealed[state.i]) return;
    state.revealed[state.i] = true;
    save();
    setAnswerState(true);
    renderProgress();
    hideToast();
    sfx.reveal(tileEls.length);
    answerTl && answerTl.stop();
    answerTl = revealTimeline().play();
  }

  function shake() {
    const run = (e) => setPose(ticket, { x: Math.sin(e * Math.PI * 6) * 16 * (1 - e) });
    timeline([{ at: 0, dur: 0.45, pre: true, ease: EASE.lin, run }]).play();
  }

  function next() {
    if (state.done) return;
    if (!state.revealed[state.i]) {
      sfx.locked();
      toast("Önce SPACE ile cevabı göstermelisiniz!");
      el.locked.classList.add("warn");
      flashKey("ArrowRight", "is-blocked");
      flashKey("Space");
      shake();
      return;
    }
    if (state.i < N - 1) {
      state.i += 1;
      save();
      sfx.nav();
      renderQuestion(1);
    } else {
      showWinner();
    }
  }

  function prev() {
    if (state.done) {
      hideWinner();
      sfx.nav();
      renderQuestion(-1);
      return;
    }
    if (state.i > 0) {
      state.i -= 1;
      save();
      sfx.nav();
      renderQuestion(-1);
    }
  }

  /* ============ SONUÇ ============ */
  function renderWinner() {
    const { red, blue } = state;
    el.finalRed.textContent = red;
    el.finalBlue.textContent = blue;
    el.winnerTitle.className = red > blue ? "win-red" : blue > red ? "win-blue" : "";
    if (red === blue) {
      el.winnerTitle.textContent = "BERABERLİK";
      el.winnerSub.textContent = `İki takım da ${red} puanla eşit bitirdi.`;
    } else {
      const redWon = red > blue;
      el.winnerTitle.textContent = `KAZANAN: ${redWon ? "KIRMIZI" : "MAVİ"}`;
      el.winnerSub.textContent = `${Math.max(red, blue)} - ${Math.min(red, blue)} skorla ${redWon ? "kırmızı" : "mavi"} takım kazandı.`;
    }
  }

  function showWinner() {
    state.done = true;
    save();
    renderProgress();
    renderWinner();
    el.winner.hidden = false;
    sfx.fanfare();
    timeline([
      tween(el.winner, { o: 0 }, 0, 0.3),
      tween(el.winnerCard, { y: 70, o: 0, s: 0.96 }, 0.1, 0.6)
    ]).play();
    const c = state.red > state.blue ? ["#d63b26", "#faf5e8", "#f0b22e"]
      : state.blue > state.red ? ["#2356d4", "#faf5e8", "#f0b22e"]
      : ["#d63b26", "#2356d4", "#f0b22e", "#faf5e8"];
    confetti(c, 140);
  }

  function hideWinner() {
    state.done = false;
    save();
    el.winner.hidden = true;
    renderProgress();
  }

  function resetGame() {
    clearTimeout(resetTimer);
    resetTimer = 0;
    el.btnReset.classList.remove("armed");
    Object.assign(state, fresh());
    save();
    $("redScore").textContent = "0";
    $("blueScore").textContent = "0";
    el.winner.hidden = true;
    renderQuestion(1);
  }

  // R yanlışlıkla basılırsa tüm skor gitmesin: iki kez basmak gerekir
  let resetTimer = 0;
  function requestReset() {
    if (resetTimer) return resetGame();
    toast("Sıfırlamak için R'ye tekrar basın", 2500);
    el.btnReset.classList.add("armed");
    resetTimer = setTimeout(() => { resetTimer = 0; el.btnReset.classList.remove("armed"); }, 2500);
  }

  /* ============ KONFETİ (tohumlu, canvas) ============ */
  const canvas = $("confetti");
  const cx = canvas.getContext("2d");
  let bits = [];
  let confettiRunning = false;
  let seed = 20240611;
  const rnd = () => { // mulberry32
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  function sizeConfetti() {
    const dpr = Math.min(devicePixelRatio || 1, 2);
    canvas.width = innerWidth * dpr;
    canvas.height = innerHeight * dpr;
    cx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  function confetti(colors, amount) {
    if (REDUCED) return;
    for (let i = 0; i < amount; i++) {
      const a = -Math.PI / 2 + (rnd() - 0.5) * 1.5;
      const sp = 9 + rnd() * 13;
      bits.push({
        x: innerWidth * (0.25 + rnd() * 0.5), y: innerHeight * 0.7,
        vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
        w: 10 + rnd() * 10, h: 5 + rnd() * 7, rot: rnd() * 6.28, vr: (rnd() - 0.5) * 0.3,
        c: colors[Math.floor(rnd() * colors.length)], life: 1
      });
    }
    if (!confettiRunning) { confettiRunning = true; requestAnimationFrame(tickConfetti); }
  }
  function tickConfetti() {
    cx.clearRect(0, 0, innerWidth, innerHeight);
    bits = bits.filter((b) => b.life > 0.03 && b.y < innerHeight + 40);
    for (const b of bits) {
      b.x += b.vx; b.y += b.vy; b.vy += 0.34; b.vx *= 0.99; b.rot += b.vr;
      if (b.y > innerHeight * 0.8) b.life *= 0.94;
      cx.save();
      cx.globalAlpha = b.life;
      cx.translate(b.x, b.y);
      cx.rotate(b.rot);
      cx.fillStyle = b.c;
      cx.fillRect(-b.w / 2, -b.h / 2, b.w, b.h);
      cx.restore();
    }
    if (bits.length) requestAnimationFrame(tickConfetti);
    else { cx.clearRect(0, 0, innerWidth, innerHeight); confettiRunning = false; }
  }

  /* ============ KONTROLLER ============ */
  function toggleSound() {
    soundOn = !soundOn;
    el.btnSound.setAttribute("aria-pressed", String(soundOn));
  }
  function toggleFullscreen() {
    const p = document.fullscreenElement ? document.exitFullscreen?.() : document.documentElement.requestFullscreen?.();
    p && p.catch && p.catch(() => {});
  }

  addEventListener("keydown", (e) => {
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    const sign = e.shiftKey ? -1 : 1;
    switch (e.code) {
      case "Space": e.preventDefault(); flashKey("Space"); reveal(); break;
      case "ArrowRight": e.preventDefault(); flashKey("ArrowRight"); next(); break;
      case "ArrowLeft": e.preventDefault(); flashKey("ArrowLeft"); prev(); break;
      case "KeyA": e.preventDefault(); addScore("red", sign); break;
      case "KeyD": e.preventDefault(); addScore("blue", sign); break;
      case "KeyF": e.preventDefault(); toggleFullscreen(); break;
      case "KeyM": e.preventDefault(); toggleSound(); break;
      case "KeyR": e.preventDefault(); requestReset(); break;
    }
  });

  $("btnRedPlus").addEventListener("click", () => addScore("red", 1));
  $("btnRedMinus").addEventListener("click", () => addScore("red", -1));
  $("btnBluePlus").addEventListener("click", () => addScore("blue", 1));
  $("btnBlueMinus").addEventListener("click", () => addScore("blue", -1));
  el.locked.addEventListener("click", reveal);
  $("btnReveal").addEventListener("click", reveal);
  $("btnNext").addEventListener("click", next);
  $("btnPrev").addEventListener("click", prev);
  el.btnSound.addEventListener("click", toggleSound);
  $("btnFullscreen").addEventListener("click", toggleFullscreen);
  el.btnReset.addEventListener("click", requestReset);
  $("btnBack").addEventListener("click", prev);
  $("btnAgain").addEventListener("click", resetGame);
  // Tıklanan düğme odakta kalırsa SPACE onu da tetikler; odağı hemen bırak
  document.addEventListener("click", (e) => { const b = e.target.closest("button"); b && b.blur(); });
  addEventListener("resize", fit);

  /* ============ AÇILIŞ ============ */
  fit();
  $("redScore").textContent = state.red;
  $("blueScore").textContent = state.blue;
  el.winner.hidden = !state.done;
  if (state.done) renderWinner();
  renderQuestion(1);
  const introEls = [...stage.querySelectorAll("[data-anim]")].filter((n) => !ticket.contains(n));
  timeline(sceneTweens(introEls)).play();
})();
