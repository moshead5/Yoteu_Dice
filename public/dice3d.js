/* global THREE, Sound */
// 3D 탁자 + 주사위 통 + 주사위 (마우스로 통을 잡아 흔들고 놓으면 쏟아짐)
(function (root) {
  const V3 = THREE.Vector3, Q = THREE.Quaternion;
  const UP = new V3(0, 1, 0);
  // BoxGeometry 면 순서: +x, -x, +y, -y, +z, -z  (마주보는 면 합 7)
  const FACE_VALUES = [2, 5, 1, 6, 3, 4];
  const FACE_NORMALS = [new V3(1, 0, 0), new V3(-1, 0, 0), new V3(0, 1, 0), new V3(0, -1, 0), new V3(0, 0, 1), new V3(0, 0, -1)];
  const normalOf = v => FACE_NORMALS[FACE_VALUES.indexOf(v)];

  // 탁자 구역
  const TABLE = { minX: -7.25, maxX: 7.25, minZ: -4.15, maxZ: 4.15 };
  const DIVIDER_Z = 2.0;                       // 보관 칸 앞 칸막이
  const DIVIDER_END_X = 3.8;                   // 칸막이 오른쪽 끝 (그 옆은 통 자리)
  const CUP_SCALE = 0.95;
  const PLAY = { minX: TABLE.minX, maxX: TABLE.maxX, minZ: TABLE.minZ, maxZ: DIVIDER_Z - 0.08 };
  const CUP_HOME = new V3(5.35, 0, 2.98);        // 앞줄 오른쪽 통 자리 (탁자 위 주사위를 가리지 않음)
  const CUP_R = 1.45 * CUP_SCALE;              // 통 바닥 반지름(충돌용)
  const LIFT = 1.4;                            // 잡았을 때 들어올리는 높이
  const POUR_LIFT = 2.4;                       // 쏟을 때 통 바닥 높이
  const POUR_ANGLE = 1.78;                     // 쏟을 때 기울기 (약 102도)
  const CUP_LEN = 2.6, CUP_IN_R = 1.2;          // 통 안쪽 길이/반지름
  const EXIT_Y = CUP_LEN + 0.45;                // 이 높이(통 로컬)를 지나면 통 밖
  const keepPos = slot => new V3(-3.6 + slot * 1.32, DS / 2, 3.08);
  // 통 안 주사위 자리 (통 로컬 좌표)
  const CUP_SLOTS = [new V3(-0.42, 0.72, -0.4), new V3(0.44, 0.72, -0.36), new V3(-0.4, 0.72, 0.44), new V3(0.44, 0.73, 0.42), new V3(0.02, 1.62, 0.03)];

  const DS = 0.86;                             // 주사위 한 변 길이
  const ease = t => 1 - Math.pow(1 - t, 3);
  const smooth = t => t * t * (3 - 2 * t);

  function faceTexture(n) {
    const c = document.createElement('canvas');
    c.width = c.height = 256;
    const g = c.getContext('2d');
    const grad = g.createRadialGradient(128, 110, 30, 128, 128, 190);
    grad.addColorStop(0, '#ffffff'); grad.addColorStop(1, '#e6dfcf');
    g.fillStyle = grad; g.fillRect(0, 0, 256, 256);
    g.strokeStyle = 'rgba(120,105,80,.35)'; g.lineWidth = 14; g.strokeRect(0, 0, 256, 256);
    const P = { 1: [[1, 1]], 2: [[0, 0], [2, 2]], 3: [[0, 0], [1, 1], [2, 2]], 4: [[0, 0], [2, 0], [0, 2], [2, 2]], 5: [[0, 0], [2, 0], [1, 1], [0, 2], [2, 2]], 6: [[0, 0], [2, 0], [0, 1], [2, 1], [0, 2], [2, 2]] }[n];
    for (const [x, y] of P) {
      const cx = 56 + x * 72, cy = 56 + y * 72, r = n === 1 ? 30 : 22;
      g.fillStyle = n === 1 ? '#c0392b' : '#1d2b24';
      g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.fill();
      g.fillStyle = 'rgba(255,255,255,.18)';
      g.beginPath(); g.arc(cx - r * 0.3, cy - r * 0.3, r * 0.35, 0, Math.PI * 2); g.fill();
    }
    const t = new THREE.CanvasTexture(c);
    t.anisotropy = 4;
    return t;
  }
  function feltTexture() {
    const c = document.createElement('canvas');
    c.width = c.height = 512;
    const g = c.getContext('2d');
    g.fillStyle = '#17694b'; g.fillRect(0, 0, 512, 512);
    const img = g.getImageData(0, 0, 512, 512);
    for (let i = 0; i < img.data.length; i += 4) {
      const v = (Math.random() - 0.5) * 18;
      img.data[i] += v; img.data[i + 1] += v; img.data[i + 2] += v;
    }
    g.putImageData(img, 0, 0);
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(4, 4);
    return t;
  }
  // 값 n이 위를 보게 하는 회전
  function quatFor(n, yaw) {
    const q = new Q().setFromUnitVectors(normalOf(n), UP);
    return new Q().setFromAxisAngle(UP, yaw).multiply(q);
  }
  // 상자의 바닥 접촉 높이(회전에 따른 반높이)
  const _m = new THREE.Matrix4();
  function halfHeight(q) {
    _m.makeRotationFromQuaternion(q);
    const e = _m.elements;
    return DS / 2 * (Math.abs(e[1]) + Math.abs(e[5]) + Math.abs(e[9]));
  }
  // 가장 가까운 '한 면이 위' 자세와 그때 위를 보는 몸체 축
  function nearestUpright(q) {
    let best = 0, bestDot = -2;
    const inv = q.clone().invert();
    const upBody = UP.clone().applyQuaternion(inv);
    FACE_NORMALS.forEach((n, i) => { const d = n.dot(upBody); if (d > bestDot) { bestDot = d; best = i; } });
    const axisWorld = FACE_NORMALS[best].clone().applyQuaternion(q);
    const fix = new Q().setFromUnitVectors(axisWorld, UP);
    return { q: fix.multiply(q.clone()), face: best };
  }

  // ---------- 간이 물리 시뮬레이션 (결과를 미리 계산해서 재생) ----------
  function simulate(bodies) {
    const dt = 1 / 120, G = -32, frames = [], events = [];
    const n = bodies.length;
    for (let step = 0; step < 120 * 4; step++) {
      const t = step * dt;
      let allDone = true;
      for (const b of bodies) {
        if (t < b.t0) { allDone = false; continue; } // 아직 통 안에서 미끄러지는 중
        if (b.done) continue;
        allDone = false;
        b.v.y += G * dt;
        b.p.addScaledVector(b.v, dt);
        // 회전 적분
        const w = b.w, wl = w.length();
        if (wl > 1e-4) b.q.premultiply(new Q().setFromAxisAngle(w.clone().divideScalar(wl), wl * dt)).normalize();
        const h = halfHeight(b.q);
        const onFloor = b.p.y <= h + 0.01;
        if (b.p.y < h) {
          b.p.y = h;
          if (b.v.y < 0) {
            const impact = -b.v.y;
            if (impact > 2.2 && t - b.lastHit > 0.06) { events.push({ t, type: 'land', s: Math.min(1, impact / 14) }); b.lastHit = t; }
            b.v.y = impact > 1.5 ? impact * 0.38 : 0;
            // 바닥 충돌 시 미끄러짐 → 회전으로 일부 전환
            b.w.add(new V3(b.v.z, 0, -b.v.x).multiplyScalar(0.35));
            b.w.multiplyScalar(0.72);
            b.v.x *= 0.78; b.v.z *= 0.78;
          }
        }
        if (onFloor) {
          const f = Math.max(0, 1 - 2.6 * dt);
          b.v.x *= f; b.v.z *= f;
          b.w.multiplyScalar(Math.max(0, 1 - 2.2 * dt));
        }
        // 벽
        const r = DS / 2;
        const wall = (axis, min, max) => {
          if (b.p[axis] < min + r) { b.p[axis] = min + r; if (b.v[axis] < 0) { if (-b.v[axis] > 2) events.push({ t, type: 'wall', s: Math.min(1, -b.v[axis] / 12) }); b.v[axis] *= -0.5; b.w.multiplyScalar(0.85); } }
          if (b.p[axis] > max - r) { b.p[axis] = max - r; if (b.v[axis] > 0) { if (b.v[axis] > 2) events.push({ t, type: 'wall', s: Math.min(1, b.v[axis] / 12) }); b.v[axis] *= -0.5; b.w.multiplyScalar(0.85); } }
        };
        wall('x', PLAY.minX, PLAY.maxX);
        wall('z', PLAY.minZ, PLAY.maxZ);
        // 제자리로 돌아온 통 바닥(원기둥)과 충돌 (공중에서 나가는 동안은 무시)
        if (t > b.t0 + 0.6 && b.p.y < 2.6) {
          const dx = b.p.x - CUP_HOME.x, dz = b.p.z - CUP_HOME.z, d = Math.hypot(dx, dz), min = CUP_R + DS * 0.55;
          if (d < min && d > 1e-4) {
            const nx = dx / d, nz = dz / d;
            b.p.x = CUP_HOME.x + nx * min; b.p.z = CUP_HOME.z + nz * min;
            const vn = b.v.x * nx + b.v.z * nz;
            if (vn < 0) { b.v.x -= 1.5 * vn * nx; b.v.z -= 1.5 * vn * nz; }
          }
        }
        // 멈춤 처리: 느려지면 가까운 면으로 눕힌다
        const speed = Math.hypot(b.v.x, b.v.z);
        if (onFloor && Math.abs(b.v.y) < 0.5 && speed < 1.6 && b.w.length() < 9) {
          const up = nearestUpright(b.q);
          const k = Math.min(1, 9 * dt);
          b.q.slerp(up.q, k);
          b.w.multiplyScalar(0.86);
          b.v.x *= 0.94; b.v.z *= 0.94;
          if (b.q.angleTo(up.q) < 0.004 && speed < 0.04) {
            b.q.copy(up.q); b.p.y = DS / 2; b.v.set(0, 0, 0); b.w.set(0, 0, 0); b.done = true; b.face = up.face;
          }
        }
      }
      // 주사위끼리 충돌 (구 근사)
      for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
        const a = bodies[i], b = bodies[j];
        if (step * dt < a.t0 || step * dt < b.t0) continue;
        const d = new V3().subVectors(b.p, a.p), dist = d.length(), min = DS * 1.08;
        if (dist < min && dist > 1e-5) {
          d.divideScalar(dist);
          const push = (min - dist) / 2;
          a.p.addScaledVector(d, -push); b.p.addScaledVector(d, push);
          const rel = new V3().subVectors(b.v, a.v).dot(d);
          if (rel < 0) {
            const jimp = -(1 + 0.45) * rel / 2;
            a.v.addScaledVector(d, -jimp); b.v.addScaledVector(d, jimp);
            a.w.add(new V3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(-rel * 1.5));
            b.w.add(new V3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(-rel * 1.5));
            if (-rel > 1.5) events.push({ t: step * dt, type: 'knock', s: Math.min(1, -rel / 10) });
            a.done = b.done = false;
          }
        }
      }
      frames.push(bodies.map(b => ({ p: b.p.clone(), q: b.q.clone() })));
      if (allDone && step > 30) break;
    }
    // 시간 초과 시 강제로 눕힘
    for (const b of bodies) {
      if (!b.done) { const up = nearestUpright(b.q); b.q.copy(up.q); b.p.y = DS / 2; b.face = up.face; }
    }
    frames.push(bodies.map(b => ({ p: b.p.clone(), q: b.q.clone() })));
    return { frames, events, dt };
  }

  class Dice3D {
    constructor(container, opts) {
      this.el = container;
      this.opts = opts || {};
      this.clickable = false;
      this.anims = [];
      this.mode = 'idle';            // idle | grab | auto | pour | fly
      this.result = null;
      this.cupPos = CUP_HOME.clone();
      this.cupTarget = CUP_HOME.clone();
      this.cupVel = new V3();
      this.cupQuat = new Q();
      this.cupLift = 0;
      this.time = 0;

      const r = this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
      r.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      r.shadowMap.enabled = true;
      r.shadowMap.type = THREE.PCFSoftShadowMap;
      container.appendChild(r.domElement);

      const s = this.scene = new THREE.Scene();
      this.camera = new THREE.PerspectiveCamera(38, 1, 0.1, 100);

      s.add(new THREE.HemisphereLight(0xfff6e0, 0x20402f, 0.75));
      const sun = new THREE.DirectionalLight(0xffffff, 0.85);
      sun.position.set(-4, 14, 6);
      sun.castShadow = true;
      sun.shadow.mapSize.set(1024, 1024);
      Object.assign(sun.shadow.camera, { left: -10, right: 10, top: 10, bottom: -10 });
      s.add(sun);

      const felt = new THREE.Mesh(new THREE.PlaneGeometry(22, 14), new THREE.MeshStandardMaterial({ map: feltTexture(), roughness: 1 }));
      felt.rotation.x = -Math.PI / 2;
      felt.receiveShadow = true;
      s.add(felt);
      const slotMat = new THREE.MeshBasicMaterial({ color: 0x0c3d2b, transparent: true, opacity: 0.55 });
      for (let i = 0; i < 5; i++) {
        const slot = new THREE.Mesh(new THREE.PlaneGeometry(1.14, 1.14), slotMat);
        slot.rotation.x = -Math.PI / 2;
        slot.position.copy(keepPos(i)).setY(0.01);
        s.add(slot);
      }
      const woodMat = new THREE.MeshStandardMaterial({ color: 0x6b3f22, roughness: 0.6 });
      const rail = (w, h, d, x, z) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), woodMat); m.position.set(x, h / 2, z); m.castShadow = m.receiveShadow = true; s.add(m); };
      rail(16, 0.6, 0.5, 0, -4.4); rail(16, 0.6, 0.5, 0, 4.4); rail(0.5, 0.6, 9.3, -7.75, 0); rail(0.5, 0.6, 9.3, 7.75, 0);
      rail(DIVIDER_END_X - TABLE.minX, 0.22, 0.14, (DIVIDER_END_X + TABLE.minX) / 2, DIVIDER_Z);
      // 통 자리 받침
      const dock = new THREE.Mesh(new THREE.CircleGeometry(1.45, 40), new THREE.MeshBasicMaterial({ color: 0x0c3d2b, transparent: true, opacity: 0.55 }));
      dock.rotation.x = -Math.PI / 2; dock.position.set(CUP_HOME.x, 0.01, CUP_HOME.z); s.add(dock);

      // 주사위 통
      const prof = [[0, 0], [1.3, 0], [1.38, 0.15], [1.55, 2.5], [1.66, 2.6], [1.45, 2.64], [1.38, 2.5], [1.2, 0.25], [0, 0.25]].map(([x, y]) => new THREE.Vector2(x, y));
      const cup = new THREE.Mesh(new THREE.LatheGeometry(prof, 48), new THREE.MeshStandardMaterial({ color: 0x7a1f1f, roughness: 0.55, side: THREE.DoubleSide }));
      cup.castShadow = true;
      const inner = new THREE.Mesh(new THREE.CircleGeometry(1.2, 40), new THREE.MeshStandardMaterial({ color: 0x3a0d0d, roughness: 1 }));
      inner.rotation.x = -Math.PI / 2; inner.position.y = 0.26; inner.receiveShadow = true;
      const gold = new THREE.MeshStandardMaterial({ color: 0xd4a843, metalness: 0.7, roughness: 0.3 });
      const band = new THREE.Mesh(new THREE.TorusGeometry(1.6, 0.07, 8, 48), gold);
      band.rotation.x = Math.PI / 2; band.position.y = 2.57;
      const band2 = new THREE.Mesh(new THREE.TorusGeometry(1.36, 0.06, 8, 48), gold);
      band2.rotation.x = Math.PI / 2; band2.position.y = 0.2;
      this.cup = new THREE.Group();
      this.cup.add(cup, inner, band, band2);
      this.cup.scale.setScalar(CUP_SCALE);
      s.add(this.cup);

      const mats = FACE_VALUES.map(v => new THREE.MeshStandardMaterial({ map: faceTexture(v), roughness: 0.35 }));
      const geo = new THREE.BoxGeometry(DS, DS, DS);
      this.dice = [];
      for (let i = 0; i < 5; i++) {
        const m = new THREE.Mesh(geo, mats);
        m.castShadow = true;
        m.userData = { index: i, loc: 'cup', localQ: this.randQ(), jitter: new V3(), jv: new V3(), value: 1 };
        s.add(m);
        this.dice.push(m);
      }

      this.ray = new THREE.Raycaster();
      this.mouse = new THREE.Vector2();
      const cv = r.domElement;
      cv.addEventListener('pointermove', e => {
        if (this.mode === 'grab') { this.dragTo(e); return; }
        const hit = this.pick(e);
        cv.style.cursor = (hit !== null && this.clickable) ? 'pointer' : this.canGrab() && this.hitCup(e) ? 'grab' : 'default';
      });
      cv.addEventListener('pointerdown', e => {
        if (this.mode === 'idle' && this.canGrab() && this.hitCup(e)) {
          e.preventDefault();
          cv.setPointerCapture(e.pointerId);
          this.grab(e);
          return;
        }
        const hit = this.pick(e);
        if (hit !== null && this.clickable && this.opts.onDieClick) this.opts.onDieClick(hit);
      });
      const up = () => { if (this.mode === 'grab') this.release(); };
      cv.addEventListener('pointerup', up);
      cv.addEventListener('pointercancel', up);
      window.addEventListener('blur', up);

      this.ro = new ResizeObserver(() => this.resize());
      this.ro.observe(container);
      this.resize();
      this.placeCupDice(true);
      this.last = performance.now();
      const loop = now => { this.tick(Math.min(0.05, (now - this.last) / 1000)); this.last = now; this.raf = requestAnimationFrame(loop); };
      this.raf = requestAnimationFrame(loop);
    }

    randQ() { return new Q().setFromEuler(new THREE.Euler(Math.random() * 6.3, Math.random() * 6.3, Math.random() * 6.3)); }
    canGrab() { return !!(this.opts.canGrab && this.opts.canGrab()); }

    resize() {
      const w = this.el.clientWidth, h = this.el.clientHeight;
      if (!w || !h) return;
      this.renderer.setSize(w, h, false);
      this.camera.aspect = w / h;
      const k = Math.max(1, 1.45 / this.camera.aspect);
      this.camera.position.set(0, 15.6 * k, 6.6 * k);
      this.camera.lookAt(0, 0, 0.35);
      this.camera.updateProjectionMatrix();
    }
    setMouse(e) {
      const rc = this.renderer.domElement.getBoundingClientRect();
      this.mouse.set(((e.clientX - rc.left) / rc.width) * 2 - 1, -((e.clientY - rc.top) / rc.height) * 2 + 1);
      this.ray.setFromCamera(this.mouse, this.camera);
    }
    pick(e) {
      this.setMouse(e);
      const hits = this.ray.intersectObjects(this.dice.filter(d => d.visible && d.userData.loc !== 'cup'));
      return hits.length ? hits[0].object.userData.index : null;
    }
    hitCup(e) {
      this.setMouse(e);
      return this.ray.intersectObject(this.cup, true).length > 0;
    }

    // ----- 통 잡기 / 흔들기 / 놓기 -----
    grab(e) {
      this.mode = 'grab';
      this.shakeDist = 0;
      this.grabAt = performance.now();
      this.renderer.domElement.style.cursor = 'grabbing';
      this.gatherFree();
      this.dragTo(e);
      if (this.opts.onGrab) this.opts.onGrab();
    }
    dragTo(e) {
      this.setMouse(e);
      const plane = new THREE.Plane(UP, -LIFT - 0.6);
      const p = new V3();
      if (!this.ray.ray.intersectPlane(plane, p)) return;
      p.x = Math.max(TABLE.minX + 1.3, Math.min(TABLE.maxX - 1.3, p.x));
      p.z = Math.max(TABLE.minZ + 1.0, Math.min(DIVIDER_Z - 1.2, p.z));
      p.y = 0;
      this.cupTarget.copy(p);
    }
    release() {
      const held = performance.now() - this.grabAt;
      this.renderer.domElement.style.cursor = 'default';
      if (this.shakeDist < 2.5 && held < 500) {
        // 거의 흔들지 않음: 내려놓기
        this.mode = 'idle';
        this.cupTarget.copy(CUP_HOME);
        if (this.opts.onCancel) this.opts.onCancel();
        return;
      }
      // 놓는 방향 = 마지막 움직임 방향 (느리면 탁자 중앙 쪽)
      const v = new V3(this.cupVel.x, 0, this.cupVel.z);
      const toCenter = new V3(1.5 - this.cupPos.x, 0, -0.9 - this.cupPos.z).normalize();
      let dir = v.length() > 3 ? v.normalize().lerp(toCenter, 0.35).normalize() : toCenter;
      this.startPour(dir, this.cupVel.clone());
      if (this.opts.onRelease) this.opts.onRelease();
    }

    // 다른 사람/봇 차례: 자동으로 흔드는 연출
    autoShake(on) {
      if (on) {
        if (this.mode !== 'idle') return;
        this.mode = 'auto';
        this.autoT = 0;
        this.gatherFree();
        Sound.rattle(true);
      } else if (this.mode === 'auto') {
        this.mode = 'idle';
        Sound.rattle(false);
        this.cupTarget.copy(CUP_HOME);
      }
    }

    // 탁자 위(고정 안 된) 주사위를 통으로 모은다
    gatherFree() {
      const ud = this.dice.map(d => d.userData);
      this.dice.forEach((m, i) => {
        if (ud[i].loc !== 'table') return;
        ud[i].loc = 'gather';
        const from = m.position.clone(), qf = m.quaternion.clone();
        ud[i].localQ = this.randQ();
        this.tween(0.32 + i * 0.03, t => {
          const target = this.cupSlotWorld(i);
          const e = smooth(t);
          m.position.lerpVectors(from, target, e);
          m.position.y += Math.sin(Math.PI * t) * 2.2;
          m.quaternion.copy(qf).slerp(this.cup.quaternion.clone().multiply(ud[i].localQ), e);
        }, () => { ud[i].loc = 'cup'; Sound.shakeHit(0.4); });
      });
    }
    cupSlotWorld(i) {
      return CUP_SLOTS[i].clone().add(this.dice[i].userData.jitter).applyMatrix4(this.cup.matrixWorld);
    }

    startPour(dir, vel) {
      this.mode = 'pour';
      Sound.rattle(false);
      this.pourDir = dir.clone().setY(0).normalize();
      this.pourVel = vel || new V3();
      this.pourT = 0;
      this.launched = false;
      this.untiltAt = Infinity;
      // 입구 앞쪽이 탁자 안쪽에 오도록 통 위치를 잡는다
      const reach = CUP_LEN * CUP_SCALE * Math.sin(POUR_ANGLE) + 1.0;
      const mouth = this.cupPos.clone().addScaledVector(this.pourDir, reach);
      mouth.x = Math.max(PLAY.minX + 1.2, Math.min(PLAY.maxX - 1.2, mouth.x));
      mouth.z = Math.max(PLAY.minZ + 1.0, Math.min(PLAY.maxZ - 1.0, mouth.z));
      this.pourBase = mouth.addScaledVector(this.pourDir, -reach).setY(0);
      this.pourFrom = this.cupPos.clone();
      this.pourQuatFrom = this.cupQuat.clone();
      this.pourLiftFrom = this.cupLift;
      this.tiltAxis = new V3().crossVectors(UP, this.pourDir).normalize();
    }

    // 서버 결과 도착: 쏟기를 시작(또는 진행 중인 쏟기에 결과 연결)
    roll(dice, held, holdOrder) {
      this.result = { dice, held, holdOrder };
      return new Promise(resolve => {
        this.onLanded = resolve;
        if (this.mode === 'idle' || this.mode === 'auto') {
          Sound.rattle(false);
          const toCenter = new V3(1.5 - this.cupPos.x, 0, -0.9 - this.cupPos.z).normalize();
          this.startPour(toCenter, new V3());
        } else if (this.mode === 'grab') {
          this.release();
        }
      });
    }

    launch() {
      this.launched = true;
      const { dice } = this.result;
      Sound.pour();
      const bodies = [], idx = [], slides = [];
      this.cup.updateMatrixWorld(true);
      const axis = UP.clone().applyQuaternion(this.cup.quaternion).normalize();   // 통 바닥→입구 방향
      const side = new V3().crossVectors(axis, UP).normalize();
      let k = 0;
      this.dice.forEach((m, i) => {
        if (m.userData.loc !== 'cup' && m.userData.loc !== 'gather') return;
        m.userData.loc = 'fly';
        // 통 안 출발점 → 입구 밖 지점 (통 로컬 좌표, 반지름 안쪽으로 제한)
        const from = CUP_SLOTS[i].clone().add(m.userData.jitter);
        const r = Math.hypot(from.x, from.z), maxR = CUP_IN_R - DS * 0.6 / CUP_SCALE;
        const sc = r > maxR ? maxR / r : 1;
        const to = new V3(from.x * sc * 0.8, EXIT_Y, from.z * sc * 0.8);
        // 아래쪽(통 벽 바닥 쪽)에 있던 주사위가 먼저 나옴
        const order = from.clone().applyQuaternion(this.cup.quaternion).y;
        const t0 = 0.12 + Math.max(0, order + 0.6) * 0.06 + k * 0.035 + Math.random() * 0.03;
        k++;
        const p = to.clone().applyMatrix4(this.cup.matrixWorld);
        const q = this.cup.quaternion.clone().multiply(m.userData.localQ);
        const v = axis.clone().multiplyScalar(3.2 + Math.random() * 2.2)
          .addScaledVector(side, (Math.random() - 0.5) * 2.4)
          .addScaledVector(this.pourVel, 0.15);
        const w = new V3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize().multiplyScalar(10 + Math.random() * 12);
        bodies.push({ p, v, w, q, lastHit: -1, done: false, t0 });
        slides.push({ from, to, q: m.userData.localQ.clone(), t0 });
        idx.push(i);
      });
      const sim = simulate(bodies);
      const fixes = idx.map((i, j) => new Q().setFromUnitVectors(normalOf(dice[i]), FACE_NORMALS[bodies[j].face]));
      const lastOut = Math.max(0, ...slides.map(x => x.t0));
      this.untiltAt = this.pourT + lastOut + 0.12;
      this.fly = { sim, idx, fixes, slides, t: 0, ev: 0 };
      this.mode = 'fly';
    }

    finishFly() {
      const { sim, idx, fixes } = this.fly;
      const last = sim.frames[sim.frames.length - 1];
      idx.forEach((i, k) => {
        const m = this.dice[i];
        m.position.copy(last[k].p).setY(DS / 2);
        m.quaternion.copy(last[k].q).multiply(fixes[k]);
        m.userData.loc = 'table';
        m.userData.tablePos = m.position.clone();
        m.userData.tableQ = m.quaternion.clone();
      });
      this.fly = null;
      this.mode = 'idle';
      this.cupTarget.copy(CUP_HOME);
      const res = this.result;
      this.result = null;
      this.dice.forEach((m, i) => { m.userData.value = res.dice[i]; });
      if (this.onLanded) { const f = this.onLanded; this.onLanded = null; f(); }
    }

    // ----- 고정 -----
    setHeld(held, holdOrder) {
      const order = holdOrder || held.map((h, i) => (h ? i : -1)).filter(i => i >= 0);
      this.dice.forEach((m, i) => {
        const ud = m.userData;
        if (ud.loc !== 'table' && ud.loc !== 'keep') return;
        const slot = order.indexOf(i);
        const to = held[i] ? keepPos(slot) : ud.tablePos;
        const qTo = held[i] ? quatFor(ud.value, 0) : ud.tableQ;
        if (!to || (ud.loc === (held[i] ? 'keep' : 'table') && m.position.distanceTo(to) < 0.01)) return;
        ud.loc = held[i] ? 'keep' : 'table';
        const from = m.position.clone(), qFrom = m.quaternion.clone();
        this.tween(0.28, t => {
          const e = ease(t);
          m.position.lerpVectors(from, to, e);
          m.position.y = DS / 2 + Math.sin(Math.PI * t) * 0.8;
          m.quaternion.copy(qFrom).slerp(qTo, e);
        });
      });
    }

    // ----- 즉시 배치 -----
    // rolled=false: 전부 통 안
    setInstant(dice, held, rolled, holdOrder) {
      this.anims = [];
      this.fly = null; this.result = null;
      if (this.mode !== 'grab') { this.mode = 'idle'; this.cupTarget.copy(CUP_HOME); }
      Sound.rattle(false);
      const order = holdOrder || [];
      const spots = this.randomSpots();
      this.dice.forEach((m, i) => {
        const ud = m.userData;
        ud.value = dice[i];
        if (!rolled) { ud.loc = 'cup'; ud.localQ = this.randQ(); return; }
        if (held[i]) {
          ud.loc = 'keep';
          m.position.copy(keepPos(order.includes(i) ? order.indexOf(i) : i));
          m.quaternion.copy(quatFor(dice[i], 0));
        } else {
          ud.loc = 'table';
          ud.tablePos = spots[i]; ud.tableQ = quatFor(dice[i], Math.random() * 6.28);
          m.position.copy(ud.tablePos); m.quaternion.copy(ud.tableQ);
        }
      });
      this.placeCupDice(true);
    }
    clear() { this.setInstant([1, 1, 1, 1, 1], [false, false, false, false, false], false); }

    randomSpots() {
      const spots = [];
      for (let i = 0; i < 5; i++) {
        let p, tries = 0;
        do { p = new V3(-5.5 + Math.random() * 11.5, DS / 2, -3.4 + Math.random() * 4.7); tries++; }
        while (tries < 200 && spots.some(q => q.distanceTo(p) < 1.45));
        spots.push(p);
      }
      return spots;
    }

    tween(dur, step, done) { this.anims.push({ t: 0, dur, step, done }); }

    // 통 안 주사위를 통에 붙여서 그린다
    placeCupDice(snap) {
      this.cup.updateMatrixWorld(true);
      this.dice.forEach((m, i) => {
        if (m.userData.loc !== 'cup') return;
        m.position.copy(this.cupSlotWorld(i));
        m.quaternion.copy(this.cup.quaternion).multiply(m.userData.localQ);
      });
    }

    tick(dt) {
      this.time += dt;
      const prevPos = this.cupPos.clone();
      const prevVel = this.cupVel.clone();
      let lift = 0, lean = new Q(), pouring = false;

      if (this.mode === 'grab') {
        // 손을 따라가기 (약간의 지연으로 무게감)
        this.cupPos.lerp(this.cupTarget, Math.min(1, dt * 22));
        lift = LIFT;
      } else if (this.mode === 'auto') {
        this.autoT += dt;
        const base = new V3(-3.2, 0, -1.2);
        const t = this.autoT * 15;
        this.cupTarget.set(base.x + Math.sin(t) * 0.7, 0, base.z + Math.cos(t * 1.3) * 0.5);
        this.cupPos.lerp(this.cupTarget, Math.min(1, dt * (this.autoT < 0.3 ? 8 : 25)));
        lift = LIFT;
      } else if (this.mode === 'pour' || (this.mode === 'fly' && this.pourT < this.untiltAt + 0.6)) {
        this.pourT += dt;
        pouring = true;
        // 0~0.3초: 입구가 탁자 안쪽을 향하도록 옮기며 들어 올리고 기울이기
        const e = smooth(Math.min(1, this.pourT / 0.3));
        let ang = e * POUR_ANGLE;
        let liftNow = this.pourLiftFrom + (POUR_LIFT - this.pourLiftFrom) * e;
        const base = this.pourFrom.clone().lerp(this.pourBase, e);
        if (this.pourT > this.untiltAt) {
          // 다 쏟은 뒤 세우면서 제자리로
          const u = smooth(Math.min(1, (this.pourT - this.untiltAt) / 0.6));
          ang *= 1 - u;
          liftNow = POUR_LIFT * (1 - u);
          base.lerp(CUP_HOME, u);
        }
        this.cupPos.copy(base);
        this.cupLift = liftNow;
        this.cupQuat.copy(this.pourQuatFrom).slerp(new Q(), e).premultiply(new Q().setFromAxisAngle(this.tiltAxis, ang));
        if (this.mode === 'pour' && !this.launched && this.pourT >= 0.3) {
          this.cup.position.copy(this.cupPos).setY(this.cupLift);
          this.cup.quaternion.copy(this.cupQuat);
          if (this.result) this.launch();
          else this.pourT = 0.3; // 결과가 올 때까지 기울인 채 대기
        }
      } else {
        this.cupPos.lerp(CUP_HOME, Math.min(1, dt * 7));
      }

      // 속도/가속도
      this.cupVel.copy(this.cupPos).sub(prevPos).divideScalar(Math.max(dt, 1e-3));
      const acc = this.cupVel.clone().sub(prevVel).length() / Math.max(dt, 1e-3);
      if (this.mode === 'grab') {
        this.shakeDist += this.cupPos.distanceTo(prevPos);
        if (acc > 60) Sound.shakeHit(Math.min(1, acc / 400));
      }
      // 이동 방향으로 살짝 기울기
      if (this.mode === 'grab' || this.mode === 'auto') {
        const lv = this.cupVel.clone().multiplyScalar(0.025);
        lean.setFromEuler(new THREE.Euler(Math.max(-0.4, Math.min(0.4, lv.z)), 0, Math.max(-0.4, Math.min(0.4, -lv.x))));
      }
      if (!pouring) {
        this.cupLift += (lift - this.cupLift) * Math.min(1, dt * 12);
        this.cupQuat.slerp(lean, Math.min(1, dt * 18));
      }
      this.cup.position.copy(this.cupPos).setY(this.cupLift);
      this.cup.quaternion.copy(this.cupQuat);
      this.cup.updateMatrixWorld(true);

      // 통 안 주사위 흔들림 (가속도에 반응)
      const shaking = this.mode === 'grab' || this.mode === 'auto';
      this.dice.forEach(m => {
        const ud = m.userData;
        if (ud.loc !== 'cup') return;
        if (shaking) {
          const kick = Math.min(1.5, acc / 250);
          ud.jv.add(new V3(Math.random() - 0.5, Math.random() - 0.3, Math.random() - 0.5).multiplyScalar(kick * 6 * dt * 10));
          if (kick > 0.2) ud.localQ.premultiply(new Q().setFromEuler(new THREE.Euler((Math.random() - 0.5) * kick, (Math.random() - 0.5) * kick, (Math.random() - 0.5) * kick)));
        }
        ud.jv.addScaledVector(ud.jitter, -60 * dt).multiplyScalar(Math.max(0, 1 - 8 * dt));
        ud.jitter.addScaledVector(ud.jv, dt).clampLength(0, 0.35);
        if (ud.jitter.y < 0) ud.jitter.y = 0;
      });
      this.placeCupDice();

      // 비행 재생
      if (this.fly) {
        const f = this.fly;
        f.t += dt;
        const fi = Math.min(f.sim.frames.length - 1, Math.floor(f.t / f.sim.dt));
        const frame = f.sim.frames[fi];
        f.idx.forEach((i, k) => {
          const m = this.dice[i], sl = f.slides[k];
          if (f.t < sl.t0) {
            const u = Math.pow(Math.min(1, f.t / sl.t0), 2); // 가속하며 미끄러짐
            m.position.copy(sl.from.clone().lerp(sl.to, u)).applyMatrix4(this.cup.matrixWorld);
            m.quaternion.copy(this.cup.quaternion).multiply(sl.q);
            return;
          }
          const blend = smooth(Math.min(1, (f.t - sl.t0) / 0.35));
          m.position.copy(frame[k].p);
          m.quaternion.copy(frame[k].q).multiply(new Q().slerp(f.fixes[k], blend));
        });
        while (f.ev < f.sim.events.length && f.sim.events[f.ev].t <= f.t) {
          const ev = f.sim.events[f.ev++];
          if (ev.type === 'land') Sound.land(ev.s); else Sound.knock(ev.s);
        }
        if (fi >= f.sim.frames.length - 1) this.finishFly();
      }

      for (const a of this.anims.slice()) {
        a.t += dt;
        const p = Math.min(1, a.t / a.dur);
        a.step(p);
        if (p >= 1) { this.anims.splice(this.anims.indexOf(a), 1); if (a.done) a.done(); }
      }
      this.renderer.render(this.scene, this.camera);
    }
  }
  root.Dice3D = Dice3D;
})(window);
