/* global THREE, Sound */
// 3D 탁자 + 주사위 통 + 주사위 연출
(function (root) {
  const UP = new THREE.Vector3(0, 1, 0);
  // BoxGeometry 면 순서: +x, -x, +y, -y, +z, -z  (마주보는 면 합 7)
  const FACE_VALUES = [2, 5, 1, 6, 3, 4];
  const FACE_NORMALS = [
    new THREE.Vector3(1, 0, 0), new THREE.Vector3(-1, 0, 0), new THREE.Vector3(0, 1, 0),
    new THREE.Vector3(0, -1, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 0, -1),
  ];
  const CUP_HOME = new THREE.Vector3(-5.1, 0, -0.6);
  const KEEP_Z = 3.15;
  const keepPos = i => new THREE.Vector3(-2.6 + i * 1.45, 0.5, KEEP_Z);

  function faceTexture(n) {
    const c = document.createElement('canvas');
    c.width = c.height = 256;
    const g = c.getContext('2d');
    const grad = g.createRadialGradient(128, 110, 30, 128, 128, 190);
    grad.addColorStop(0, '#ffffff'); grad.addColorStop(1, '#e9e3d4');
    g.fillStyle = grad; g.fillRect(0, 0, 256, 256);
    // 가장자리 음영으로 둥근 모서리 느낌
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

  // 값 n이 위를 보게 하는 회전 (yaw 추가)
  function quatFor(n, yaw) {
    const idx = FACE_VALUES.indexOf(n);
    const q = new THREE.Quaternion().setFromUnitVectors(FACE_NORMALS[idx], UP);
    const y = new THREE.Quaternion().setFromAxisAngle(UP, yaw);
    return y.multiply(q);
  }

  const ease = t => 1 - Math.pow(1 - t, 3);

  class Dice3D {
    constructor(container, opts) {
      this.el = container;
      this.opts = opts || {};
      this.clickable = false;
      this.anims = [];
      this.shaking = false;
      this.shakeT = 0;
      this.cupTilt = 0;          // 0 = 똑바로, 1 = 쏟는 중
      this.tableSpots = [];

      const r = this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
      r.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      r.shadowMap.enabled = true;
      r.shadowMap.type = THREE.PCFSoftShadowMap;
      container.appendChild(r.domElement);

      const s = this.scene = new THREE.Scene();
      this.camera = new THREE.PerspectiveCamera(38, 1, 0.1, 100);
      this.camera.position.set(0, 12.5, 8.2);
      this.camera.lookAt(0, 0, 0.6);

      s.add(new THREE.HemisphereLight(0xfff6e0, 0x20402f, 0.75));
      const sun = new THREE.DirectionalLight(0xffffff, 0.85);
      sun.position.set(-4, 12, 6);
      sun.castShadow = true;
      sun.shadow.mapSize.set(1024, 1024);
      Object.assign(sun.shadow.camera, { left: -9, right: 9, top: 9, bottom: -9 });
      s.add(sun);

      // 탁자
      const felt = new THREE.Mesh(new THREE.PlaneGeometry(22, 14), new THREE.MeshStandardMaterial({ map: feltTexture(), roughness: 1 }));
      felt.rotation.x = -Math.PI / 2;
      felt.receiveShadow = true;
      s.add(felt);
      // 보관 칸 표시
      const slotMat = new THREE.MeshBasicMaterial({ color: 0x0c3d2b, transparent: true, opacity: 0.55 });
      for (let i = 0; i < 5; i++) {
        const slot = new THREE.Mesh(new THREE.PlaneGeometry(1.25, 1.25), slotMat);
        slot.rotation.x = -Math.PI / 2;
        slot.position.copy(keepPos(i)).setY(0.01);
        s.add(slot);
      }
      // 나무 테두리
      const woodMat = new THREE.MeshStandardMaterial({ color: 0x6b3f22, roughness: 0.6 });
      const rail = (w, d, x, z) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, 0.6, d), woodMat); m.position.set(x, 0.3, z); m.castShadow = m.receiveShadow = true; s.add(m); };
      rail(16, 0.5, 0, -4.4); rail(16, 0.5, 0, 4.4); rail(0.5, 9.3, -7.75, 0); rail(0.5, 9.3, 7.75, 0);

      // 주사위 통
      const prof = [];
      prof.push(new THREE.Vector2(0, 0));
      prof.push(new THREE.Vector2(0.95, 0));
      prof.push(new THREE.Vector2(1.05, 0.15));
      prof.push(new THREE.Vector2(1.2, 2.3));
      prof.push(new THREE.Vector2(1.32, 2.4));
      prof.push(new THREE.Vector2(1.12, 2.45));
      prof.push(new THREE.Vector2(1.0, 2.3));
      prof.push(new THREE.Vector2(0.88, 0.25));
      prof.push(new THREE.Vector2(0, 0.25));
      const cupGeo = new THREE.LatheGeometry(prof, 40);
      const cupMat = new THREE.MeshStandardMaterial({ color: 0x7a1f1f, roughness: 0.55, metalness: 0.05, side: THREE.DoubleSide });
      const cup = new THREE.Mesh(cupGeo, cupMat);
      cup.castShadow = true;
      const band = new THREE.Mesh(new THREE.TorusGeometry(1.27, 0.06, 8, 40), new THREE.MeshStandardMaterial({ color: 0xd4a843, metalness: 0.7, roughness: 0.3 }));
      band.rotation.x = Math.PI / 2; band.position.y = 2.38;
      const band2 = band.clone(); band2.position.y = 0.2; band2.scale.setScalar(0.85);
      this.cup = new THREE.Group();
      this.cup.add(cup, band, band2);
      this.cup.position.copy(CUP_HOME);
      s.add(this.cup);

      // 주사위
      const mats = FACE_VALUES.map(v => new THREE.MeshStandardMaterial({ map: faceTexture(v), roughness: 0.35 }));
      const geo = new THREE.BoxGeometry(1, 1, 1);
      this.dice = [];
      for (let i = 0; i < 5; i++) {
        const m = new THREE.Mesh(geo, mats);
        m.castShadow = true;
        m.userData.index = i;
        m.visible = false;
        s.add(m);
        this.dice.push(m);
      }
      // 고정 표시 링
      this.rings = this.dice.map(() => {
        const ring = new THREE.Mesh(new THREE.RingGeometry(0.68, 0.76, 32), new THREE.MeshBasicMaterial({ color: 0x5aa8ff }));
        ring.rotation.x = -Math.PI / 2; ring.visible = false; s.add(ring);
        return ring;
      });

      this.ray = new THREE.Raycaster();
      this.mouse = new THREE.Vector2();
      const cv = r.domElement;
      cv.addEventListener('pointermove', e => {
        const hit = this.pick(e);
        cv.style.cursor = (hit !== null && this.clickable) || (this.hitCup(e) && this.opts.canShake && this.opts.canShake()) ? 'pointer' : 'default';
      });
      cv.addEventListener('pointerdown', e => {
        const hit = this.pick(e);
        if (hit !== null && this.clickable && this.opts.onDieClick) { this.opts.onDieClick(hit); return; }
        if (this.hitCup(e) && this.opts.onCupDown) { e.preventDefault(); this.opts.onCupDown(); }
      });

      this.ro = new ResizeObserver(() => this.resize());
      this.ro.observe(container);
      this.resize();
      this.last = performance.now();
      const loop = now => { this.tick(Math.min(0.05, (now - this.last) / 1000)); this.last = now; this.raf = requestAnimationFrame(loop); };
      this.raf = requestAnimationFrame(loop);
    }

    resize() {
      const w = this.el.clientWidth, h = this.el.clientHeight;
      if (!w || !h) return;
      this.renderer.setSize(w, h, false);
      this.camera.aspect = w / h;
      // 좁은 화면에서도 탁자 전체가 보이도록 거리 조정
      const k = Math.max(1, 1.45 / this.camera.aspect);
      this.camera.position.set(0, 14.5 * k, 6.2 * k);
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
      const hits = this.ray.intersectObjects(this.dice.filter(d => d.visible));
      return hits.length ? hits[0].object.userData.index : null;
    }
    hitCup(e) {
      this.setMouse(e);
      return this.ray.intersectObject(this.cup, true).length > 0;
    }

    // 겹치지 않는 탁자 위치 생성
    randomSpots() {
      const spots = [];
      for (let i = 0; i < 5; i++) {
        let p, tries = 0;
        do {
          p = new THREE.Vector3(-2.4 + Math.random() * 7.6, 0.5, -2.9 + Math.random() * 4.3);
          tries++;
        } while (tries < 200 && spots.some(q => q.distanceTo(p) < 1.6));
        spots.push(p);
      }
      return spots;
    }

    // 애니메이션 없이 즉시 배치
    setInstant(dice, held, rolled) {
      this.anims = [];
      if (!this.tableSpots.length) this.tableSpots = this.randomSpots();
      this.dice.forEach((m, i) => {
        m.visible = rolled;
        if (!rolled) return;
        const pos = held[i] ? keepPos(i) : this.tableSpots[i];
        m.position.copy(pos);
        m.quaternion.copy(quatFor(dice[i], held[i] ? 0 : (m.userData.yaw = m.userData.yaw ?? Math.random() * 6.28)));
        m.userData.value = dice[i];
        m.userData.held = held[i];
      });
      this.updateRings();
    }

    // 차례가 바뀌면 탁자의 주사위를 치운다
    clear() {
      this.anims = [];
      this.dice.forEach(m => { m.visible = false; m.userData.held = false; });
      this.tableSpots = [];
      this.updateRings();
    }

    // 고정 상태 변경 애니메이션
    setHeld(held) {
      this.dice.forEach((m, i) => {
        if (!m.visible || m.userData.held === held[i]) return;
        m.userData.held = held[i];
        const from = m.position.clone(), qFrom = m.quaternion.clone();
        const to = held[i] ? keepPos(i) : this.tableSpots[i];
        const qTo = quatFor(m.userData.value, held[i] ? 0 : m.userData.yaw || 0);
        this.tween(0.28, t => {
          const e = ease(t);
          m.position.lerpVectors(from, to, e);
          m.position.y = 0.5 + Math.sin(Math.PI * t) * 0.9;
          m.quaternion.copy(qFrom).slerp(qTo, e);
        });
      });
      this.updateRings();
    }

    updateRings() {
      this.dice.forEach((m, i) => { this.rings[i].visible = !!(m.visible && m.userData.held); this.rings[i].position.copy(keepPos(i)).setY(0.02); });
    }

    shake(on) { this.shaking = on; }

    // 고정 안 된 주사위를 통에서 던진다. 착지 후 resolve
    throwDice(dice, held) {
      return new Promise(resolve => {
        this.shaking = false;
        this.tableSpots = this.randomSpots();
        const mouth = new THREE.Vector3(-3.3, 2.2, -0.6);
        const free = [];
        this.dice.forEach((m, i) => {
          m.userData.value = dice[i];
          if (held[i] && m.visible) return;
          if (held[i]) { // 고정인데 화면에 없던 경우(재접속 등)
            m.visible = true; m.userData.held = true; m.position.copy(keepPos(i)); m.quaternion.copy(quatFor(dice[i], 0));
            return;
          }
          m.userData.held = false;
          m.visible = false;
          free.push(i);
        });
        this.updateRings();
        // 1) 통 기울이기
        this.tween(0.22, t => { this.cupTilt = ease(t); });
        setTimeout(() => {
          if (Sound) Sound.pour();
          let done = 0;
          free.forEach((i, k) => {
            const m = this.dice[i];
            const start = mouth.clone().add(new THREE.Vector3(Math.random() * 0.4, Math.random() * 0.4, (Math.random() - 0.5) * 0.8));
            const end = this.tableSpots[i];
            const yaw = m.userData.yaw = Math.random() * Math.PI * 2;
            const qEnd = quatFor(dice[i], yaw);
            const axis = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();
            const spin = (3 + Math.random() * 3) * Math.PI;
            const dur = 1.0 + Math.random() * 0.25;
            const hits = [0.42, 0.72, 0.9];
            let hitIdx = 0;
            setTimeout(() => {
              m.visible = true;
              this.tween(dur, t => {
                const e = ease(t);
                m.position.x = start.x + (end.x - start.x) * e;
                m.position.z = start.z + (end.z - start.z) * e;
                let y;
                if (t < 0.42) { const u = t / 0.42; y = (start.y - 0.5) * (1 - u) + 1.6 * u * (1 - u); }
                else if (t < 0.72) { const u = (t - 0.42) / 0.3; y = 0.75 * 4 * u * (1 - u); }
                else if (t < 0.9) { const u = (t - 0.72) / 0.18; y = 0.22 * 4 * u * (1 - u); }
                else y = 0;
                m.position.y = 0.5 + Math.max(0, y);
                const rem = Math.pow(1 - e, 2) * spin;
                m.quaternion.copy(qEnd).multiply(new THREE.Quaternion().setFromAxisAngle(axis, rem));
                while (hitIdx < hits.length && t >= hits[hitIdx]) {
                  if (Sound) Sound.land([1, 0.55, 0.25][hitIdx]);
                  hitIdx++;
                }
              }, () => { if (++done === free.length) finish(); });
            }, k * 45);
          });
          if (!free.length) finish();
        }, 220);
        // 3) 통 원위치
        setTimeout(() => this.tween(0.35, t => { this.cupTilt = 1 - ease(t); }), 650);
        const finish = () => { this.updateRings(); resolve(); };
      });
    }

    tween(dur, step, done) {
      this.anims.push({ t: 0, dur, step, done });
    }

    tick(dt) {
      // 통 흔들기/기울이기
      this.shakeT += dt;
      const c = this.cup;
      c.position.copy(CUP_HOME);
      c.rotation.set(0, 0, 0);
      if (this.shaking) {
        const t = this.shakeT * 22;
        c.position.x += Math.sin(t) * 0.25;
        c.position.z += Math.cos(t * 1.3) * 0.18;
        c.position.y += 0.6 + Math.abs(Math.sin(t * 0.5)) * 0.25;
        c.rotation.z = Math.sin(t) * 0.18;
        c.rotation.x = Math.cos(t * 1.3) * 0.12;
      }
      if (this.cupTilt > 0) {
        c.position.y += this.cupTilt * 1.6;
        c.position.x += this.cupTilt * 0.6;
        c.rotation.z = -this.cupTilt * 1.95;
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
