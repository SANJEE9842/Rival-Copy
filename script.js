/* ==========================================================================
   Rival Copy — 2D HTML5 Ghost Racing Game
   Clean, modular vanilla JavaScript architecture.
   ========================================================================== */

(() => {
  "use strict";

  const TOTAL_LAPS = 3;
  const FIXED_DT = 1 / 60;
  const STORAGE_PREFIX = "rival_copy_v1_";

  /* ------------------------------------------------------------------------
     Utils
     ------------------------------------------------------------------------ */
  const Utils = {
    clamp(val, min, max) {
      return Math.max(min, Math.min(max, val));
    },
    lerp(a, b, t) {
      return a + (b - a) * t;
    },
    lerpAngle(a, b, t) {
      let diff = b - a;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      return a + diff * t;
    },
    dist(ax, ay, bx, by) {
      return Math.hypot(bx - ax, by - ay);
    },
    formatTime(sec) {
      if (!Number.isFinite(sec) || sec < 0) return "--:--.--";
      const mins = Math.floor(sec / 60);
      const rem = sec - mins * 60;
      const whole = Math.floor(rem);
      const hundredths = Math.floor((rem - whole) * 100);
      return `${String(mins).padStart(2, "0")}:${String(whole).padStart(2, "0")}.${String(hundredths).padStart(2, "0")}`;
    },
    formatDelta(sec) {
      const sign = sec <= 0 ? "-" : "+";
      return `${sign}${Math.abs(sec).toFixed(2)}s`;
    },
    isTouchDevice() {
      return "ontouchstart" in window || navigator.maxTouchPoints > 0;
    },
  };

  /* ------------------------------------------------------------------------
     SoundEngine (Web Audio API procedural SFX)
     ------------------------------------------------------------------------ */
  class SoundEngine {
    constructor() {
      this.ctx = null;
      this.muted = false;
      this.engineOsc = null;
      this.engineGain = null;
      this.unlocked = false;
    }

    unlock() {
      if (this.unlocked) return;
      try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;
        this.ctx = new AudioCtx();
        this.unlocked = true;
        this._setupEngine();
      } catch {
        // Audio unsupported or blocked
      }
    }

    _setupEngine() {
      if (!this.ctx) return;
      this.engineOsc = this.ctx.createOscillator();
      this.engineGain = this.ctx.createGain();
      const filter = this.ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.value = 380;

      this.engineOsc.type = "sawtooth";
      this.engineOsc.frequency.value = 60;
      this.engineGain.gain.value = 0.0001;

      this.engineOsc.connect(filter);
      filter.connect(this.engineGain);
      this.engineGain.connect(this.ctx.destination);
      this.engineOsc.start();
    }

    setMuted(muted) {
      this.muted = muted;
      if (this.engineGain && this.ctx) {
        this.engineGain.gain.setTargetAtTime(muted ? 0.0001 : 0.02, this.ctx.currentTime, 0.05);
      }
    }

    toggleMute() {
      this.setMuted(!this.muted);
      return this.muted;
    }

    updateEngine(speedRatio, active, boosting) {
      if (!this.ctx || !this.engineOsc || !this.engineGain) return;
      const now = this.ctx.currentTime;
      if (this.muted || !active) {
        this.engineGain.gain.setTargetAtTime(0.0001, now, 0.06);
        return;
      }
      const targetFreq = 58 + speedRatio * 140 + (boosting ? 35 : 0);
      const targetVol = 0.018 + speedRatio * 0.025 + (boosting ? 0.015 : 0);
      this.engineOsc.frequency.setTargetAtTime(targetFreq, now, 0.05);
      this.engineGain.gain.setTargetAtTime(targetVol, now, 0.05);
    }

    beep(freq = 440, duration = 0.14, type = "triangle", volume = 0.08) {
      if (this.muted || !this.ctx) return;
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      gain.gain.setValueAtTime(volume, now);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + duration + 0.02);
    }

    lapChime() {
      this.beep(523.25, 0.12, "triangle", 0.09);
      setTimeout(() => this.beep(659.25, 0.14, "triangle", 0.09), 90);
      setTimeout(() => this.beep(783.99, 0.22, "triangle", 0.1), 180);
    }

    finishFanfare() {
      const notes = [523.25, 659.25, 783.99, 1046.5];
      notes.forEach((n, idx) => {
        setTimeout(() => this.beep(n, 0.22, "triangle", 0.1), idx * 100);
      });
    }

    bump() {
      this.beep(95, 0.09, "square", 0.05);
    }
  }

  /* ------------------------------------------------------------------------
     Track Definitions & Spline Builder
     ------------------------------------------------------------------------ */
  const TRACK_DEFS = {
    circuit: {
      id: "circuit",
      name: "Apex Circuit",
      roadWidth: 165,
      theme: {
        ground: "#15251f",
        groundAlt: "#1a2f27",
        road: "#2b323d",
        roadLine: "rgba(255,255,255,0.22)",
        kerbA: "#ef4444",
        kerbB: "#f8fafc",
        barrier: "#0f172a",
        accent: "#00e5ff",
      },
      controlPoints: [
        { x: 0, y: 0 },
        { x: 420, y: -10 },
        { x: 760, y: 120 },
        { x: 840, y: 420 },
        { x: 560, y: 640 },
        { x: 240, y: 500 },
        { x: 10, y: 660 },
        { x: -380, y: 620 },
        { x: -640, y: 360 },
        { x: -490, y: 70 },
      ],
      boostIndices: [0.16, 0.48, 0.82],
    },
    canyon: {
      id: "canyon",
      name: "Hairpin Canyon",
      roadWidth: 150,
      theme: {
        ground: "#2d1d17",
        groundAlt: "#3a261d",
        road: "#2c2a2e",
        roadLine: "rgba(255,214,153,0.26)",
        kerbA: "#f59e0b",
        kerbB: "#fef3c7",
        barrier: "#1c120d",
        accent: "#fb923c",
      },
      controlPoints: [
        { x: 0, y: 0 },
        { x: 460, y: 0 },
        { x: 780, y: -160 },
        { x: 980, y: 140 },
        { x: 760, y: 420 },
        { x: 360, y: 260 },
        { x: 180, y: 580 },
        { x: 520, y: 820 },
        { x: 0, y: 940 },
        { x: -520, y: 760 },
        { x: -320, y: 420 },
        { x: -620, y: 140 },
      ],
      boostIndices: [0.12, 0.36, 0.64, 0.88],
    },
    speedway: {
      id: "speedway",
      name: "Neon Speedway",
      roadWidth: 190,
      theme: {
        ground: "#0c1120",
        groundAlt: "#111930",
        road: "#1f2738",
        roadLine: "rgba(0,229,255,0.28)",
        kerbA: "#00e5ff",
        kerbB: "#ff4d8d",
        barrier: "#070b14",
        accent: "#ff4d8d",
      },
      controlPoints: [
        { x: 0, y: 0 },
        { x: 640, y: 0 },
        { x: 1020, y: 220 },
        { x: 980, y: 600 },
        { x: 540, y: 780 },
        { x: -40, y: 720 },
        { x: -580, y: 760 },
        { x: -960, y: 520 },
        { x: -920, y: 140 },
        { x: -500, y: -10 },
      ],
      boostIndices: [0.08, 0.33, 0.58, 0.84],
    },
  };

  function catmullRom(p0, p1, p2, p3, t) {
    const t2 = t * t;
    const t3 = t2 * t;
    return {
      x:
        0.5 *
        (2 * p1.x +
          (-p0.x + p2.x) * t +
          (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 +
          (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
      y:
        0.5 *
        (2 * p1.y +
          (-p0.y + p2.y) * t +
          (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 +
          (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3),
    };
  }

  class Track {
    constructor(def) {
      this.id = def.id;
      this.name = def.name;
      this.roadWidth = def.roadWidth;
      this.halfWidth = def.roadWidth / 2;
      this.theme = def.theme;
      this.points = [];
      this.cumLen = [];
      this.totalLength = 0;
      this.bounds = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity };
      this.boostPads = [];

      this._build(def.controlPoints, def.boostIndices);
    }

    _build(ctrl, boostIndices) {
      const n = ctrl.length;
      const samplesPerSeg = 26;
      for (let i = 0; i < n; i++) {
        const p0 = ctrl[(i - 1 + n) % n];
        const p1 = ctrl[i];
        const p2 = ctrl[(i + 1) % n];
        const p3 = ctrl[(i + 2) % n];
        for (let s = 0; s < samplesPerSeg; s++) {
          const pt = catmullRom(p0, p1, p2, p3, s / samplesPerSeg);
          this.points.push(pt);
        }
      }

      let acc = 0;
      for (let i = 0; i < this.points.length; i++) {
        const curr = this.points[i];
        const next = this.points[(i + 1) % this.points.length];
        const prev = this.points[(i - 1 + this.points.length) % this.points.length];
        if (i > 0) acc += Utils.dist(prev.x, prev.y, curr.x, curr.y);
        this.cumLen.push(acc);

        const angle = Math.atan2(next.y - prev.y, next.x - prev.x);
        curr.angle = angle;
        curr.nx = -Math.sin(angle);
        curr.ny = Math.cos(angle);

        this.bounds.minX = Math.min(this.bounds.minX, curr.x - this.roadWidth);
        this.bounds.maxX = Math.max(this.bounds.maxX, curr.x + this.roadWidth);
        this.bounds.minY = Math.min(this.bounds.minY, curr.y - this.roadWidth);
        this.bounds.maxY = Math.max(this.bounds.maxY, curr.y + this.roadWidth);
      }

      const last = this.points[this.points.length - 1];
      const first = this.points[0];
      this.totalLength = acc + Utils.dist(last.x, last.y, first.x, first.y);

      boostIndices.forEach((ratio) => {
        const idx = Math.floor(ratio * this.points.length) % this.points.length;
        const p = this.points[idx];
        this.boostPads.push({ x: p.x, y: p.y, angle: p.angle, radius: 34 });
      });
    }

    getClosestPoint(x, y) {
      let bestIdx = 0;
      let bestDistSq = Infinity;
      const pts = this.points;
      for (let i = 0; i < pts.length; i++) {
        const dx = x - pts[i].x;
        const dy = y - pts[i].y;
        const dSq = dx * dx + dy * dy;
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          bestIdx = i;
        }
      }
      return {
        index: bestIdx,
        point: pts[bestIdx],
        dist: Math.sqrt(bestDistSq),
        progress: bestIdx / pts.length,
      };
    }

    getStartPose() {
      const p = this.points[0];
      return { x: p.x, y: p.y, angle: p.angle };
    }
  }

  /* ------------------------------------------------------------------------
     Ghost Storage & Playback
     ------------------------------------------------------------------------ */
  const GhostStorage = {
    key(trackId) {
      return `${STORAGE_PREFIX}${trackId}`;
    },
    load(trackId) {
      try {
        const raw = localStorage.getItem(this.key(trackId));
        if (!raw) return null;
        return JSON.parse(raw);
      } catch {
        return null;
      }
    },
    save(trackId, data) {
      try {
        localStorage.setItem(this.key(trackId), JSON.stringify(data));
      } catch {
        // Ignore quota errors
      }
    },
  };

  class GhostRecorder {
    constructor() {
      this.samples = [];
      this.recordTimer = 0;
      this.interval = 0.04; // 25 Hz
    }

    reset() {
      this.samples = [];
      this.recordTimer = 0;
    }

    record(t, car, force = false) {
      if (!force && t - this.recordTimer < this.interval && this.samples.length > 0) return;
      this.recordTimer = t;
      this.samples.push([
        Number(t.toFixed(3)),
        Math.round(car.x * 10) / 10,
        Math.round(car.y * 10) / 10,
        Math.round(car.angle * 1000) / 1000,
        car.boosting ? 1 : 0,
      ]);
    }

    export() {
      return this.samples.slice();
    }
  }

  class GhostPlayer {
    constructor(samples) {
      this.samples = samples || [];
      this.active = this.samples.length >= 2;
      this.x = 0;
      this.y = 0;
      this.angle = 0;
      this.boosting = false;
      this.lastIdx = 0;
    }

    load(samples) {
      this.samples = samples || [];
      this.active = this.samples.length >= 2;
      this.lastIdx = 0;
      if (this.active) {
        const s = this.samples[0];
        this.x = s[1];
        this.y = s[2];
        this.angle = s[3];
        this.boosting = Boolean(s[4]);
      }
    }

    update(t) {
      if (!this.active) return;
      const arr = this.samples;
      const last = arr[arr.length - 1];
      if (t >= last[0]) {
        this.x = last[1];
        this.y = last[2];
        this.angle = last[3];
        this.boosting = Boolean(last[4]);
        return;
      }

      let i = this.lastIdx;
      while (i < arr.length - 2 && arr[i + 1][0] < t) i++;
      while (i > 0 && arr[i][0] > t) i--;
      this.lastIdx = i;

      const a = arr[i];
      const b = arr[i + 1];
      const span = b[0] - a[0] || 0.001;
      const u = Utils.clamp((t - a[0]) / span, 0, 1);

      this.x = Utils.lerp(a[1], b[1], u);
      this.y = Utils.lerp(a[2], b[2], u);
      this.angle = Utils.lerpAngle(a[3], b[3], u);
      this.boosting = Boolean(a[4]);
    }
  }

  /* ------------------------------------------------------------------------
     Input Manager (Keyboard + Touch)
     ------------------------------------------------------------------------ */
  class InputManager {
    constructor() {
      this.keys = {
        up: false,
        down: false,
        left: false,
        right: false,
        nitro: false,
      };
      this.onRestart = null;
      this.onPause = null;
      this.onMute = null;
      this._bindKeyboard();
      this._bindTouch();
    }

    _bindKeyboard() {
      const map = {
        ArrowUp: "up",
        KeyW: "up",
        ArrowDown: "down",
        KeyS: "down",
        ArrowLeft: "left",
        KeyA: "left",
        ArrowRight: "right",
        KeyD: "right",
        Space: "nitro",
        ShiftLeft: "nitro",
        ShiftRight: "nitro",
      };

      window.addEventListener("keydown", (e) => {
        if (map[e.code]) {
          this.keys[map[e.code]] = true;
          e.preventDefault();
        } else if (e.code === "KeyR" && !e.repeat && this.onRestart) {
          this.onRestart();
        } else if (e.code === "KeyP" && !e.repeat && this.onPause) {
          this.onPause();
        } else if (e.code === "KeyM" && !e.repeat && this.onMute) {
          this.onMute();
        }
      });

      window.addEventListener("keyup", (e) => {
        if (map[e.code]) {
          this.keys[map[e.code]] = false;
        }
      });

      window.addEventListener("blur", () => {
        Object.keys(this.keys).forEach((k) => (this.keys[k] = false));
      });
    }

    _bindTouch() {
      const bindings = [
        ["touch-steer-left", "left"],
        ["touch-steer-right", "right"],
        ["touch-gas", "up"],
        ["touch-brake", "down"],
        ["touch-nitro", "nitro"],
      ];

      bindings.forEach(([id, key]) => {
        const el = document.getElementById(id);
        if (!el) return;
        const down = (e) => {
          e.preventDefault();
          this.keys[key] = true;
          el.classList.add("active");
        };
        const up = (e) => {
          e.preventDefault();
          this.keys[key] = false;
          el.classList.remove("active");
        };
        el.addEventListener("touchstart", down, { passive: false });
        el.addEventListener("touchend", up, { passive: false });
        el.addEventListener("touchcancel", up, { passive: false });
        el.addEventListener("mousedown", down);
        el.addEventListener("mouseup", up);
        el.addEventListener("mouseleave", up);
      });
    }
  }

  /* ------------------------------------------------------------------------
     Visual FX: Particles & Skid Marks
     ------------------------------------------------------------------------ */
  class ParticleSystem {
    constructor() {
      this.items = [];
    }

    clear() {
      this.items = [];
    }

    spawn(x, y, vx, vy, color, size, life) {
      if (this.items.length > 260) this.items.shift();
      this.items.push({ x, y, vx, vy, color, size, life, maxLife: life });
    }

    update(dt) {
      for (let i = this.items.length - 1; i >= 0; i--) {
        const p = this.items[i];
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vx *= 0.94;
        p.vy *= 0.94;
        p.life -= dt;
        if (p.life <= 0) this.items.splice(i, 1);
      }
    }

    draw(ctx) {
      for (let i = 0; i < this.items.length; i++) {
        const p = this.items[i];
        const alpha = Math.max(0, p.life / p.maxLife);
        ctx.globalAlpha = alpha;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size * (0.4 + 0.6 * alpha), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }
  }

  class SkidMarks {
    constructor() {
      this.marks = [];
    }

    clear() {
      this.marks = [];
    }

    add(x1, y1, x2, y2, alpha = 0.25) {
      if (this.marks.length > 420) this.marks.shift();
      this.marks.push({ x1, y1, x2, y2, alpha });
    }

    draw(ctx) {
      ctx.lineWidth = 5;
      ctx.lineCap = "round";
      for (let i = 0; i < this.marks.length; i++) {
        const m = this.marks[i];
        ctx.strokeStyle = `rgba(10, 10, 12, ${m.alpha})`;
        ctx.beginPath();
        ctx.moveTo(m.x1, m.y1);
        ctx.lineTo(m.x2, m.y2);
        ctx.stroke();
      }
    }
  }

  /* ------------------------------------------------------------------------
     Car Entity
     ------------------------------------------------------------------------ */
  class Car {
    constructor(x, y, angle) {
      this.reset(x, y, angle);
      this.length = 44;
      this.width = 24;
    }

    reset(x, y, angle) {
      this.x = x;
      this.y = y;
      this.angle = angle;
      this.vx = 0;
      this.vy = 0;
      this.speed = 0;
      this.nitro = 100;
      this.boosting = false;
      this.drifting = false;
      this.offRoad = false;
      this.lastRearL = null;
      this.lastRearR = null;
      this.topSpeedKmh = 0;
    }

    update(dt, input, track, particles, skids, onBump) {
      const fx = Math.cos(this.angle);
      const fy = Math.sin(this.angle);
      const rx = -fy;
      const ry = fx;

      let forwardVel = this.vx * fx + this.vy * fy;
      let lateralVel = this.vx * rx + this.vy * ry;

      // Closest track check
      const closest = track.getClosestPoint(this.x, this.y);
      this.offRoad = closest.dist > track.halfWidth - 6;

      // Boost pad check
      for (let i = 0; i < track.boostPads.length; i++) {
        const pad = track.boostPads[i];
        if (Utils.dist(this.x, this.y, pad.x, pad.y) < pad.radius) {
          forwardVel = Math.max(forwardVel, 620);
          this.nitro = Math.min(100, this.nitro + 22 * dt);
          this.boosting = true;
        }
      }

      // Nitro logic
      const wantsNitro = input.nitro && this.nitro > 4 && input.up;
      this.boosting = wantsNitro;
      if (wantsNitro) {
        this.nitro = Math.max(0, this.nitro - 38 * dt);
      } else {
        const recharge = this.drifting ? 22 : 10;
        this.nitro = Math.min(100, this.nitro + recharge * dt);
      }

      // Acceleration / braking
      const maxSpeed = (this.offRoad ? 310 : 540) + (this.boosting ? 210 : 0);
      const accel = (this.offRoad ? 360 : 580) + (this.boosting ? 380 : 0);

      if (input.up) {
        forwardVel += accel * dt;
      } else if (input.down) {
        if (forwardVel > 20) forwardVel -= 760 * dt;
        else forwardVel -= 260 * dt;
      } else {
        forwardVel *= Math.pow(0.28, dt);
      }

      // Drag
      forwardVel = Utils.clamp(forwardVel, -200, maxSpeed);

      // Steering (scales with speed)
      const steerInput = (input.right ? 1 : 0) - (input.left ? 1 : 0);
      const speedFactor = Utils.clamp(Math.abs(forwardVel) / 160, 0, 1);
      const reverseDir = forwardVel >= -10 ? 1 : -1;
      const turnRate = 3.15 * speedFactor * reverseDir;
      this.angle += steerInput * turnRate * dt;

      // Lateral grip (drift feel)
      const grip = this.offRoad ? 5.2 : input.down ? 4.5 : 8.5;
      lateralVel *= Math.exp(-grip * dt);
      this.drifting = Math.abs(lateralVel) > 65 && Math.abs(forwardVel) > 150;

      // Recombine velocity
      const nfx = Math.cos(this.angle);
      const nfy = Math.sin(this.angle);
      const nrx = -nfy;
      const nry = nfx;
      this.vx = nfx * forwardVel + nrx * lateralVel;
      this.vy = nfy * forwardVel + nry * lateralVel;

      this.x += this.vx * dt;
      this.y += this.vy * dt;

      // Soft outer barrier collision
      const afterClosest = track.getClosestPoint(this.x, this.y);
      const maxOffset = track.halfWidth + 52;
      if (afterClosest.dist > maxOffset) {
        const dx = this.x - afterClosest.point.x;
        const dy = this.y - afterClosest.point.y;
        const inv = 1 / (afterClosest.dist || 1);
        this.x = afterClosest.point.x + dx * inv * maxOffset;
        this.y = afterClosest.point.y + dy * inv * maxOffset;
        this.vx *= 0.6;
        this.vy *= 0.6;
        if (onBump) onBump();
      }

      this.speed = Math.hypot(this.vx, this.vy);
      const kmh = Math.round(this.speed * 0.42);
      if (kmh > this.topSpeedKmh) this.topSpeedKmh = kmh;

      // Skid marks & particles
      const rearX = this.x - nfx * 15;
      const rearY = this.y - nfy * 15;
      const rearL = { x: rearX - nrx * 9, y: rearY - nry * 9 };
      const rearR = { x: rearX + nrx * 9, y: rearY + nry * 9 };

      if ((this.drifting || this.offRoad) && this.lastRearL && this.lastRearR) {
        skids.add(this.lastRearL.x, this.lastRearL.y, rearL.x, rearL.y, this.offRoad ? 0.14 : 0.28);
        skids.add(this.lastRearR.x, this.lastRearR.y, rearR.x, rearR.y, this.offRoad ? 0.14 : 0.28);
      }
      this.lastRearL = rearL;
      this.lastRearR = rearR;

      if (this.boosting) {
        particles.spawn(
          rearX + (Math.random() - 0.5) * 6,
          rearY + (Math.random() - 0.5) * 6,
          -nfx * 140 + (Math.random() - 0.5) * 50,
          -nfy * 140 + (Math.random() - 0.5) * 50,
          Math.random() > 0.4 ? "#00e5ff" : "#ffffff",
          5 + Math.random() * 3,
          0.22 + Math.random() * 0.12
        );
      } else if (this.drifting && Math.random() > 0.35) {
        particles.spawn(
          rearX + (Math.random() - 0.5) * 14,
          rearY + (Math.random() - 0.5) * 14,
          (Math.random() - 0.5) * 40,
          (Math.random() - 0.5) * 40,
          "rgba(220,230,240,0.65)",
          4 + Math.random() * 3,
          0.35
        );
      }

      return afterClosest;
    }

    draw(ctx, options = {}) {
      const { ghost = false, bodyColor = "#ff4d4d", accentColor = "#ffffff", x = this.x, y = this.y, angle = this.angle, boosting = this.boosting } = options;

      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(angle);

      if (ghost) {
        ctx.globalAlpha = 0.5;
        ctx.shadowColor = "#00e5ff";
        ctx.shadowBlur = 18;
      } else {
        // Ground shadow
        ctx.fillStyle = "rgba(0,0,0,0.38)";
        this._roundRect(ctx, -20, -10, 44, 24, 7);
        ctx.fill();
      }

      // Wheels
      ctx.fillStyle = ghost ? "#00e5ff" : "#11161f";
      ctx.fillRect(-15, -13, 11, 4);
      ctx.fillRect(-15, 9, 11, 4);
      ctx.fillRect(7, -13, 11, 4);
      ctx.fillRect(7, 9, 11, 4);

      // Chassis
      ctx.fillStyle = ghost ? "#00e5ff" : bodyColor;
      this._roundRect(ctx, -22, -11, 44, 22, 6);
      ctx.fill();

      // Racing stripe
      ctx.fillStyle = ghost ? "#e0f2fe" : accentColor;
      ctx.fillRect(-20, -2.5, 40, 5);

      // Windshield / cabin
      ctx.fillStyle = ghost ? "rgba(8,47,73,0.85)" : "#0f172a";
      this._roundRect(ctx, -7, -8, 16, 16, 4);
      ctx.fill();

      // Headlights
      ctx.fillStyle = "#fef08a";
      ctx.fillRect(19, -8, 3, 4);
      ctx.fillRect(19, 4, 3, 4);

      // Nitro glow exhaust
      if (boosting) {
        ctx.fillStyle = ghost ? "#38bdf8" : "#00e5ff";
        ctx.beginPath();
        ctx.moveTo(-22, -5);
        ctx.lineTo(-36 - Math.random() * 10, 0);
        ctx.lineTo(-22, 5);
        ctx.closePath();
        ctx.fill();
      }

      ctx.restore();
    }

    _roundRect(ctx, x, y, w, h, r) {
      ctx.beginPath();
      ctx.moveTo(x + r, y);
      ctx.arcTo(x + w, y, x + w, y + h, r);
      ctx.arcTo(x + w, y + h, x, y + h, r);
      ctx.arcTo(x, y + h, x, y, r);
      ctx.arcTo(x, y, x + w, y, r);
      ctx.closePath();
    }
  }

  /* ------------------------------------------------------------------------
     Minimap Renderer
     ------------------------------------------------------------------------ */
  class MinimapRenderer {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext("2d");
    }

    render(track, car, ghost) {
      const ctx = this.ctx;
      const w = this.canvas.width;
      const h = this.canvas.height;
      ctx.clearRect(0, 0, w, h);

      const b = track.bounds;
      const pad = 16;
      const scale = Math.min((w - pad * 2) / (b.maxX - b.minX), (h - pad * 2) / (b.maxY - b.minY));
      const ox = (w - (b.maxX - b.minX) * scale) / 2 - b.minX * scale;
      const oy = (h - (b.maxY - b.minY) * scale) / 2 - b.minY * scale;

      ctx.save();
      ctx.strokeStyle = "rgba(255,255,255,0.28)";
      ctx.lineWidth = 8;
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      ctx.beginPath();
      track.points.forEach((p, idx) => {
        const px = p.x * scale + ox;
        const py = p.y * scale + oy;
        if (idx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.closePath();
      ctx.stroke();

      // Start marker
      const sp = track.points[0];
      ctx.fillStyle = "#fff";
      ctx.beginPath();
      ctx.arc(sp.x * scale + ox, sp.y * scale + oy, 3, 0, Math.PI * 2);
      ctx.fill();

      // Ghost dot
      if (ghost && ghost.active) {
        ctx.fillStyle = "#00e5ff";
        ctx.beginPath();
        ctx.arc(ghost.x * scale + ox, ghost.y * scale + oy, 4.5, 0, Math.PI * 2);
        ctx.fill();
      }

      // Player dot
      ctx.fillStyle = "#ff4d4d";
      ctx.beginPath();
      ctx.arc(car.x * scale + ox, car.y * scale + oy, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#fff";
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.restore();
    }
  }

  /* ------------------------------------------------------------------------
     Main Game Controller
     ------------------------------------------------------------------------ */
  class Game {
    constructor() {
      this.canvas = document.getElementById("game-canvas");
      this.ctx = this.canvas.getContext("2d");
      this.minimap = new MinimapRenderer(document.getElementById("minimap-canvas"));
      this.sound = new SoundEngine();
      this.input = new InputManager();
      this.particles = new ParticleSystem();
      this.skids = new SkidMarks();
      this.recorder = new GhostRecorder();
      this.ghost = new GhostPlayer([]);

      this.selectedTrackId = "circuit";
      this.track = new Track(TRACK_DEFS[this.selectedTrackId]);
      const start = this.track.getStartPose();
      this.car = new Car(start.x, start.y, start.angle);

      this.state = "menu"; // menu | countdown | racing | paused | finished
      this.camera = { x: start.x, y: start.y, shake: 0 };

      this.lap = 1;
      this.checkpointMask = 0; // bitmask for 3 sectors
      this.raceTime = 0;
      this.lapStartTime = 0;
      this.bestLapThisRace = Infinity;
      this.countdownTimer = 0;
      this.lastCountdownDigit = -1;
      this.savedRecord = GhostStorage.load(this.selectedTrackId);

      this.lastFrameTime = 0;
      this.accumulator = 0;
      this.bumpCooldown = 0;

      this._cacheUI();
      this._bindUI();
      this._resize();
      window.addEventListener("resize", () => this._resize());

      if (Utils.isTouchDevice()) {
        this.ui.touchControls.classList.remove("hidden");
      }

      requestAnimationFrame((ts) => this._loop(ts));
    }

    _cacheUI() {
      this.ui = {
        hud: document.getElementById("hud"),
        hudLap: document.getElementById("hud-lap"),
        hudTime: document.getElementById("hud-time"),
        hudDelta: document.getElementById("hud-delta"),
        hudRivalStatus: document.getElementById("hud-rival-status"),
        hudBest: document.getElementById("hud-best"),
        hudSpeed: document.getElementById("hud-speed"),
        hudNitroFill: document.getElementById("hud-nitro-fill"),
        menuOverlay: document.getElementById("menu-overlay"),
        pauseOverlay: document.getElementById("pause-overlay"),
        finishOverlay: document.getElementById("finish-overlay"),
        countdownOverlay: document.getElementById("countdown-overlay"),
        countdownText: document.getElementById("countdown-text"),
        finishBadge: document.getElementById("finish-badge"),
        finishTitle: document.getElementById("finish-title"),
        statTotal: document.getElementById("stat-total"),
        statBestLap: document.getElementById("stat-best-lap"),
        statTopSpeed: document.getElementById("stat-top-speed"),
        statRival: document.getElementById("stat-rival"),
        btnMute: document.getElementById("btn-mute"),
        touchControls: document.getElementById("touch-controls"),
      };
    }

    _bindUI() {
      document.querySelectorAll(".track-btn").forEach((btn) => {
        btn.addEventListener("click", () => {
          document.querySelectorAll(".track-btn").forEach((b) => b.classList.remove("active"));
          btn.classList.add("active");
          this.selectedTrackId = btn.dataset.track;
          this.track = new Track(TRACK_DEFS[this.selectedTrackId]);
          const start = this.track.getStartPose();
          this.car.reset(start.x, start.y, start.angle);
          this.camera.x = start.x;
          this.camera.y = start.y;
          this.savedRecord = GhostStorage.load(this.selectedTrackId);
        });
      });

      document.getElementById("btn-start").addEventListener("click", () => {
        this.sound.unlock();
        this.startRace();
      });

      document.getElementById("btn-pause").addEventListener("click", () => this.togglePause());
      document.getElementById("btn-resume").addEventListener("click", () => this.togglePause());
      document.getElementById("btn-restart").addEventListener("click", () => this.startRace());
      document.getElementById("btn-pause-restart").addEventListener("click", () => this.startRace());
      document.getElementById("btn-pause-menu").addEventListener("click", () => this.showMenu());
      document.getElementById("btn-race-again").addEventListener("click", () => this.startRace());
      document.getElementById("btn-finish-menu").addEventListener("click", () => this.showMenu());
      document.getElementById("btn-mute").addEventListener("click", () => this._toggleMute());

      this.input.onRestart = () => {
        if (this.state !== "menu") this.startRace();
      };
      this.input.onPause = () => this.togglePause();
      this.input.onMute = () => this._toggleMute();
    }

    _toggleMute() {
      const muted = this.sound.toggleMute();
      this.ui.btnMute.textContent = muted ? "🔇" : "🔊";
    }

    _resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = window.innerWidth;
      const h = window.innerHeight;
      this.canvas.width = Math.floor(w * dpr);
      this.canvas.height = Math.floor(h * dpr);
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this.viewW = w;
      this.viewH = h;
    }

    showMenu() {
      this.state = "menu";
      this.sound.updateEngine(0, false, false);
      this.ui.menuOverlay.classList.remove("hidden");
      this.ui.pauseOverlay.classList.add("hidden");
      this.ui.finishOverlay.classList.add("hidden");
      this.ui.hud.classList.add("hidden");
      this.ui.countdownOverlay.classList.add("hidden");
    }

    startRace() {
      this.track = new Track(TRACK_DEFS[this.selectedTrackId]);
      const start = this.track.getStartPose();
      this.car.reset(start.x, start.y, start.angle);
      this.camera.x = start.x;
      this.camera.y = start.y;
      this.camera.shake = 0;

      this.particles.clear();
      this.skids.clear();
      this.recorder.reset();
      this.savedRecord = GhostStorage.load(this.selectedTrackId);
      this.ghost.load(this.savedRecord ? this.savedRecord.ghost : []);

      this.lap = 1;
      this.checkpointMask = 0;
      this.raceTime = 0;
      this.lapStartTime = 0;
      this.bestLapThisRace = Infinity;
      this.countdownTimer = 2.6;
      this.lastCountdownDigit = 4;
      this.state = "countdown";

      this.ui.menuOverlay.classList.add("hidden");
      this.ui.pauseOverlay.classList.add("hidden");
      this.ui.finishOverlay.classList.add("hidden");
      this.ui.hud.classList.remove("hidden");
      this.ui.countdownOverlay.classList.remove("hidden");
      this._updateHUD();
    }

    togglePause() {
      if (this.state === "racing") {
        this.state = "paused";
        this.sound.updateEngine(0, false, false);
        this.ui.pauseOverlay.classList.remove("hidden");
      } else if (this.state === "paused") {
        this.state = "racing";
        this.ui.pauseOverlay.classList.add("hidden");
      }
    }

    _finishRace() {
      this.state = "finished";
      this.sound.updateEngine(0, false, false);
      this.sound.finishFanfare();
      this.recorder.record(this.raceTime, this.car, true);

      const prevBest = this.savedRecord ? this.savedRecord.bestTotal : Infinity;
      const isNewRecord = this.raceTime < prevBest;
      const prevBestLap = this.savedRecord ? this.savedRecord.bestLap : Infinity;

      if (isNewRecord) {
        this.savedRecord = {
          bestTotal: this.raceTime,
          bestLap: Math.min(this.bestLapThisRace, prevBestLap),
          ghost: this.recorder.export(),
        };
        GhostStorage.save(this.selectedTrackId, this.savedRecord);
      } else if (this.bestLapThisRace < prevBestLap && this.savedRecord) {
        this.savedRecord.bestLap = this.bestLapThisRace;
        GhostStorage.save(this.selectedTrackId, this.savedRecord);
      }

      this.ui.hud.classList.add("hidden");
      this.ui.finishOverlay.classList.remove("hidden");
      this.ui.finishBadge.textContent = isNewRecord ? "NEW RIVAL COPY SAVED" : "RACE COMPLETE";
      this.ui.finishTitle.textContent = isNewRecord ? "NEW RECORD!" : "FINISH!";
      this.ui.statTotal.textContent = Utils.formatTime(this.raceTime);
      this.ui.statBestLap.textContent = Utils.formatTime(this.bestLapThisRace);
      this.ui.statTopSpeed.textContent = `${this.car.topSpeedKmh} KM/H`;

      if (Number.isFinite(prevBest)) {
        const diff = this.raceTime - prevBest;
        this.ui.statRival.textContent = Utils.formatDelta(diff);
        this.ui.statRival.style.color = diff <= 0 ? "#34d399" : "#f87171";
      } else {
        this.ui.statRival.textContent = "FIRST RUN";
        this.ui.statRival.style.color = "#00e5ff";
      }
    }

    _update(dt) {
      if (this.bumpCooldown > 0) this.bumpCooldown -= dt;

      if (this.state === "countdown") {
        this.countdownTimer -= dt;
        const digit = Math.ceil(this.countdownTimer);
        if (digit !== this.lastCountdownDigit && digit >= 1) {
          this.lastCountdownDigit = digit;
          this.ui.countdownText.textContent = String(digit);
          this.sound.beep(440, 0.14, "triangle", 0.08);
        }
        if (this.countdownTimer <= 0) {
          this.state = "racing";
          this.ui.countdownText.textContent = "GO!";
          this.sound.beep(880, 0.24, "triangle", 0.1);
          setTimeout(() => {
            if (this.state === "racing") this.ui.countdownOverlay.classList.add("hidden");
          }, 550);
        }
        return;
      }

      if (this.state !== "racing") return;

      this.raceTime += dt;
      const closest = this.car.update(
        dt,
        this.input.keys,
        this.track,
        this.particles,
        this.skids,
        () => {
          if (this.bumpCooldown <= 0) {
            this.camera.shake = 7;
            this.sound.bump();
            this.bumpCooldown = 0.25;
          }
        }
      );

      this.recorder.record(this.raceTime, this.car);
      this.ghost.update(this.raceTime);
      this.particles.update(dt);

      // Engine audio
      this.sound.updateEngine(Utils.clamp(this.car.speed / 550, 0, 1), true, this.car.boosting);

      // Camera follow with look-ahead
      const lookX = this.car.x + this.car.vx * 0.24;
      const lookY = this.car.y + this.car.vy * 0.24;
      this.camera.x = Utils.lerp(this.camera.x, lookX, 1 - Math.exp(-7 * dt));
      this.camera.y = Utils.lerp(this.camera.y, lookY, 1 - Math.exp(-7 * dt));
      this.camera.shake *= Math.exp(-12 * dt);

      // Checkpoint & Lap logic
      const p = closest.progress;
      if (p > 0.22 && p < 0.45) this.checkpointMask |= 1;
      if (p > 0.5 && p < 0.72) this.checkpointMask |= 2;
      if (p > 0.78 && p < 0.96) this.checkpointMask |= 4;

      if (this.checkpointMask === 7 && p < 0.1) {
        const lapTime = this.raceTime - this.lapStartTime;
        this.lapStartTime = this.raceTime;
        if (lapTime < this.bestLapThisRace) this.bestLapThisRace = lapTime;
        this.checkpointMask = 0;

        if (this.lap >= TOTAL_LAPS) {
          this._finishRace();
        } else {
          this.lap += 1;
          this.sound.lapChime();
        }
      }

      this._updateHUD();
    }

    _updateHUD() {
      this.ui.hudLap.textContent = `${this.lap}/${TOTAL_LAPS}`;
      this.ui.hudTime.textContent = Utils.formatTime(this.raceTime);
      this.ui.hudSpeed.textContent = String(Math.round(this.car.speed * 0.42));
      this.ui.hudNitroFill.style.width = `${Math.round(this.car.nitro)}%`;

      if (this.savedRecord && Number.isFinite(this.savedRecord.bestTotal)) {
        this.ui.hudBest.textContent = `BEST ${Utils.formatTime(this.savedRecord.bestTotal)}`;
        const playerClosest = this.track.getClosestPoint(this.car.x, this.car.y);
        const ghostClosest = this.track.getClosestPoint(this.ghost.x, this.ghost.y);
        const playerProg = (this.lap - 1) + playerClosest.progress;
        const ghostRatio = Utils.clamp(this.raceTime / this.savedRecord.bestTotal, 0, 1);
        const ghostProg = ghostRatio * TOTAL_LAPS;
        const isAhead = playerProg >= ghostProg - 0.01;
        this.ui.hudRivalStatus.textContent = isAhead ? "1st (Ahead)" : "2nd (Behind)";
        this.ui.hudRivalStatus.style.color = isAhead ? "#34d399" : "#f87171";

        const estDelta = (ghostProg - playerProg) * (this.savedRecord.bestTotal / TOTAL_LAPS);
        this.ui.hudDelta.classList.remove("hidden", "ahead", "behind");
        this.ui.hudDelta.textContent = Utils.formatDelta(estDelta);
        this.ui.hudDelta.classList.add(estDelta <= 0 ? "ahead" : "behind");

        // Suppress unused lint warning for ghostClosest
        void ghostClosest;
      } else {
        this.ui.hudBest.textContent = "BEST --:--.--";
        this.ui.hudRivalStatus.textContent = "NO COPY YET";
        this.ui.hudRivalStatus.style.color = "#00e5ff";
        this.ui.hudDelta.classList.add("hidden");
      }
    }

    _render() {
      const ctx = this.ctx;
      const t = this.track.theme;

      ctx.fillStyle = t.ground;
      ctx.fillRect(0, 0, this.viewW, this.viewH);

      ctx.save();
      const shakeX = (Math.random() - 0.5) * this.camera.shake;
      const shakeY = (Math.random() - 0.5) * this.camera.shake;
      ctx.translate(this.viewW / 2 - this.camera.x + shakeX, this.viewH / 2 - this.camera.y + shakeY);

      // Subtle background grid for speed perception
      ctx.strokeStyle = t.groundAlt;
      ctx.lineWidth = 2;
      const grid = 120;
      const startX = Math.floor((this.camera.x - this.viewW) / grid) * grid;
      const endX = this.camera.x + this.viewW;
      const startY = Math.floor((this.camera.y - this.viewH) / grid) * grid;
      const endY = this.camera.y + this.viewH;
      ctx.beginPath();
      for (let x = startX; x <= endX; x += grid) {
        ctx.moveTo(x, startY);
        ctx.lineTo(x, endY);
      }
      for (let y = startY; y <= endY; y += grid) {
        ctx.moveTo(startX, y);
        ctx.lineTo(endX, y);
      }
      ctx.stroke();

      // Track path helper
      const tracePath = () => {
        ctx.beginPath();
        this.track.points.forEach((p, idx) => {
          if (idx === 0) ctx.moveTo(p.x, p.y);
          else ctx.lineTo(p.x, p.y);
        });
        ctx.closePath();
      };

      ctx.lineJoin = "round";
      ctx.lineCap = "round";

      // Outer barrier shadow
      tracePath();
      ctx.strokeStyle = t.barrier;
      ctx.lineWidth = this.track.roadWidth + 46;
      ctx.stroke();

      // Kerbs (red/white stripes)
      tracePath();
      ctx.strokeStyle = t.kerbB;
      ctx.lineWidth = this.track.roadWidth + 22;
      ctx.stroke();

      tracePath();
      ctx.strokeStyle = t.kerbA;
      ctx.lineWidth = this.track.roadWidth + 22;
      ctx.setLineDash([28, 28]);
      ctx.stroke();
      ctx.setLineDash([]);

      // Asphalt
      tracePath();
      ctx.strokeStyle = t.road;
      ctx.lineWidth = this.track.roadWidth;
      ctx.stroke();

      // Center dashed line
      tracePath();
      ctx.strokeStyle = t.roadLine;
      ctx.lineWidth = 4;
      ctx.setLineDash([26, 26]);
      ctx.stroke();
      ctx.setLineDash([]);

      // Start/Finish Checkered Line
      const sp = this.track.points[0];
      ctx.save();
      ctx.translate(sp.x, sp.y);
      ctx.rotate(sp.angle);
      const rows = 2;
      const cols = 10;
      const cellW = 14;
      const cellH = this.track.roadWidth / cols;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          ctx.fillStyle = (r + c) % 2 === 0 ? "#ffffff" : "#111827";
          ctx.fillRect(-cellW + r * cellW, -this.track.halfWidth + c * cellH, cellW, cellH);
        }
      }
      ctx.restore();

      // Boost pads
      this.track.boostPads.forEach((pad) => {
        ctx.save();
        ctx.translate(pad.x, pad.y);
        ctx.rotate(pad.angle);
        ctx.fillStyle = "rgba(0, 229, 255, 0.2)";
        ctx.fillRect(-28, -22, 56, 44);
        ctx.strokeStyle = "#00e5ff";
        ctx.lineWidth = 4;
        for (let i = -12; i <= 12; i += 12) {
          ctx.beginPath();
          ctx.moveTo(i - 6, -12);
          ctx.lineTo(i + 6, 0);
          ctx.lineTo(i - 6, 12);
          ctx.stroke();
        }
        ctx.restore();
      });

      // Skid marks & particles
      this.skids.draw(ctx);
      this.particles.draw(ctx);

      // Rival Copy Ghost Car
      if (this.ghost.active && this.state !== "menu") {
        this.car.draw(ctx, {
          ghost: true,
          x: this.ghost.x,
          y: this.ghost.y,
          angle: this.ghost.angle,
          boosting: this.ghost.boosting,
        });
      }

      // Player Car
      this.car.draw(ctx, {
        bodyColor: "#ff4d4d",
        accentColor: "#ffffff",
      });

      ctx.restore();

      // Minimap
      if (this.state === "racing" || this.state === "countdown" || this.state === "paused") {
        this.minimap.render(this.track, this.car, this.ghost);
      }
    }

    _loop(timestamp) {
      if (!this.lastFrameTime) this.lastFrameTime = timestamp;
      const elapsed = Math.min((timestamp - this.lastFrameTime) / 1000, 0.05);
      this.lastFrameTime = timestamp;
      this.accumulator += elapsed;

      while (this.accumulator >= FIXED_DT) {
        this._update(FIXED_DT);
        this.accumulator -= FIXED_DT;
      }

      this._render();
      requestAnimationFrame((ts) => this._loop(ts));
    }
  }

  window.addEventListener("DOMContentLoaded", () => {
    new Game();
  });
})();
