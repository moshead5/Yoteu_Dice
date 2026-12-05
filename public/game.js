// 야추 다이스 핵심 규칙 + 봇 AI (브라우저/Node 공용)
(function (root) {
  const CATEGORIES = [
    { id: 'ones', name: '에이스', desc: '1의 눈 합', upper: true, face: 1 },
    { id: 'twos', name: '듀스', desc: '2의 눈 합', upper: true, face: 2 },
    { id: 'threes', name: '트레이', desc: '3의 눈 합', upper: true, face: 3 },
    { id: 'fours', name: '포', desc: '4의 눈 합', upper: true, face: 4 },
    { id: 'fives', name: '파이브', desc: '5의 눈 합', upper: true, face: 5 },
    { id: 'sixes', name: '식스', desc: '6의 눈 합', upper: true, face: 6 },
    { id: 'choice', name: '초이스', desc: '주사위 5개 합' },
    { id: 'fourKind', name: '포 오브 어 카인드', desc: '같은 눈 4개 이상: 주사위 5개 합' },
    { id: 'fullHouse', name: '풀 하우스', desc: '같은 눈 3개 + 2개: 주사위 5개 합' },
    { id: 'smallStraight', name: '스몰 스트레이트', desc: '연속 4개: 15점' },
    { id: 'largeStraight', name: '라지 스트레이트', desc: '연속 5개: 30점' },
    { id: 'yacht', name: '요트', desc: '같은 눈 5개: 50점' },
  ];
  const UPPER_IDS = CATEGORIES.filter(c => c.upper).map(c => c.id);
  const BONUS_THRESHOLD = 63;
  const BONUS = 35;
  const ROLLS_PER_TURN = 3;
  const ROUNDS = CATEGORIES.length;

  function counts(dice) {
    const c = [0, 0, 0, 0, 0, 0, 0];
    for (const d of dice) c[d]++;
    return c;
  }
  const sum = a => a.reduce((s, x) => s + x, 0);

  function scoreFor(cat, dice) {
    const c = counts(dice);
    const total = sum(dice);
    const cat0 = CATEGORIES.find(x => x.id === cat);
    if (cat0 && cat0.upper) return c[cat0.face] * cat0.face;
    switch (cat) {
      case 'choice': return total;
      case 'fourKind': return c.some(n => n >= 4) ? total : 0;
      case 'fullHouse': return c.includes(3) && c.includes(2) ? total : 0;
      case 'smallStraight': {
        const has = f => c[f] > 0;
        const ok = [1, 2, 3].some(s => has(s) && has(s + 1) && has(s + 2) && has(s + 3));
        return ok ? 15 : 0;
      }
      case 'largeStraight': {
        const ok = [1, 2].some(s => [0, 1, 2, 3, 4].every(i => c[s + i] === 1));
        return ok ? 30 : 0;
      }
      case 'yacht': return c.some(n => n === 5) ? 50 : 0;
    }
    return 0;
  }

  function upperSum(scores) {
    return UPPER_IDS.reduce((s, id) => s + (scores[id] || 0), 0);
  }
  function totals(scores) {
    const upper = upperSum(scores);
    const bonus = upper >= BONUS_THRESHOLD ? BONUS : 0;
    const lower = CATEGORIES.filter(c => !c.upper).reduce((s, c) => s + (scores[c.id] || 0), 0);
    return { upper, bonus, lower, total: upper + bonus + lower };
  }
  function emptyScores() {
    const s = {};
    for (const c of CATEGORIES) s[c.id] = null;
    return s;
  }

  // ---------- 게임 상태 ----------
  function createGame(players) {
    return {
      phase: 'playing',
      players: players.map(p => ({ ...p, scores: emptyScores() })),
      current: 0,
      round: 1,
      dice: [1, 1, 1, 1, 1],
      held: [false, false, false, false, false],
      holdOrder: [],   // 고정한 순서 (앞칸부터)
      rollsLeft: ROLLS_PER_TURN,
      lastScored: null,
      winners: null,
    };
  }

  function randomDie(rng) { return 1 + Math.floor((rng || Math.random)() * 6); }

  function roll(g, rng) {
    if (g.phase !== 'playing') throw new Error('게임이 진행 중이 아닙니다');
    if (g.rollsLeft <= 0) throw new Error('더 이상 굴릴 수 없습니다');
    const first = g.rollsLeft === ROLLS_PER_TURN;
    g.dice = g.dice.map((d, i) => (!first && g.held[i] ? d : randomDie(rng)));
    if (first) { g.held = [false, false, false, false, false]; g.holdOrder = []; }
    g.rollsLeft--;
  }

  function toggleHold(g, i) {
    if (g.phase !== 'playing') throw new Error('게임이 진행 중이 아닙니다');
    if (g.rollsLeft === ROLLS_PER_TURN) throw new Error('먼저 주사위를 굴리세요');
    if (g.rollsLeft === 0) throw new Error('마지막 굴림 후에는 고정할 수 없습니다');
    if (i < 0 || i > 4) throw new Error('잘못된 주사위');
    g.held[i] = !g.held[i];
    syncOrder(g);
  }

  function syncOrder(g) {
    const order = (g.holdOrder || []).filter(i => g.held[i]);
    g.held.forEach((h, i) => { if (h && !order.includes(i)) order.push(i); });
    g.holdOrder = order;
  }

  function setHeld(g, held) {
    if (g.rollsLeft === ROLLS_PER_TURN || g.rollsLeft === 0) return;
    g.held = held.slice(0, 5).map(Boolean);
    syncOrder(g);
  }

  function score(g, cat) {
    if (g.phase !== 'playing') throw new Error('게임이 진행 중이 아닙니다');
    if (g.rollsLeft === ROLLS_PER_TURN) throw new Error('먼저 주사위를 굴리세요');
    const p = g.players[g.current];
    if (!(cat in p.scores)) throw new Error('잘못된 족보');
    if (p.scores[cat] !== null) throw new Error('이미 기록한 족보입니다');
    const pts = scoreFor(cat, g.dice);
    p.scores[cat] = pts;
    g.lastScored = { player: g.current, cat, pts, dice: g.dice.slice() };
    // 다음 차례
    g.held = [false, false, false, false, false];
    g.holdOrder = [];
    g.rollsLeft = ROLLS_PER_TURN;
    g.current++;
    if (g.current >= g.players.length) {
      g.current = 0;
      g.round++;
      if (g.round > ROUNDS) finish(g);
    }
    return pts;
  }

  function finish(g) {
    g.phase = 'over';
    g.round = ROUNDS;
    const ts = g.players.map(p => totals(p.scores).total);
    const best = Math.max(...ts);
    g.winners = ts.map((t, i) => (t === best ? i : -1)).filter(i => i >= 0);
  }

  // ---------- 봇 AI ----------
  // 남은 족보 중 "기대치 대비 이득"이 가장 큰 칸을 고른다.
  const BASELINE = {
    ones: 2, twos: 5, threes: 8, fours: 11, fives: 13, sixes: 16,
    choice: 22, fourKind: 9, fullHouse: 10, smallStraight: 9, largeStraight: 11, yacht: 8,
  };

  function categoryValue(scores, cat, dice) {
    const pts = scoreFor(cat, dice);
    let v = pts - BASELINE[cat];
    const c = CATEGORIES.find(x => x.id === cat);
    if (c.upper) {
      const up = upperSum(scores);
      if (up < BONUS_THRESHOLD) {
        // 3개 이상이면 보너스에 가까워지므로 가산, 적으면 감산
        const par = c.face * 3;
        v += (pts - par) * 0.6;
        if (up + pts >= BONUS_THRESHOLD) v += 25;
      }
    }
    if (cat === 'choice') v *= 0.6; // 초이스는 보험용으로 아껴둠
    return v;
  }

  function bestCategory(scores, dice) {
    let best = null, bestV = -Infinity;
    for (const c of CATEGORIES) {
      if (scores[c.id] !== null) continue;
      const v = categoryValue(scores, c.id, dice);
      if (v > bestV) { bestV = v; best = c.id; }
    }
    return { cat: best, value: bestV };
  }

  // 고정 마스크별 몬테카를로로 기대 가치 평가
  function bestHold(scores, dice, rollsLeft, samples, rng) {
    rng = rng || Math.random;
    let bestMask = 0, bestEV = -Infinity;
    const seen = new Set();
    for (let mask = 0; mask < 32; mask++) {
      // 같은 눈 조합의 중복 마스크는 건너뜀
      const key = dice.filter((_, i) => mask & (1 << i)).sort().join('');
      if (seen.has(key)) continue;
      seen.add(key);
      let tot = 0;
      for (let s = 0; s < samples; s++) {
        let d = dice.slice();
        let m = mask;
        for (let r = 0; r < rollsLeft; r++) {
          d = d.map((x, i) => (m & (1 << i) ? x : randomDie(rng)));
          if (r < rollsLeft - 1) m = greedyMask(d);
        }
        tot += bestCategory(scores, d).value;
      }
      const ev = tot / samples;
      if (ev > bestEV) { bestEV = ev; bestMask = mask; }
    }
    return [0, 1, 2, 3, 4].map(i => !!(bestMask & (1 << i)));
  }

  // 시뮬레이션 내부용 단순 고정 규칙: 가장 많은 눈(동률이면 큰 눈) 고정, 스트레이트 노림
  function greedyMask(d) {
    const c = counts(d);
    const uniq = new Set(d).size;
    if (uniq >= 4 && c[1] + c[6] < 2) {
      // 스트레이트 후보: 중복 하나씩만 고정
      const used = new Set(); let m = 0;
      d.forEach((x, i) => { if (!used.has(x)) { used.add(x); m |= 1 << i; } });
      return m;
    }
    let face = 6;
    for (let f = 6; f >= 1; f--) if (c[f] > c[face]) face = f;
    let m = 0;
    d.forEach((x, i) => { if (x === face) m |= 1 << i; });
    return m;
  }

  // 봇의 다음 행동: {type:'roll'} | {type:'hold', held} | {type:'score', cat}
  function botAction(g, difficulty) {
    const p = g.players[g.current];
    if (g.rollsLeft === ROLLS_PER_TURN) return { type: 'roll' };
    const now = bestCategory(p.scores, g.dice);
    if (g.rollsLeft === 0) return { type: 'score', cat: now.cat };
    // 요트/라지 스트레이트처럼 확정 고득점이면 바로 기록
    if (scoreFor('yacht', g.dice) && p.scores.yacht === null) return { type: 'score', cat: 'yacht' };
    if (scoreFor('largeStraight', g.dice) && p.scores.largeStraight === null) return { type: 'score', cat: 'largeStraight' };
    let held;
    if (difficulty === 'easy') {
      held = [0, 1, 2, 3, 4].map(i => !!(greedyMask(g.dice) & (1 << i)));
      if (Math.random() < 0.25) return { type: 'score', cat: now.cat };
    } else {
      const samples = difficulty === 'hard' ? 400 : 120;
      held = bestHold(p.scores, g.dice, g.rollsLeft, samples);
    }
    if (held.every(Boolean)) return { type: 'score', cat: now.cat };
    return { type: 'hold', held };
  }

  const api = {
    CATEGORIES, BONUS, BONUS_THRESHOLD, ROLLS_PER_TURN, ROUNDS,
    scoreFor, totals, upperSum, emptyScores, createGame, roll, toggleHold, setHeld, score, botAction,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Yacht = api;
})(typeof window !== 'undefined' ? window : globalThis);
