// WebAudio 합성 효과음 (외부 파일 없음)
(function (root) {
  let ctx = null, master = null, noiseBuf = null, muted = false, volume = 0.7, rattleTimer = null, lastHit = 0;
  try {
    muted = localStorage.getItem('yacht.muted') === '1';
    const v = parseFloat(localStorage.getItem('yacht.volume'));
    if (v >= 0 && v <= 1) volume = v;
  } catch (e) { /* 무시 */ }
  const level = () => (muted ? 0 : volume * volume * 0.9); // 귀에 자연스럽게 제곱 곡선

  function ensure() {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = level();
      master.connect(ctx.destination);
      noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 0.5, ctx.sampleRate);
      const d = noiseBuf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  }

  function noise(t, dur, type, freq, q, gain) {
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    src.playbackRate.value = 0.8 + Math.random() * 0.4;
    const f = ctx.createBiquadFilter();
    f.type = type; f.frequency.value = freq; f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f); f.connect(g); g.connect(master);
    src.start(t, Math.random() * 0.3); src.stop(t + dur + 0.02);
  }
  function tone(t, freq, dur, gain, type, endFreq) {
    const o = ctx.createOscillator();
    o.type = type || 'sine';
    o.frequency.setValueAtTime(freq, t);
    if (endFreq) o.frequency.exponentialRampToValueAtTime(endFreq, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(master);
    o.start(t); o.stop(t + dur + 0.02);
  }

  // 주사위끼리 / 통 벽에 부딪히는 소리
  function clack(t, strength) {
    noise(t, 0.035 + Math.random() * 0.03, 'bandpass', 2200 + Math.random() * 2800, 3 + Math.random() * 4, 0.35 * strength);
    tone(t, 900 + Math.random() * 900, 0.04, 0.05 * strength, 'triangle');
  }
  function cupThud(t, strength) {
    noise(t, 0.08, 'lowpass', 420, 1, 0.5 * strength);
    tone(t, 140 + Math.random() * 40, 0.09, 0.18 * strength, 'sine', 80);
  }

  const S = {
    unlock() { ensure(); },
    get muted() { return muted; },
    setMuted(m) {
      muted = m;
      try { localStorage.setItem('yacht.muted', m ? '1' : '0'); } catch (e) { /* 무시 */ }
      if (master) master.gain.value = level();
      if (m) S.rattle(false);
    },
    get volume() { return volume; },
    setVolume(v) {
      volume = Math.max(0, Math.min(1, v));
      try { localStorage.setItem('yacht.volume', String(volume)); } catch (e) { /* 무시 */ }
      if (master) master.gain.setTargetAtTime(level(), ctx.currentTime, 0.02);
    },
    // 손으로 흔들 때: 통의 가속도에 비례한 충돌음
    shakeHit(strength) {
      if (!ensure() || muted) return;
      const now = ctx.currentTime;
      if (now - lastHit < 0.035) return;
      lastHit = now;
      const n = 1 + Math.floor(Math.random() * 2 + strength * 2);
      for (let i = 0; i < n; i++) clack(now + Math.random() * 0.025, 0.35 + strength * 0.65);
      if (strength > 0.45 && Math.random() < 0.6) cupThud(now, strength);
    },
    // 주사위끼리 부딪힘 (탁자 위)
    knock(strength) {
      if (!ensure() || muted) return;
      clack(ctx.currentTime, Math.min(1, strength));
    },
    // 통 흔들기: 켜져 있는 동안 주사위 달그락 소리 반복
    rattle(on) {
      clearTimeout(rattleTimer); rattleTimer = null;
      if (!on || !ensure() || muted) return;
      if (on === 'soft') { /* 기본 */ }
      const step = () => {
        const t = ctx.currentTime;
        const n = 1 + Math.floor(Math.random() * 3);
        for (let i = 0; i < n; i++) clack(t + Math.random() * 0.03, 0.5 + Math.random() * 0.5);
        if (Math.random() < 0.35) cupThud(t, 0.5 + Math.random() * 0.4);
        rattleTimer = setTimeout(step, 45 + Math.random() * 55);
      };
      step();
    },
    // 통에서 쏟아질 때
    pour() {
      if (!ensure()) return;
      const t = ctx.currentTime;
      noise(t, 0.25, 'bandpass', 1200, 0.8, 0.15);
      for (let i = 0; i < 5; i++) clack(t + i * 0.025 + Math.random() * 0.02, 0.6);
    },
    // 탁자에 떨어지는 소리 (strength 0~1)
    land(strength) {
      if (!ensure()) return;
      const t = ctx.currentTime;
      noise(t, 0.05, 'bandpass', 1500 + Math.random() * 1500, 2, 0.45 * strength);
      noise(t, 0.09, 'lowpass', 350, 1, 0.55 * strength);
      tone(t, 190 + Math.random() * 60, 0.08, 0.15 * strength, 'sine', 90);
    },
    hold(on) {
      if (!ensure()) return;
      const t = ctx.currentTime;
      clack(t, 0.7);
      tone(t, on ? 660 : 520, 0.08, 0.08, 'triangle', on ? 880 : 400);
    },
    score(pts) {
      if (!ensure()) return;
      const t = ctx.currentTime;
      if (pts === 0) { tone(t, 220, 0.25, 0.12, 'triangle', 150); return; }
      tone(t, 784, 0.18, 0.12, 'triangle');
      tone(t + 0.08, 1175, 0.28, 0.1, 'triangle');
      noise(t, 0.05, 'highpass', 5000, 1, 0.06);
    },
    big() { // 요트 / 라지 스트레이트 / 보너스 달성
      if (!ensure()) return;
      const t = ctx.currentTime;
      [523, 659, 784, 1047, 1319].forEach((f, i) => tone(t + i * 0.08, f, 0.35, 0.11, 'triangle'));
      [1568, 2093].forEach((f, i) => tone(t + 0.45 + i * 0.06, f, 0.5, 0.06, 'sine'));
    },
    myTurn() {
      if (!ensure()) return;
      const t = ctx.currentTime;
      tone(t, 880, 0.12, 0.08, 'sine');
      tone(t + 0.1, 1320, 0.2, 0.08, 'sine');
    },
    click() {
      if (!ensure()) return;
      noise(ctx.currentTime, 0.03, 'bandpass', 3000, 2, 0.12);
    },
    win(won) {
      if (!ensure()) return;
      const t = ctx.currentTime;
      const notes = won ? [523, 659, 784, 1047, 784, 1047, 1319] : [392, 349, 330, 262];
      notes.forEach((f, i) => tone(t + i * 0.13, f, 0.4, 0.1, 'triangle'));
    },
  };
  root.Sound = S;
})(window);
