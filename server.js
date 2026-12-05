// 야추 다이스 멀티플레이 서버 (외부 의존성 없음, Node 18+)
// 실행: node server.js  [포트]   기본 포트 3000
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const Y = require('./public/game.js');

const PORT = Number(process.argv[2] || process.env.PORT || 3000);
const PUBLIC = path.join(__dirname, 'public');
const MAX_PLAYERS = 6;
const BOT_DELAY = 800;
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };

// ---------- 방 상태 (서버 하나 = 방 하나) ----------
const room = {
  members: [],   // {id, token, name, isBot, difficulty, conns:Set, connected, joinedAt}
  hostId: null,
  game: null,    // Y.createGame 결과 (players[i].id 로 멤버와 연결)
  shaking: null, // 지금 통을 흔드는 플레이어 id
  log: [],
  version: 0,
};
let botTimer = null;
const id6 = () => crypto.randomBytes(4).toString('hex');

function publicState() {
  return {
    version: room.version,
    hostId: room.hostId,
    maxPlayers: MAX_PLAYERS,
    members: room.members.map(m => ({ id: m.id, name: m.name, isBot: m.isBot, difficulty: m.difficulty, connected: m.isBot || m.connected })),
    game: room.game,
    shaking: room.shaking,
    log: room.log.slice(-30),
  };
}

function addLog(text) {
  room.log.push({ t: Date.now(), text });
  if (room.log.length > 100) room.log.shift();
}

function broadcast() {
  room.version++;
  const data = `data: ${JSON.stringify(publicState())}\n\n`;
  for (const m of room.members) for (const res of m.conns || []) res.write(data);
  scheduleBot();
}

function memberById(id) { return room.members.find(m => m.id === id); }

function ensureHost() {
  if (memberById(room.hostId) && !memberById(room.hostId).isBot) return;
  const h = room.members.find(m => !m.isBot && m.connected) || room.members.find(m => !m.isBot);
  room.hostId = h ? h.id : null;
  if (h) addLog(`${h.name} 님이 방장이 되었습니다.`);
}

function removeMember(id) {
  const m = memberById(id);
  if (!m) return;
  room.members = room.members.filter(x => x !== m);
  addLog(`${m.name} 님이 나갔습니다.`);
  if (room.game && room.game.phase === 'playing') {
    const gp = room.game.players.find(p => p.id === id);
    if (gp) { gp.left = true; gp.isBot = true; gp.difficulty = 'normal'; addLog(`${m.name} 님의 자리는 봇이 대신 진행합니다.`); }
  }
  // 사람이 아무도 없으면 방 초기화
  if (!room.members.some(x => !x.isBot)) { room.members = []; room.game = null; clearTimeout(botTimer); }
  ensureHost();
}

// ---------- 봇 / 부재 플레이어 자동 진행 ----------
function scheduleBot() {
  const g = room.game;
  const gp = g && g.phase === 'playing' ? g.players[g.current] : null;
  if (gp && gp.isBot && room.shaking === gp.id) return; // 흔드는 중: 던지기 타이머 유지
  clearTimeout(botTimer);
  if (!gp) return;
  const m = memberById(gp.id);
  const auto = gp.isBot || !m || !m.connected;
  if (!auto) return;
  // 접속이 끊긴 사람은 15초 기다린 뒤 대신 진행. 봇은 던지는 연출이 끝날 시간을 둔다
  const delay = !gp.isBot ? 15000 : g.rollsLeft === Y.ROLLS_PER_TURN ? BOT_DELAY : BOT_DELAY + 1900;
  botTimer = setTimeout(() => {
    if (room.game !== g || g.players[g.current] !== gp || g.phase !== 'playing') return;
    const a = Y.botAction(g, gp.difficulty || 'normal');
    if (a.type === 'score') { room.shaking = null; scoreAndLog(g, a.cat); broadcast(); return; }
    if (a.type === 'hold') Y.setHeld(g, a.held);
    room.shaking = gp.id;
    broadcast();
    botTimer = setTimeout(() => {
      if (room.game !== g || g.players[g.current] !== gp || g.phase !== 'playing') return;
      room.shaking = null;
      Y.roll(g);
      broadcast();
    }, 1100);
  }, delay);
}

function scoreAndLog(g, cat) {
  const p = g.players[g.current];
  const pts = Y.score(g, cat);
  const c = Y.CATEGORIES.find(x => x.id === cat);
  addLog(`${p.name}: ${c.name} ${pts}점`);
  if (g.phase === 'over') {
    const names = g.winners.map(i => g.players[i].name).join(', ');
    addLog(`게임 종료! 승자: ${names}`);
  }
}

// ---------- 액션 처리 ----------
function handleAction(me, body) {
  const g = room.game;
  const isHost = me.id === room.hostId;
  const myTurn = g && g.phase === 'playing' && g.players[g.current].id === me.id;
  switch (body.type) {
    case 'rename': {
      const name = cleanName(body.name);
      if (name) me.name = name;
      return;
    }
    case 'addBot': {
      if (!isHost) throw new Error('방장만 봇을 추가할 수 있습니다');
      if (g && g.phase === 'playing') throw new Error('게임 중에는 추가할 수 없습니다');
      if (room.members.length >= MAX_PLAYERS) throw new Error(`최대 ${MAX_PLAYERS}명입니다`);
      const diff = ['easy', 'normal', 'hard'].includes(body.difficulty) ? body.difficulty : 'normal';
      const n = room.members.filter(m => m.isBot).length + 1;
      const label = { easy: '쉬움', normal: '보통', hard: '어려움' }[diff];
      room.members.push({ id: id6(), name: `봇${n} (${label})`, isBot: true, difficulty: diff, conns: new Set() });
      return;
    }
    case 'kick': {
      if (!isHost) throw new Error('방장만 내보낼 수 있습니다');
      if (g && g.phase === 'playing') throw new Error('게임 중에는 내보낼 수 없습니다');
      const t = memberById(body.target);
      if (!t || t.id === me.id) return;
      for (const res of t.conns) res.end();
      removeMember(t.id);
      return;
    }
    case 'start': {
      if (!isHost) throw new Error('방장만 시작할 수 있습니다');
      if (g && g.phase === 'playing') throw new Error('이미 진행 중입니다');
      if (room.members.length < 2) throw new Error('2명 이상 필요합니다 (봇 추가 가능)');
      const order = room.members.slice();
      if (body.shuffle) order.sort(() => Math.random() - 0.5);
      room.shaking = null;
      room.game = Y.createGame(order.map(m => ({ id: m.id, name: m.name, isBot: m.isBot, difficulty: m.difficulty })));
      addLog(`게임 시작! 순서: ${order.map(m => m.name).join(' → ')}`);
      return;
    }
    case 'toLobby': {
      if (!isHost) throw new Error('방장만 가능합니다');
      room.game = null;
      addLog('대기실로 돌아왔습니다.');
      return;
    }
    case 'shake':
      if (!myTurn) throw new Error('내 차례가 아닙니다');
      if (g.rollsLeft <= 0) throw new Error('더 이상 굴릴 수 없습니다');
      room.shaking = body.on === false ? null : me.id;
      return;
    case 'roll':
      room.shaking = null;
      if (!myTurn) throw new Error('내 차례가 아닙니다');
      if (Array.isArray(body.held)) Y.setHeld(g, body.held);
      Y.roll(g);
      return;
    case 'hold':
      if (!myTurn) throw new Error('내 차례가 아닙니다');
      Y.toggleHold(g, Number(body.index));
      return;
    case 'score':
      if (!myTurn) throw new Error('내 차례가 아닙니다');
      room.shaking = null;
      scoreAndLog(g, String(body.cat));
      return;
    case 'leave':
      for (const res of me.conns) res.end();
      removeMember(me.id);
      return;
    default:
      throw new Error('알 수 없는 요청');
  }
}

function cleanName(s) {
  return String(s || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 16);
}

// ---------- HTTP ----------
function readJson(req) {
  return new Promise((resolve, reject) => {
    let buf = '';
    req.on('data', c => { buf += c; if (buf.length > 1e5) req.destroy(); });
    req.on('end', () => { try { resolve(buf ? JSON.parse(buf) : {}); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}
function send(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj));
}
function auth(body) {
  const m = memberById(body.id);
  if (!m || m.isBot || m.token !== body.token) return null;
  return m;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (req.method === 'POST' && url.pathname === '/api/join') {
      const body = await readJson(req);
      const existing = auth(body);
      if (existing) return send(res, 200, { id: existing.id, token: existing.token });
      const name = cleanName(body.name);
      if (!name) return send(res, 400, { error: '이름을 입력하세요' });
      const playing = room.game && room.game.phase === 'playing';
      if (!playing && room.members.length >= MAX_PLAYERS) return send(res, 400, { error: '방이 가득 찼습니다' });
      const m = { id: id6(), token: crypto.randomBytes(16).toString('hex'), name, isBot: false, conns: new Set(), connected: false, joinedAt: Date.now() };
      room.members.push(m);
      addLog(playing ? `${name} 님이 관전으로 들어왔습니다.` : `${name} 님이 들어왔습니다.`);
      ensureHost();
      broadcast();
      return send(res, 200, { id: m.id, token: m.token });
    }
    if (req.method === 'POST' && url.pathname === '/api/action') {
      const body = await readJson(req);
      const me = auth(body);
      if (!me) return send(res, 401, { error: '세션이 만료되었습니다. 다시 입장하세요.' });
      try { handleAction(me, body); } catch (e) { return send(res, 400, { error: e.message }); }
      broadcast();
      return send(res, 200, { ok: true });
    }
    if (req.method === 'GET' && url.pathname === '/api/info') {
      return send(res, 200, { urls: lanIps().map(ip => `http://${ip}:${PORT}`) });
    }
    if (req.method === 'GET' && url.pathname === '/events') {
      const me = auth({ id: url.searchParams.get('id'), token: url.searchParams.get('token') });
      if (!me) { res.writeHead(401); return res.end(); }
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
      res.write(`retry: 2000\n\n`);
      me.conns.add(res);
      const wasConnected = me.connected;
      me.connected = true;
      if (!wasConnected) { ensureHost(); broadcast(); }
      else res.write(`data: ${JSON.stringify(publicState())}\n\n`);
      const ping = setInterval(() => res.write(': ping\n\n'), 20000);
      req.on('close', () => {
        clearInterval(ping);
        me.conns.delete(res);
        if (me.conns.size === 0) {
          me.connected = false;
          setTimeout(() => {
            if (!memberById(me.id) || me.connected) return;
            // 대기실에선 30초 뒤 자동 퇴장, 게임 중엔 자리 유지(봇이 대신 진행)
            if (!room.game || room.game.phase !== 'playing') { removeMember(me.id); }
            else ensureHostIfGone(me);
            broadcast();
          }, 30000);
          broadcast();
        }
      });
      return;
    }
    if (req.method === 'GET') {
      let p = decodeURIComponent(url.pathname);
      if (p === '/') p = '/index.html';
      const file = path.normalize(path.join(PUBLIC, p));
      if (!file.startsWith(PUBLIC + path.sep)) { res.writeHead(403); return res.end(); }
      fs.readFile(file, (err, data) => {
        if (err) { res.writeHead(404); return res.end('Not found'); }
        res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
        res.end(data);
      });
      return;
    }
    res.writeHead(405); res.end();
  } catch (e) {
    send(res, 500, { error: '서버 오류' });
  }
});

function ensureHostIfGone(m) {
  if (room.hostId === m.id) {
    const h = room.members.find(x => !x.isBot && x.connected);
    if (h) { room.hostId = h.id; addLog(`${h.name} 님이 방장이 되었습니다.`); }
  }
}

function lanIps() {
  const ips = [];
  for (const list of Object.values(os.networkInterfaces())) for (const a of list || []) if (a.family === 'IPv4' && !a.internal) ips.push(a.address);
  return ips;
}

server.listen(PORT, '0.0.0.0', () => {
  const ips = lanIps();
  console.log('\n야추 다이스 서버가 열렸습니다!\n');
  console.log(`  방장(이 PC):   http://localhost:${PORT}`);
  for (const ip of ips) console.log(`  같은 네트워크: http://${ip}:${PORT}`);
  console.log('\n  다른 네트워크 친구는 공유기 포트포워딩(TCP ' + PORT + ') 후 공인 IP로 접속하세요.');
  console.log('  종료: Ctrl+C\n');
});
