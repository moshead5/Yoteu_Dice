/* global Yacht */
(() => {
  const $ = s => document.querySelector(s);
  const C = Yacht.CATEGORIES;
  const DIFF_LABEL = { easy: '쉬움', normal: '보통', hard: '어려움' };
  const isFile = location.protocol === 'file:';
  const store = (area, k, v) => { try { const st = window[area]; if (v === undefined) return st.getItem(k); if (v === null) st.removeItem(k); else st.setItem(k, v); } catch (e) { return null; } };

  let ctrl = null;          // 현재 컨트롤러 (LocalRoom | RemoteRoom)
  let state = null;         // 마지막으로 받은 방 상태
  let prevGame = null;      // 애니메이션 비교용
  let resultShownFor = null;

  // ---------- 공통 유틸 ----------
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg; t.classList.remove('hidden');
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => t.classList.add('hidden'), 2600);
  }
  function show(id) {
    for (const s of document.querySelectorAll('.screen')) s.classList.add('hidden');
    $(id).classList.remove('hidden');
  }
  function esc(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  function myName() {
    const n = $('#name-input').value.trim().slice(0, 16);
    if (n) store('localStorage', 'yacht.name', n);
    return n;
  }

  // ---------- 솔로: 브라우저 안에서 도는 방 ----------
  class LocalRoom {
    constructor(name, bots, diff) {
      this.solo = true;
      this.myId = 'me';
      this.members = [{ id: 'me', name, isBot: false, connected: true }];
      for (let i = 1; i <= bots; i++) this.members.push({ id: 'bot' + i, name: `봇${i} (${DIFF_LABEL[diff]})`, isBot: true, difficulty: diff, connected: true });
      this.log = [];
      this.game = null;
      this.timer = null;
    }
    start() {
      this.game = Yacht.createGame(this.members.map(m => ({ id: m.id, name: m.name, isBot: m.isBot, difficulty: m.difficulty })));
      this.log = [{ text: `게임 시작! 순서: ${this.members.map(m => m.name).join(' → ')}` }];
      this.emit();
    }
    state() { return { hostId: 'me', members: this.members, game: this.game, log: this.log.slice(-30), shaking: this.shaking || null }; }
    emit() { onState(this.state()); this.schedule(); }
    scoreAndLog(cat) {
      const g = this.game, p = g.players[g.current];
      const pts = Yacht.score(g, cat);
      this.log.push({ text: `${p.name}: ${C.find(c => c.id === cat).name} ${pts}점` });
      if (g.phase === 'over') this.log.push({ text: `게임 종료! 승자: ${g.winners.map(i => g.players[i].name).join(', ')}` });
    }
    schedule() {
      clearTimeout(this.timer);
      const g = this.game;
      if (!g || g.phase !== 'playing' || !g.players[g.current].isBot) return;
      const wait = g.rollsLeft === Yacht.ROLLS_PER_TURN ? 900 : 1700; // 던지는 연출 시간 확보
      this.timer = setTimeout(() => {
        const p = g.players[g.current];
        const a = Yacht.botAction(g, p.difficulty);
        if (a.type === 'score') { this.scoreAndLog(a.cat); this.emit(); return; }
        if (a.type === 'hold') { Yacht.setHeld(g, a.held); this.emit(); }
        // 통 흔들기 → 던지기
        this.shaking = p.id; onState(this.state());
        this.timer = setTimeout(() => { this.shaking = null; Yacht.roll(g); this.emit(); }, 700);
      }, wait);
    }
    async act(a) {
      const g = this.game;
      try {
        if (a.type === 'start') { this.start(); return; }
        if (!g || g.players[g.current].id !== 'me') throw new Error('내 차례가 아닙니다');
        if (a.type === 'shake') { this.shaking = 'me'; onState(this.state()); return; }
        if (a.type === 'roll') { this.shaking = null; Yacht.roll(g); }
        else if (a.type === 'hold') Yacht.toggleHold(g, a.index);
        else if (a.type === 'score') this.scoreAndLog(a.cat);
        this.emit();
      } catch (e) { this.shaking = null; toast(e.message); onState(this.state()); }
    }
    close() { clearTimeout(this.timer); }
  }

  // ---------- 멀티: 서버 방 ----------
  class RemoteRoom {
    constructor(id, token) {
      this.solo = false;
      this.myId = id; this.token = token;
      this.es = new EventSource(`/events?id=${encodeURIComponent(id)}&token=${encodeURIComponent(token)}`);
      this.es.onmessage = ev => onState(JSON.parse(ev.data));
      this.es.onerror = () => {
        if (this.es.readyState === EventSource.CLOSED) { toast('서버 연결이 끊어졌습니다'); }
      };
    }
    async act(a) {
      try {
        const r = await fetch('/api/action', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...a, id: this.myId, token: this.token }) });
        const j = await r.json().catch(() => ({}));
        if (r.status === 401) { store('sessionStorage', 'yacht.session', null); toast(j.error); backToMenu(); return; }
        if (!r.ok) toast(j.error || '요청 실패');
      } catch (e) { toast('서버에 연결할 수 없습니다'); }
    }
    close() { this.es.close(); }
  }

  let shareUrl = location.origin;
  function loadShareUrl() {
    if (!/^(localhost|127\.|\[::1\])/.test(location.host)) return;
    fetch('/api/info').then(r => r.json()).then(j => {
      if (j.urls && j.urls.length) { shareUrl = j.urls.join('  '); if (state && !state.game) renderLobby(); }
    }).catch(() => {});
  }

  async function joinRemote(saved) {
    const name = saved ? '' : myName();
    if (!saved && !name) return toast('닉네임을 입력하세요');
    try {
      const r = await fetch('/api/join', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(saved || { name }) });
      const j = await r.json();
      if (!r.ok) { if (saved) { store('sessionStorage', 'yacht.session', null); return; } return toast(j.error); }
      store('sessionStorage', 'yacht.session', JSON.stringify(j));
      ctrl = new RemoteRoom(j.id, j.token);
      loadShareUrl();
    } catch (e) {
      if (!saved) toast('서버에 연결할 수 없습니다. node server.js 로 서버를 열었는지 확인하세요.');
    }
  }

  function backToMenu() {
    if (ctrl) ctrl.close();
    ctrl = null; state = null; prevGame = null; resultShownFor = null;
    $('#result-modal').classList.add('hidden');
    show('#screen-menu');
  }

  // ---------- 렌더링 ----------
  // ---------- 3D 탁자 / 흔들기 ----------
  let board = null, animating = false, localShake = null;
  function getBoard() {
    if (!board) {
      board = new Dice3D($('#board'), {
        onDieClick: i => { if (canHold()) ctrl.act({ type: 'hold', index: i }); },
        onCupDown: () => startShake(),
        canShake: () => canRoll(),
      });
    }
    return board;
  }
  function isMyTurn() { const g = state && state.game; return !!(g && g.phase === 'playing' && g.players[g.current].id === ctrl.myId); }
  function canRoll() { return isMyTurn() && state.game.rollsLeft > 0 && !animating; }
  function canHold() { const g = state.game; return isMyTurn() && g.rollsLeft > 0 && g.rollsLeft < Yacht.ROLLS_PER_TURN && !animating; }
  function startShake() {
    Sound.unlock();
    if (localShake || !canRoll()) return;
    localShake = { at: performance.now() };
    getBoard().shake(true); Sound.rattle(true);
    $('#btn-roll').classList.add('shaking');
    ctrl.act({ type: 'shake' });
  }
  function endShake() {
    if (!localShake || localShake.releasing) return;
    localShake.releasing = true;
    const wait = Math.max(0, 450 - (performance.now() - localShake.at));
    setTimeout(() => {
      localShake = null;
      Sound.rattle(false);
      $('#btn-roll').classList.remove('shaking');
      ctrl.act({ type: 'roll' });
    }, wait);
  }

  function sync3d(prev, s) {
    const g = s.game, b = getBoard();
    if (!g) { b.clear(); return; }
    const rolled = g.rollsLeft < Yacht.ROLLS_PER_TURN;
    const turnChanged = !prev || prev.current !== g.current || prev.round !== g.round || prev.phase !== g.phase;
    const rolledNow = prev && !turnChanged && g.phase === 'playing' && g.rollsLeft < prev.rollsLeft;
    // 점수 기록 효과음
    const lk = x => x && x.lastScored ? `${x.lastScored.player}:${x.lastScored.cat}:${x.round}` : '';
    if (prev && lk(g) && lk(g) !== lk(prev)) {
      const ls = g.lastScored, p = g.players[ls.player];
      const t = Yacht.totals(p.scores);
      const bonusNow = Yacht.CATEGORIES.find(c => c.id === ls.cat).upper && t.bonus && t.upper - ls.pts < Yacht.BONUS_THRESHOLD;
      if ((ls.cat === 'yacht' || ls.cat === 'largeStraight') && ls.pts || bonusNow) Sound.big(); else Sound.score(ls.pts);
    }
    if (rolledNow) {
      animating = true;
      b.shake(false); Sound.rattle(false);
      b.throwDice(g.dice, g.held).then(() => { animating = false; if (state && state.game) renderGame(); });
    } else if (turnChanged) {
      animating = false;
      if (rolled) b.setInstant(g.dice, g.held, true); else b.clear();
      if (g.phase === 'playing' && g.players[g.current].id === ctrl.myId && prev) setTimeout(() => Sound.myTurn(), 250);
    } else if (rolled && prev && prev.held.join() !== g.held.join()) {
      b.setHeld(g.held);
      Sound.hold(g.held.filter(Boolean).length > prev.held.filter(Boolean).length);
    }
    // 다른 사람(봇) 흔들기
    const otherShaking = s.shaking && s.shaking !== ctrl.myId && !rolledNow;
    if (otherShaking) { b.shake(true); Sound.rattle(true); }
    else if (!localShake) { b.shake(false); Sound.rattle(false); }
  }

  function onState(s) {
    const prev = prevGame;
    state = JSON.parse(JSON.stringify(s));
    const me = state.members.find(m => m.id === ctrl.myId);
    if (!me && !ctrl.solo) { store('sessionStorage', 'yacht.session', null); toast('방에서 나왔습니다'); backToMenu(); return; }
    if (state.game) { show('#screen-game'); sync3d(prev, state); renderGame(); }
    else { if (board) board.clear(); show('#screen-lobby'); renderLobby(); $('#result-modal').classList.add('hidden'); resultShownFor = null; }
    prevGame = state.game;
  }

  function renderLobby() {
    const isHost = state.hostId === ctrl.myId;
    $('#share-url').textContent = shareUrl;
    $('#member-list').innerHTML = state.members.map(m => `
      <li>
                <span class="name">${esc(m.name)}</span>
        ${m.id === state.hostId ? '<span class="badge host">방장</span>' : ''}
        ${m.id === ctrl.myId ? '<span class="badge me">나</span>' : ''}
        ${!m.connected ? '<span class="badge off">끊김</span>' : ''}
        ${isHost && m.id !== ctrl.myId ? `<button class="small" data-kick="${m.id}">내보내기</button>` : ''}
      </li>`).join('');
    $('#host-controls').classList.toggle('hidden', !isHost);
    $('#wait-host').classList.toggle('hidden', isHost);
    $('#btn-add-bot').disabled = state.members.length >= (state.maxPlayers || 6);
    $('#btn-start').disabled = state.members.length < 2;
    $('#btn-start').textContent = state.members.length < 2 ? '2명 이상 필요 (봇 추가 가능)' : '게임 시작';
  }

  function renderGame() {
    const g = state.game;
    const cur = g.players[g.current];
    const myTurn = g.phase === 'playing' && cur.id === ctrl.myId;
    const rolled = g.rollsLeft < Yacht.ROLLS_PER_TURN;
    const rolledVisible = rolled && !animating;
    const meIdx = g.players.findIndex(p => p.id === ctrl.myId);

    $('#round-info').textContent = g.phase === 'over' ? '게임 종료' : `라운드 ${g.round} / ${Yacht.ROUNDS}`;
    const banner = $('#turn-banner');
    banner.classList.toggle('mine', myTurn);
    banner.textContent = g.phase === 'over' ? '게임 종료!' : myTurn ? '내 차례!' : `${cur.name}의 차례${meIdx < 0 ? ' (관전 중)' : ''}`;

    getBoard().clickable = canHold();
    const rb = $('#btn-roll');
    rb.disabled = !myTurn || g.rollsLeft === 0 || animating;
    rb.textContent = g.phase === 'over' ? '게임 종료' : myTurn ? (g.rollsLeft === 0 ? '족보를 선택하세요' : `던지기 (${g.rollsLeft}회 남음)`) : (state.shaking ? `${cur.name}: 통 흔드는 중` : '상대 차례');
    $('#hold-hint').textContent = !myTurn || animating ? '' : !rolled ? '버튼이나 주사위 통을 누르고 있다가 떼세요 (Space 키도 가능)' : g.rollsLeft > 0 ? '탁자 위 주사위를 눌러 고정하고 다시 던지거나, 점수판에서 족보를 고르세요' : '점수판에서 기록할 족보를 고르세요';

    renderSheet(g, myTurn && rolledVisible, rolledVisible);
    $('#log').innerHTML = state.log.slice().reverse().map(l => `<div>${esc(l.text)}</div>`).join('');

    if (g.phase === 'over') showResult(g);
  }

  function renderSheet(g, canPick, showPreview) {
    const lastKey = g.lastScored ? `${g.lastScored.player}:${g.lastScored.cat}` : '';
    const prevLast = prevGame && prevGame.lastScored ? `${prevGame.lastScored.player}:${prevGame.lastScored.cat}` : '';
    const fresh = lastKey && lastKey !== prevLast;
    const head = `<thead><tr><th>족보</th>${g.players.map((p, i) => `<th class="${i === g.current && g.phase === 'playing' ? 'turn' : ''}">${esc(p.name)}${p.id === ctrl.myId ? ' (나)' : ''}</th>`).join('')}</tr></thead>`;
    const rows = [];
    const cell = (p, i, cat) => {
      const v = p.scores[cat];
      const isCur = i === g.current && g.phase === 'playing';
      if (v !== null) {
        const just = fresh && g.lastScored.player === i && g.lastScored.cat === cat;
        return `<td class="${isCur ? 'turn ' : ''}${just ? 'just' : ''}">${v}</td>`;
      }
      if (isCur && showPreview) {
        const pv = Yacht.scoreFor(cat, g.dice);
        if (canPick) return `<td class="turn preview pick${pv ? '' : ' zero'}" data-cat="${cat}" title="여기에 기록">${pv}</td>`;
        return `<td class="turn preview${pv ? '' : ' zero'}">${pv}</td>`;
      }
      return `<td class="${isCur ? 'turn' : ''}"></td>`;
    };
    C.forEach((c, idx) => {
      rows.push(`<tr class="${idx === 5 ? 'sep' : ''}"><td><span class="cat-name">${c.name}</span><span class="cat-desc">${c.desc}</span></td>${g.players.map((p, i) => cell(p, i, c.id)).join('')}</tr>`);
      if (idx === 5) {
        rows.push(`<tr class="sub"><td>소계 (63점↑ 보너스)</td>${g.players.map(p => `<td>${Yacht.totals(p.scores).upper} / 63</td>`).join('')}</tr>`);
        rows.push(`<tr class="sub sep"><td>보너스 +35</td>${g.players.map(p => `<td>${Yacht.totals(p.scores).bonus || (Yacht.totals(p.scores).upper >= 63 ? 35 : '')}</td>`).join('')}</tr>`);
      }
    });
    rows.push(`<tr class="total"><td>총점</td>${g.players.map(p => `<td>${Yacht.totals(p.scores).total}</td>`).join('')}</tr>`);
    $('#sheet').innerHTML = head + '<tbody>' + rows.join('') + '</tbody>';
  }

  function showResult(g) {
    const key = JSON.stringify(g.players.map(p => p.scores));
    if (resultShownFor === key) return;
    resultShownFor = key;
    const ranked = g.players.map((p, i) => ({ p, i, t: Yacht.totals(p.scores).total })).sort((a, b) => b.t - a.t);
    const iWon = g.winners.some(i => g.players[i].id === ctrl.myId);
    $('#result-title').textContent = iWon ? (g.winners.length > 1 ? '공동 우승!' : '승리!') : '게임 종료';
    $('#result-list').innerHTML = ranked.map(r => `<li class="${g.winners.includes(r.i) ? 'win' : ''}">${esc(r.p.name)}${r.p.id === ctrl.myId ? ' (나)' : ''} — ${r.t}점</li>`).join('');
    const isHost = ctrl.solo || state.hostId === ctrl.myId;
    $('#btn-again').classList.toggle('hidden', !isHost);
    $('#btn-menu').textContent = ctrl.solo ? '메뉴로' : isHost ? '대기실로' : '점수판 보기';
    setTimeout(() => { $('#result-modal').classList.remove('hidden'); Sound.win(iWon); }, 900);
  }

  // ---------- 이벤트 ----------
  $('#name-input').value = store('localStorage', 'yacht.name') || '';
  if (isFile) {
    $('#btn-multi').disabled = true;
    $('#multi-note').textContent = '멀티플레이는 방장이 node server.js 로 서버를 연 뒤 그 주소로 접속해야 합니다.';
  }
  $('#btn-solo').onclick = () => {
    const name = myName() || '플레이어';
    ctrl = new LocalRoom(name, Number($('#solo-bots').value), $('#solo-diff').value);
    ctrl.start();
  };
  $('#btn-multi').onclick = () => joinRemote();
  $('#btn-add-bot').onclick = () => ctrl.act({ type: 'addBot', difficulty: $('#bot-diff').value });
  $('#btn-start').onclick = () => ctrl.act({ type: 'start', shuffle: $('#chk-shuffle').checked });
  $('#btn-leave').onclick = async () => { await ctrl.act({ type: 'leave' }); store('sessionStorage', 'yacht.session', null); backToMenu(); };
  $('#btn-copy').onclick = () => navigator.clipboard.writeText(shareUrl.split(' ')[0]).then(() => toast('주소를 복사했습니다'), () => toast(shareUrl));
  $('#member-list').onclick = e => { const id = e.target.dataset.kick; if (id) ctrl.act({ type: 'kick', target: id }); };
  $('#btn-roll').addEventListener('pointerdown', e => { e.preventDefault(); startShake(); });
  window.addEventListener('pointerup', () => endShake());
  window.addEventListener('pointercancel', () => endShake());
  window.addEventListener('blur', () => endShake());
  $('#btn-mute').onclick = () => { Sound.setMuted(!Sound.muted); updateMute(); };
  function updateMute() { $('#btn-mute').textContent = Sound.muted ? '소리 꺼짐' : '소리 켜짐'; }
  updateMute();
  document.addEventListener('pointerdown', () => Sound.unlock(), { once: true });
  $('#sheet').onclick = e => {
    const td = e.target.closest('td.pick');
    if (td) ctrl.act({ type: 'score', cat: td.dataset.cat });
  };
  $('#btn-exit').onclick = async () => {
    const btn = $('#btn-exit');
    if (state && state.game && state.game.phase === 'playing' && !btn.dataset.armed) {
      btn.dataset.armed = '1'; btn.textContent = '한 번 더 누르면 나가기';
      setTimeout(() => { delete btn.dataset.armed; btn.textContent = '메뉴'; }, 3000);
      return;
    }
    delete btn.dataset.armed; btn.textContent = '메뉴';
    if (!ctrl.solo) { await ctrl.act({ type: 'leave' }); store('sessionStorage', 'yacht.session', null); }
    backToMenu();
  };
  $('#btn-again').onclick = () => { $('#result-modal').classList.add('hidden'); resultShownFor = null; ctrl.act({ type: 'start', shuffle: true }); };
  $('#btn-menu').onclick = () => {
    $('#result-modal').classList.add('hidden');
    if (ctrl.solo) backToMenu();
    else if (state.hostId === ctrl.myId) ctrl.act({ type: 'toLobby' });
  };
  document.addEventListener('keydown', e => {
    if (!state || !state.game || e.target.tagName === 'INPUT') return;
    if (e.code === 'Space') { e.preventDefault(); if (!e.repeat) startShake(); }
    if (/^Digit[1-5]$/.test(e.code) && canHold()) ctrl.act({ type: 'hold', index: Number(e.code.slice(5)) - 1 });
  });
  document.addEventListener('keyup', e => { if (e.code === 'Space') endShake(); });

  document.addEventListener('click', e => { if (e.target.closest('button') && !e.target.closest('#btn-roll')) Sound.click(); });

  // 규칙
  $('#rules-table').innerHTML = C.map(c => `<tr><td>${c.name}</td><td>${c.desc}</td></tr>`).join('');
  const openRules = () => $('#rules-modal').classList.remove('hidden');
  $('#btn-rules').onclick = openRules;
  $('#btn-rules2').onclick = openRules;
  $('#btn-rules-close').onclick = () => $('#rules-modal').classList.add('hidden');

  // 새로고침 시 멀티 세션 복구
  const saved = store('sessionStorage', 'yacht.session');
  if (saved && !isFile) joinRemote(JSON.parse(saved));
})();
