/* ==========================================================================
   RIVAL COPY — Futuristic Neon Arcade 2D Racing Game
   Includes Player Car, AI Rival Car, Ghost Rival Copy, Score & Timer HUD.
   ========================================================================== */

(() => {
  "use strict";

  const TOTAL_LAPS = 3;
  const FIXED_DT = 1 / 60;
  const STORAGE_PREFIX = "rival_copy_v2_";

  /* ------------------------------------------------------------------------
     Game State Management
     ------------------------------------------------------------------------ */
  const GameState = Object.freeze({
    MENU: "menu",
    COUNTDOWN: "countdown",
    RACING: "racing",
    PAUSED: "paused",
    FINISHED: "finished",
  });

  class StateManager {
    constructor(initialState = GameState.MENU) {
      this.current = initialState;
      this.previous = null;
      this.listeners = new Set();
    }

    is(state) {
      return this.current === state;
    }

    onChange(listener) {
      this.listeners.add(listener);
      return () => this.listeners.delete(listener);
    }

    transition(nextState) {
      if (this.current === nextState) return false;
      this.previous = this.current;
      this.current = nextState;
      this.listeners.forEach((fn) => fn(nextState, this.previous));
      return true;
    }
  }

  /* ------------------------------------------------------------------------
     2D Coordinate System & Responsive Canvas Initialization
     ------------------------------------------------------------------------ */
  class CoordinateSystem {
    constructor() {
      this.camX = 0;
      this.camY = 0;
      this.viewW = 1;
      this.viewH = 1;
      this.zoom = 1;
      this.shake = 0;
    }

    setViewport(width, height) {
      this.viewW = Math.max(1, width);
      this.viewH = Math.max(1, height);
      // Responsive zoom so the racing arena keeps consistent visibility
      const minDim = Math.min(this.viewW, this.viewH);
      this.zoom = Utils.clamp(minDim / 780, 0.62, 1.15);
    }

    worldToScreen(wx, wy) {
      return {
        x: (wx - this.camX) * this.zoom + this.viewW / 2,
        y: (wy - this.camY) * this.zoom + this.viewH / 2,
      };
    }

    screenToWorld(sx, sy) {
      return {
        x: (sx - this.viewW / 2) / this.zoom + this.camX,
        y: (sy - this.viewH / 2) / this.zoom + this.camY,
      };
    }

    applyTransform(ctx) {
      const shakeX = (Math.random() - 0.5) * this.shake;
      const shakeY = (Math.random() - 0.5) * this.shake;
      ctx.translate(this.viewW / 2 + shakeX, this.viewH / 2 + shakeY);
      ctx.scale(this.zoom, this.zoom);
      ctx.translate(-this.camX, -this.camY);
    }
  }

  class CanvasEnvironment {
    constructor(canvas, onResize) {
      this.canvas = canvas;
      this.ctx = canvas.getContext("2d");
      this.width = 1;
      this.height = 1;
      this.dpr = 1;
      this.onResize = onResize;
      this._rafId = null;
      this._lastTime = 0;
      this._accumulator = 0;

      this._handleResize = () => this.resize();
      window.addEventListener("resize", this._handleResize);
      if (typeof ResizeObserver !== "undefined" && this.canvas.parentElement) {
        this._observer = new ResizeObserver(this._handleResize);
        this._observer.observe(this.canvas.parentElement);
      }
      this.resize();
    }

    resize() {
      this.dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = this.canvas.parentElement.getBoundingClientRect();
      this.width = Math.max(1, Math.floor(rect.width));
      this.height = Math.max(1, Math.floor(rect.height));
      this.canvas.width = Math.floor(this.width * this.dpr);
      this.canvas.height = Math.floor(this.height * this.dpr);
      this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      if (this.onResize) this.onResize(this.width, this.height, this.dpr);
    }

    startLoop(updateFn, renderFn) {
      if (this._rafId !== null) return;
      this._lastTime = 0;
      this._accumulator = 0;

      const tick = (timestamp) => {
        if (!this._lastTime) this._lastTime = timestamp;
        const elapsed = Math.min((timestamp - this._lastTime) / 1000, 0.05);
        this._lastTime = timestamp;
        this._accumulator += elapsed;

        while (this._accumulator >= FIXED_DT) {
          updateFn(FIXED_DT);
          this._accumulator -= FIXED_DT;
        }

        renderFn(this.ctx, this.width, this.height);
        this._rafId = requestAnimationFrame(tick);
      };

      this._rafId = requestAnimationFrame(tick);
    }

    stopLoop() {
      if (this._rafId !== null) {
        cancelAnimationFrame(this._rafId);
        this._rafId = null;
      }
    }
  }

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
      filter.frequency.value = 420;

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
      const targetFreq = 58 + speedRatio * 145 + (boosting ? 38 : 0);
      const targetVol = 0.016 + speedRatio * 0.024 + (boosting ? 0.015 : 0);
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
    speedway: {
      id: "speedway",
      name: "Level 1: Training Oval",
      roadWidth: 230,
      theme: {
        ground: "#070b18",
        groundAlt: "#0e1730",
        road: "#141c2e",
        roadLine: "rgba(0,240,255,0.34)",
        kerbA: "#00f0ff",
        kerbB: "#ff2e97",
        barrier: "#040710",
        accent: "#00f0ff",
      },
      controlPoints: [
        { x: -160, y: 0 },
        { x: 460, y: 0 },
        { x: 860, y: 200 },
        { x: 860, y: 540 },
        { x: 460, y: 740 },
        { x: -160, y: 740 },
        { x: -560, y: 540 },
        { x: -560, y: 200 },
      ],
      boostIndices: [0.18, 0.68],
    },
    circuit: {
      id: "circuit",
      name: "Level 2: Apex Circuit",
      roadWidth: 148,
      hasMovingObstacles: true,
      theme: {
        ground: "#08141c",
        groundAlt: "#0e2230",
        road: "#1a2333",
        roadLine: "rgba(0,240,255,0.28)",
        kerbA: "#22f59a",
        kerbB: "#f8fafc",
        barrier: "#060c14",
        accent: "#22f59a",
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
      roadWidth: 156,
      theme: {
        ground: "#180c1c",
        groundAlt: "#26122c",
        road: "#1e1a2e",
        roadLine: "rgba(255,184,0,0.32)",
        kerbA: "#ffb800",
        kerbB: "#ff2e97",
        barrier: "#0d0610",
        accent: "#ffb800",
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
      this.movingObstacles = [];

      this._build(def.controlPoints, def.boostIndices, Boolean(def.hasMovingObstacles));
    }

    _build(ctrl, boostIndices, hasMovingObstacles) {
      const n = ctrl.length;
      const samplesPerSeg = 26;
      for (let i = 0; i < n; i++) {
        const p0 = ctrl[(i - 1 + n) % n];
        const p1 = ctrl[i];
        const p2 = ctrl[(i + 1) % n];
        const p3 = ctrl[(i + 2) % n];
        for (let s = 0; s < samplesPerSeg; s++) {
          this.points.push(catmullRom(p0, p1, p2, p3, s / samplesPerSeg));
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

      if (hasMovingObstacles) {
        [0.24, 0.56, 0.86].forEach((ratio, i) => {
          const idx = Math.floor(ratio * this.points.length) % this.points.length;
          const p = this.points[idx];
          this.movingObstacles.push({
            baseX: p.x,
            baseY: p.y,
            nx: p.nx,
            ny: p.ny,
            amp: this.halfWidth - 22,
            speed: 1.6 + i * 0.4,
            phase: i * 1.9,
            radius: 18,
            x: p.x,
            y: p.y,
          });
        });
      }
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

    getPointAtDistance(d) {
      const len = this.totalLength;
      const wrapped = ((d % len) + len) % len;
      let idx = 0;
      while (idx < this.cumLen.length - 1 && this.cumLen[idx + 1] < wrapped) {
        idx++;
      }
      const next = (idx + 1) % this.points.length;
      const a = this.points[idx];
      const b = this.points[next];
      const segStart = this.cumLen[idx];
      const segEnd = next === 0 ? len : this.cumLen[next];
      const u = Utils.clamp((wrapped - segStart) / (segEnd - segStart || 1), 0, 1);
      return {
        x: Utils.lerp(a.x, b.x, u),
        y: Utils.lerp(a.y, b.y, u),
        angle: Utils.lerpAngle(a.angle, b.angle, u),
        nx: Utils.lerp(a.nx, b.nx, u),
        ny: Utils.lerp(a.ny, b.ny, u),
        progress: wrapped / len,
      };
    }

    getStartPose(laneOffset = 0) {
      const p = this.points[0];
      return {
        x: p.x + p.nx * laneOffset,
        y: p.y + p.ny * laneOffset,
        angle: p.angle,
      };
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
        return raw ? JSON.parse(raw) : null;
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
      this.interval = 0.04;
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
      this.load(samples);
    }
    load(samples) {
      this.samples = samples || [];
      this.active = this.samples.length >= 2;
      this.lastIdx = 0;
      this.x = 0;
      this.y = 0;
      this.angle = 0;
      this.speed = 0;
      this.progress = 0;
      this.completed = false;
      this.boosting = false;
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
      const first = arr[0];
      const last = arr[arr.length - 1];
      const totalDur = Math.max(0.001, last[0] - first[0]);
      this.progress = Utils.clamp((t - first[0]) / totalDur, 0, 1);

      if (t >= last[0]) {
        this.x = last[1];
        this.y = last[2];
        this.angle = last[3];
        this.speed = 0;
        this.completed = true;
        this.boosting = Boolean(last[4]);
        return;
      }

      this.completed = false;
      let i = this.lastIdx;
      while (i < arr.length - 2 && arr[i + 1][0] < t) i++;
      while (i > 0 && arr[i][0] > t) i--;
      this.lastIdx = i;
      const a = arr[i];
      const b = arr[i + 1];
      const dtSeg = Math.max(0.001, b[0] - a[0]);
      const u = Utils.clamp((t - a[0]) / dtSeg, 0, 1);
      this.x = Utils.lerp(a[1], b[1], u);
      this.y = Utils.lerp(a[2], b[2], u);
      this.angle = Utils.lerpAngle(a[3], b[3], u);
      this.speed = Utils.dist(a[1], a[2], b[1], b[2]) / dtSeg;
      this.boosting = Boolean(a[4]);
    }
  }

  /* ------------------------------------------------------------------------
     AI Rival Car (Always races alongside the player)
     ------------------------------------------------------------------------ */
  class AICar {
    constructor(track) {
      this.reset(track);
    }

    reset(track) {
      this.distance = 0;
      this.lap = 1;
      this.speed = 0;
      this.boosting = false;
      this.laneOffset = 34;
      const pose = track.getStartPose(this.laneOffset);
      this.x = pose.x;
      this.y = pose.y;
      this.angle = pose.angle;
      this.finished = false;
    }

    update(dt, track) {
      if (this.finished) return;
      const lookAhead = track.getPointAtDistance(this.distance + 110);
      const curr = track.getPointAtDistance(this.distance);
      let angleDiff = Math.abs(lookAhead.angle - curr.angle);
      while (angleDiff > Math.PI) angleDiff = Math.abs(angleDiff - Math.PI * 2);

      // Slow down slightly in sharp corners, boost on straights
      const isStraight = angleDiff < 0.14;
      const targetSpeed = isStraight ? 505 : Utils.lerp(450, 320, Utils.clamp(angleDiff / 0.85, 0, 1));
      this.boosting = isStraight && this.speed > 430;
      this.speed = Utils.lerp(this.speed, targetSpeed, 1 - Math.exp(-3.4 * dt));

      this.distance += this.speed * dt;
      const completedLaps = Math.floor(this.distance / track.totalLength);
      this.lap = completedLaps + 1;
      if (this.lap > TOTAL_LAPS) {
        this.lap = TOTAL_LAPS;
        this.finished = true;
      }

      const wave = Math.sin(this.distance * 0.0022) * 18;
      const pose = track.getPointAtDistance(this.distance);
      this.x = pose.x + pose.nx * (this.laneOffset * 0.6 + wave);
      this.y = pose.y + pose.ny * (this.laneOffset * 0.6 + wave);
      this.angle = pose.angle;
    }

    getTotalProgress(track) {
      return this.distance / track.totalLength;
    }
  }

  /* ------------------------------------------------------------------------
     Input Manager
     ------------------------------------------------------------------------ */
  class InputManager {
    constructor() {
      this.keys = { up: false, down: false, left: false, right: false, nitro: false };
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
        if (map[e.code]) this.keys[map[e.code]] = false;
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
    add(x1, y1, x2, y2, color = "rgba(0, 240, 255, 0.22)") {
      if (this.marks.length > 420) this.marks.shift();
      this.marks.push({ x1, y1, x2, y2, color });
    }
    draw(ctx) {
      ctx.lineWidth = 4.5;
      ctx.lineCap = "round";
      for (let i = 0; i < this.marks.length; i++) {
        const m = this.marks[i];
        ctx.strokeStyle = m.color;
        ctx.beginPath();
        ctx.moveTo(m.x1, m.y1);
        ctx.lineTo(m.x2, m.y2);
        ctx.stroke();
      }
    }
  }

  /* ------------------------------------------------------------------------
     Car Entity (Player + Reusable Renderer for AI & Ghost)
     ------------------------------------------------------------------------ */
  class Car {
    constructor(x, y, angle) {
      this.reset(x, y, angle);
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
      this.hitBoostPad = false;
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

      const closest = track.getClosestPoint(this.x, this.y);
      this.offRoad = closest.dist > track.halfWidth - 6;

      this.hitBoostPad = false;
      for (let i = 0; i < track.boostPads.length; i++) {
        const pad = track.boostPads[i];
        if (Utils.dist(this.x, this.y, pad.x, pad.y) < pad.radius) {
          forwardVel = Math.max(forwardVel, 620);
          this.nitro = Math.min(100, this.nitro + 24 * dt);
          this.hitBoostPad = true;
        }
      }

      const wantsNitro = input.nitro && this.nitro > 4 && input.up;
      this.boosting = wantsNitro || this.hitBoostPad;
      if (wantsNitro) {
        this.nitro = Math.max(0, this.nitro - 38 * dt);
      } else {
        this.nitro = Math.min(100, this.nitro + (this.drifting ? 22 : 10) * dt);
      }

      const maxSpeed = (this.offRoad ? 315 : 545) + (this.boosting ? 215 : 0);
      const accel = (this.offRoad ? 360 : 590) + (this.boosting ? 390 : 0);

      if (input.up) {
        forwardVel += accel * dt;
      } else if (input.down) {
        if (forwardVel > 20) forwardVel -= 760 * dt;
        else forwardVel -= 260 * dt;
      } else {
        forwardVel *= Math.pow(0.28, dt);
      }

      forwardVel = Utils.clamp(forwardVel, -200, maxSpeed);

      const steerInput = (input.right ? 1 : 0) - (input.left ? 1 : 0);
      const speedFactor = Utils.clamp(Math.abs(forwardVel) / 160, 0, 1);
      const reverseDir = forwardVel >= -10 ? 1 : -1;
      this.angle += steerInput * 3.15 * speedFactor * reverseDir * dt;

      const grip = this.offRoad ? 5.2 : input.down ? 4.5 : 8.5;
      lateralVel *= Math.exp(-grip * dt);
      this.drifting = Math.abs(lateralVel) > 65 && Math.abs(forwardVel) > 150;

      const nfx = Math.cos(this.angle);
      const nfy = Math.sin(this.angle);
      const nrx = -nfy;
      const nry = nfx;
      this.vx = nfx * forwardVel + nrx * lateralVel;
      this.vy = nfy * forwardVel + nry * lateralVel;

      this.x += this.vx * dt;
      this.y += this.vy * dt;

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

      const rearX = this.x - nfx * 15;
      const rearY = this.y - nfy * 15;
      const rearL = { x: rearX - nrx * 9, y: rearY - nry * 9 };
      const rearR = { x: rearX + nrx * 9, y: rearY + nry * 9 };

      if ((this.drifting || this.offRoad) && this.lastRearL && this.lastRearR) {
        const markColor = this.offRoad ? "rgba(255,46,151,0.16)" : "rgba(0,240,255,0.22)";
        skids.add(this.lastRearL.x, this.lastRearL.y, rearL.x, rearL.y, markColor);
        skids.add(this.lastRearR.x, this.lastRearR.y, rearR.x, rearR.y, markColor);
      }
      this.lastRearL = rearL;
      this.lastRearR = rearR;

      if (this.boosting) {
        particles.spawn(
          rearX + (Math.random() - 0.5) * 6,
          rearY + (Math.random() - 0.5) * 6,
          -nfx * 150 + (Math.random() - 0.5) * 50,
          -nfy * 150 + (Math.random() - 0.5) * 50,
          Math.random() > 0.35 ? "#00f0ff" : "#ffffff",
          5 + Math.random() * 3,
          0.22 + Math.random() * 0.12
        );
      } else if (this.drifting && Math.random() > 0.35) {
        particles.spawn(
          rearX + (Math.random() - 0.5) * 14,
          rearY + (Math.random() - 0.5) * 14,
          (Math.random() - 0.5) * 40,
          (Math.random() - 0.5) * 40,
          "rgba(0,240,255,0.5)",
          4 + Math.random() * 3,
          0.32
        );
      }

      return afterClosest;
    }

    draw(ctx, options = {}) {
      const {
        ghost = false,
        bodyColor = "#00f0ff",
        accentColor = "#ffffff",
        glowColor = "rgba(0,240,255,0.55)",
        x = this.x,
        y = this.y,
        angle = this.angle,
        boosting = this.boosting,
        label = "",
      } = options;

      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(angle);

      if (ghost) {
        ctx.globalAlpha = 0.42;
      }

      ctx.shadowColor = glowColor;
      ctx.shadowBlur = ghost ? 18 : 16;

      // Wheels
      ctx.fillStyle = "#090d16";
      ctx.fillRect(-15, -13, 11, 4);
      ctx.fillRect(-15, 9, 11, 4);
      ctx.fillRect(7, -13, 11, 4);
      ctx.fillRect(7, 9, 11, 4);

      // Futuristic Chassis
      ctx.fillStyle = bodyColor;
      this._roundRect(ctx, -22, -11, 44, 22, 6);
      ctx.fill();

      // Racing stripe
      ctx.shadowBlur = 0;
      ctx.fillStyle = accentColor;
      ctx.fillRect(-20, -2.5, 40, 5);

      // Cockpit
      ctx.fillStyle = "#050914";
      this._roundRect(ctx, -7, -8, 16, 16, 4);
      ctx.fill();

      // Headlights
      ctx.fillStyle = "#fef08a";
      ctx.fillRect(19, -8, 3, 4);
      ctx.fillRect(19, 4, 3, 4);

      // Thruster flame
      if (boosting) {
        ctx.fillStyle = ghost ? "#00f0ff" : bodyColor;
        ctx.beginPath();
        ctx.moveTo(-22, -5);
        ctx.lineTo(-38 - Math.random() * 10, 0);
        ctx.lineTo(-22, 5);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();

      if (label) {
        ctx.save();
        ctx.font = "800 10px Inter, system-ui, sans-serif";
        ctx.textAlign = "center";
        ctx.fillStyle = bodyColor;
        ctx.fillText(label, x, y - 22);
        ctx.restore();
      }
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

    render(track, car, aiCar, ghost) {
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
      ctx.strokeStyle = "rgba(0,240,255,0.28)";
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

      // Ghost copy dot
      if (ghost && ghost.active) {
        ctx.fillStyle = "rgba(255,255,255,0.65)";
        ctx.beginPath();
        ctx.arc(ghost.x * scale + ox, ghost.y * scale + oy, 3.5, 0, Math.PI * 2);
        ctx.fill();
      }

      // AI rival dot
      ctx.fillStyle = "#ff2e97";
      ctx.beginPath();
      ctx.arc(aiCar.x * scale + ox, aiCar.y * scale + oy, 4.5, 0, Math.PI * 2);
      ctx.fill();

      // Player dot
      ctx.fillStyle = "#00f0ff";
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

      this.selectedTrackId = "speedway";
      this.track = new Track(TRACK_DEFS[this.selectedTrackId]);
      const start = this.track.getStartPose(-28);
      this.car = new Car(start.x, start.y, start.angle);
      this.aiCar = new AICar(this.track);

      this.state = "menu"; // menu | countdown | racing | paused | finished
      this.camera = { x: start.x, y: start.y, shake: 0 };

      this.lap = 1;
      this.score = 0;
      this.obstacleHits = 0;
      this.checkpointMask = 0;
      this.raceTime = 0;
      this.levelTimeLimit = this.selectedTrackId === "circuit" ? 60 : 0;
      this.lapStartTime = 0;
      this.bestLapThisRace = Infinity;
      this.countdownTimer = 0;
      this.lastCountdownDigit = -1;
      this.savedRecord = GhostStorage.load(this.selectedTrackId);
      this.wasAheadOfAI = true;

      this.lastFrameTime = 0;
      this.accumulator = 0;
      this.bumpCooldown = 0;
      this.showRoutes = true;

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
        hudScore: document.getElementById("hud-score"),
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
        statScore: document.getElementById("stat-score"),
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
          const start = this.track.getStartPose(-28);
          this.car.reset(start.x, start.y, start.angle);
          this.aiCar.reset(this.track);
          this.camera.x = start.x;
          this.camera.y = start.y;
          this.savedRecord = GhostStorage.load(this.selectedTrackId);
        });
      });

      const launch = () => {
        this.sound.unlock();
        this.startRace();
      };

      document.getElementById("btn-start").addEventListener("click", launch);
      document.getElementById("btn-bar-start").addEventListener("click", launch);
      document.getElementById("btn-pause").addEventListener("click", () => this.togglePause());
      document.getElementById("btn-resume").addEventListener("click", () => this.togglePause());
      document.getElementById("btn-restart").addEventListener("click", launch);
      document.getElementById("btn-pause-restart").addEventListener("click", launch);
      document.getElementById("btn-pause-menu").addEventListener("click", () => this.showMenu());
      document.getElementById("btn-race-again").addEventListener("click", launch);
      document.getElementById("btn-finish-menu").addEventListener("click", () => this.showMenu());
      const btnNextLevel = document.getElementById("btn-next-level");
      if (btnNextLevel) {
        btnNextLevel.addEventListener("click", () => {
          const order = ["speedway", "circuit", "canyon"];
          const nextIdx = (order.indexOf(this.selectedTrackId) + 1) % order.length;
          this.selectedTrackId = order[nextIdx];
          document.querySelectorAll(".track-btn").forEach((b) => {
            b.classList.toggle("active", b.dataset.track === this.selectedTrackId);
          });
          this.sound.unlock();
          this.startRace();
        });
      }
      document.getElementById("btn-mute").addEventListener("click", () => this._toggleMute());
      const btnRoute = document.getElementById("btn-route");
      if (btnRoute) {
        btnRoute.addEventListener("click", () => this._toggleRoutes());
      }

      const routeControls = document.getElementById("route-controls");
      const routeStatus = document.getElementById("route-status");
      const setRouteStatus = (msg) => {
        if (routeStatus) routeStatus.textContent = msg;
      };

      const btnRecStart = document.getElementById("btn-rec-start");
      const btnRecFinish = document.getElementById("btn-rec-finish");
      const btnRecReplay = document.getElementById("btn-rec-replay");
      const btnRecReset = document.getElementById("btn-rec-reset");

      if (btnRecStart) {
        btnRecStart.addEventListener("click", () => {
          this.recorder.reset();
          this.recorder.record(this.raceTime, this.car, true);
          setRouteStatus("RECORDING...");
        });
      }

      if (btnRecFinish) {
        btnRecFinish.addEventListener("click", () => {
          const samples = this.recorder.samples;
          if (samples.length < 15) {
            setRouteStatus("DRIVE LONGER");
            return;
          }
          let routeDist = 0;
          for (let i = 1; i < samples.length; i++) {
            routeDist += Utils.dist(samples[i - 1][1], samples[i - 1][2], samples[i][1], samples[i][2]);
          }
          if (routeDist < 200) {
            setRouteStatus("INVALID ROUTE");
            return;
          }
          this.recorder.record(this.raceTime, this.car, true);
          const exported = this.recorder.export();
          this.savedRecord = {
            bestTotal: Math.max(0.1, this.raceTime),
            bestLap: Math.min(this.bestLapThisRace, Math.max(0.1, this.raceTime)),
            ghost: exported,
          };
          GhostStorage.save(this.selectedTrackId, this.savedRecord);
          this.ghost.load(exported);
          this.sound.lapChime();
          setRouteStatus("✓ VALID — CLICK REPLAY");
        });
      }

      if (btnRecReplay) {
        btnRecReplay.addEventListener("click", () => {
          if (!this.savedRecord || !this.savedRecord.ghost || this.savedRecord.ghost.length < 2) {
            setRouteStatus("NO ROUTE");
            return;
          }
          this.startRace();
          setRouteStatus("REPLAYING");
        });
      }

      if (btnRecReset) {
        btnRecReset.addEventListener("click", () => {
          this.recorder.reset();
          this.ghost.load([]);
          this.savedRecord = null;
          try {
            localStorage.removeItem(GhostStorage.key(this.selectedTrackId));
          } catch {
            // ignore
          }
          setRouteStatus("CLEARED");
        });
      }

      this._routeControls = routeControls;
      this._setRouteStatus = setRouteStatus;

      this.input.onRestart = () => {
        if (this.state !== "menu") this.startRace();
      };
      this.input.onPause = () => this.togglePause();
      this.input.onMute = () => this._toggleMute();
      window.addEventListener("keydown", (e) => {
        if (e.code === "KeyT" && !e.repeat) this._toggleRoutes();
      });
    }

    _toggleRoutes() {
      this.showRoutes = !this.showRoutes;
      const btn = document.getElementById("btn-route");
      if (btn) btn.style.opacity = this.showRoutes ? "1" : "0.45";
    }

    _toggleMute() {
      const muted = this.sound.toggleMute();
      this.ui.btnMute.textContent = muted ? "🔇" : "🔊";
    }

    _resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = this.canvas.parentElement.getBoundingClientRect();
      const w = Math.max(1, rect.width);
      const h = Math.max(1, rect.height);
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
      if (this._routeControls) this._routeControls.classList.add("hidden");
    }

    startRace() {
      this.track = new Track(TRACK_DEFS[this.selectedTrackId]);
      const start = this.track.getStartPose(-28);
      this.car.reset(start.x, start.y, start.angle);
      this.aiCar.reset(this.track);
      this.camera.x = start.x;
      this.camera.y = start.y;
      this.camera.shake = 0;

      this.particles.clear();
      this.skids.clear();
      this.recorder.reset();
      this.savedRecord = GhostStorage.load(this.selectedTrackId);
      this.ghost.load(this.savedRecord ? this.savedRecord.ghost : []);

      this.lap = 1;
      this.score = 0;
      this.obstacleHits = 0;
      this.checkpointMask = 0;
      this.raceTime = 0;
      this.levelTimeLimit = this.selectedTrackId === "circuit" ? 60 : 0;
      this.lapStartTime = 0;
      this.bestLapThisRace = Infinity;
      this.countdownTimer = 2.6;
      this.lastCountdownDigit = 4;
      this.wasAheadOfAI = true;
      this.state = "countdown";

      this.ui.menuOverlay.classList.add("hidden");
      this.ui.pauseOverlay.classList.add("hidden");
      this.ui.finishOverlay.classList.add("hidden");
      this.ui.hud.classList.remove("hidden");
      this.ui.countdownOverlay.classList.remove("hidden");
      if (this._routeControls) this._routeControls.classList.remove("hidden");
      if (this._setRouteStatus) {
        this._setRouteStatus(this.ghost.active ? "REPLAY READY" : "RECORDING...");
      }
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

      const beatAI = this.aiCar.getTotalProgress(this.track) < TOTAL_LAPS;
      // Complete scoring breakdown
      this.score += 500; // Successful route completion
      if (this.levelTimeLimit > 0) {
        const rem = Math.max(0, this.levelTimeLimit - this.raceTime);
        this.score += Math.round(rem * 25); // Time remaining bonus
      }
      if (this.obstacleHits === 0) {
        this.score += 300; // Obstacle avoidance bonus
      }
      if (this.recorder.samples.length >= 15) {
        this.score += 250; // Route accuracy bonus
      }
      if (beatAI) {
        this.score += 1000; // Level completion victory bonus
      }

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
      this.ui.finishBadge.textContent = isNewRecord ? "NEW RIVAL COPY SAVED" : beatAI ? "1ST PLACE VICTORY" : "RACE COMPLETE";
      this.ui.finishTitle.textContent = beatAI ? "YOU WIN!" : "FINISH!";
      this.ui.statScore.textContent = Math.round(this.score).toLocaleString();
      this.ui.statTotal.textContent = Utils.formatTime(this.raceTime);
      this.ui.statBestLap.textContent = Utils.formatTime(this.bestLapThisRace);
      this.ui.statTopSpeed.textContent = `${this.car.topSpeedKmh} KM/H`;

      if (Number.isFinite(prevBest)) {
        const diff = this.raceTime - prevBest;
        this.ui.statRival.textContent = `${beatAI ? "BEAT AI" : "AI WON"} • ${Utils.formatDelta(diff)} vs Copy`;
        this.ui.statRival.style.color = beatAI ? "#22f59a" : "#ff2e97";
      } else {
        this.ui.statRival.textContent = beatAI ? "BEAT AI RIVAL (+1000)" : "AI RIVAL FINISHED FIRST";
        this.ui.statRival.style.color = beatAI ? "#22f59a" : "#ff2e97";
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
      if (this.levelTimeLimit > 0 && this.raceTime >= this.levelTimeLimit) {
        this._gameOverTimeout();
        return;
      }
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

      this.aiCar.update(dt, this.track);

      // Update moving obstacles (Level 2+) & check collision
      for (let i = 0; i < this.track.movingObstacles.length; i++) {
        const obs = this.track.movingObstacles[i];
        const shift = Math.sin(this.raceTime * obs.speed + obs.phase) * obs.amp;
        obs.x = obs.baseX + obs.nx * shift;
        obs.y = obs.baseY + obs.ny * shift;
        const odx = this.car.x - obs.x;
        const ody = this.car.y - obs.y;
        const odist = Math.hypot(odx, ody);
        if (odist < obs.radius + 18) {
          this.car.vx *= 0.45;
          this.car.vy *= 0.45;
          if (this.bumpCooldown <= 0) {
            this.obstacleHits += 1;
            this.camera.shake = 9;
            this.sound.bump();
            this.bumpCooldown = 0.3;
          }
        }
      }

      // Player vs AI Rival sprite collision
      const dx = this.car.x - this.aiCar.x;
      const dy = this.car.y - this.aiCar.y;
      const distBetween = Math.hypot(dx, dy);
      const minSep = 36;
      if (distBetween > 0 && distBetween < minSep) {
        const nx = dx / distBetween;
        const ny = dy / distBetween;
        const overlap = minSep - distBetween;
        this.car.x += nx * overlap;
        this.car.y += ny * overlap;
        this.car.vx += nx * 120;
        this.car.vy += ny * 120;
        if (this.bumpCooldown <= 0) {
          this.camera.shake = 6;
          this.sound.bump();
          this.bumpCooldown = 0.22;
          for (let i = 0; i < 6; i++) {
            this.particles.spawn(
              (this.car.x + this.aiCar.x) / 2,
              (this.car.y + this.aiCar.y) / 2,
              (Math.random() - 0.5) * 220,
              (Math.random() - 0.5) * 220,
              "#ffb800",
              3.5,
              0.24
            );
          }
        }
      }

      this.recorder.record(this.raceTime, this.car);
      this.ghost.update(this.raceTime);
      this.particles.update(dt);

      // Score accumulation
      this.score += (this.car.speed * 0.08 + (this.car.drifting ? 45 : 0) + (this.car.boosting ? 60 : 0)) * dt;
      if (this.car.hitBoostPad) this.score += 120 * dt;

      const playerProg = (this.lap - 1) + closest.progress;
      const aiProg = this.aiCar.getTotalProgress(this.track);
      const isAhead = playerProg >= aiProg;
      if (isAhead && !this.wasAheadOfAI) this.score += 250;
      this.wasAheadOfAI = isAhead;

      this.sound.updateEngine(Utils.clamp(this.car.speed / 550, 0, 1), true, this.car.boosting);

      const lookX = this.car.x + this.car.vx * 0.24;
      const lookY = this.car.y + this.car.vy * 0.24;
      this.camera.x = Utils.lerp(this.camera.x, lookX, 1 - Math.exp(-7 * dt));
      this.camera.y = Utils.lerp(this.camera.y, lookY, 1 - Math.exp(-7 * dt));
      this.camera.shake *= Math.exp(-12 * dt);

      // Checkpoints & Laps
      const p = closest.progress;
      if (p > 0.22 && p < 0.45) this.checkpointMask |= 1;
      if (p > 0.5 && p < 0.72) this.checkpointMask |= 2;
      if (p > 0.78 && p < 0.96) this.checkpointMask |= 4;

      if (this.checkpointMask === 7 && p < 0.1) {
        const lapTime = this.raceTime - this.lapStartTime;
        this.lapStartTime = this.raceTime;
        if (lapTime < this.bestLapThisRace) this.bestLapThisRace = lapTime;
        this.checkpointMask = 0;
        this.score += 500;

        if (this.lap >= TOTAL_LAPS) {
          this._finishRace();
        } else {
          this.lap += 1;
          this.sound.lapChime();
        }
      }

      this._updateHUD(closest.progress);
    }

    _gameOverTimeout() {
      this.state = "finished";
      this.sound.updateEngine(0, false, false);
      this.sound.bump();
      this.ui.hud.classList.add("hidden");
      this.ui.finishOverlay.classList.remove("hidden");
      this.ui.finishBadge.textContent = "LEVEL 2 TIME LIMIT";
      this.ui.finishTitle.textContent = "TIME'S UP!";
      this.ui.statScore.textContent = Math.round(this.score).toLocaleString();
      this.ui.statTotal.textContent = "00:00.00";
      this.ui.statBestLap.textContent = Utils.formatTime(this.bestLapThisRace);
      this.ui.statTopSpeed.textContent = `${this.car.topSpeedKmh} KM/H`;
      this.ui.statRival.textContent = "GAME OVER — TRY AGAIN";
      this.ui.statRival.style.color = "#ff2e97";
    }

    _updateHUD(progress = 0) {
      const levelEl = document.getElementById("hud-level");
      if (levelEl) {
        const levelMap = { speedway: "LV 1", circuit: "LV 2", canyon: "LV 3" };
        levelEl.textContent = levelMap[this.selectedTrackId] || "LV 1";
      }
      this.ui.hudScore.textContent = Math.round(this.score).toLocaleString();
      this.ui.hudLap.textContent = `${this.lap}/${TOTAL_LAPS}`;
      if (this.levelTimeLimit > 0) {
        const rem = Math.max(0, this.levelTimeLimit - this.raceTime);
        this.ui.hudTime.textContent = Utils.formatTime(rem);
        this.ui.hudTime.style.color = rem <= 10 ? "#ff2e97" : "#00f0ff";
      } else {
        this.ui.hudTime.textContent = Utils.formatTime(this.raceTime);
        this.ui.hudTime.style.color = "#00f0ff";
      }
      this.ui.hudSpeed.textContent = String(Math.round(this.car.speed * 0.42));
      this.ui.hudNitroFill.style.width = `${Math.round(this.car.nitro)}%`;

      const playerProg = (this.lap - 1) + progress;
      const aiProg = this.aiCar.getTotalProgress(this.track);
      const isAhead = playerProg >= aiProg;
      this.ui.hudRivalStatus.textContent = isAhead ? "1ST" : "2ND";
      this.ui.hudRivalStatus.style.color = isAhead ? "#22f59a" : "#ff2e97";

      if (this.savedRecord && Number.isFinite(this.savedRecord.bestTotal)) {
        this.ui.hudBest.textContent = `BEST ${Utils.formatTime(this.savedRecord.bestTotal)}`;
        const ghostRatio = Utils.clamp(this.raceTime / this.savedRecord.bestTotal, 0, 1);
        const estDelta = (ghostRatio * TOTAL_LAPS - playerProg) * (this.savedRecord.bestTotal / TOTAL_LAPS);
        this.ui.hudDelta.classList.remove("hidden", "ahead", "behind");
        this.ui.hudDelta.textContent = `COPY ${Utils.formatDelta(estDelta)}`;
        this.ui.hudDelta.classList.add(estDelta <= 0 ? "ahead" : "behind");
      } else {
        this.ui.hudBest.textContent = "BEST --:--.--";
        this.ui.hudDelta.classList.add("hidden");
      }
    }

    _render() {
      const ctx = this.ctx;
      const t = this.track.theme;
      const b = this.track.bounds;

      ctx.fillStyle = t.ground;
      ctx.fillRect(0, 0, this.viewW, this.viewH);

      // Subtle arena background grid (fixed to screen)
      ctx.strokeStyle = t.groundAlt;
      ctx.lineWidth = 1.5;
      const bgGrid = 64;
      ctx.beginPath();
      for (let x = 0; x <= this.viewW; x += bgGrid) {
        ctx.moveTo(x, 0);
        ctx.lineTo(x, this.viewH);
      }
      for (let y = 0; y <= this.viewH; y += bgGrid) {
        ctx.moveTo(0, y);
        ctx.lineTo(this.viewW, y);
      }
      ctx.stroke();

      // Single-screen camera: fit the entire track inside the viewport (no scrolling)
      const trackW = b.maxX - b.minX;
      const trackH = b.maxY - b.minY;
      const pad = 42;
      const fitScale = Math.min(
        (this.viewW - pad * 2) / Math.max(1, trackW),
        (this.viewH - pad * 2) / Math.max(1, trackH)
      );
      const centerX = (b.minX + b.maxX) / 2;
      const centerY = (b.minY + b.maxY) / 2;

      ctx.save();
      const shakeX = (Math.random() - 0.5) * this.camera.shake;
      const shakeY = (Math.random() - 0.5) * this.camera.shake;
      ctx.translate(this.viewW / 2 + shakeX, this.viewH / 2 + shakeY);
      ctx.scale(fitScale, fitScale);
      ctx.translate(-centerX, -centerY);

      // Decorative environment props (light towers / neon pylons around arena)
      for (let i = 0; i < this.track.points.length; i += 14) {
        const pt = this.track.points[i];
        const distOut = this.track.halfWidth + 78;
        const px = pt.x + pt.nx * distOut;
        const py = pt.y + pt.ny * distOut;
        ctx.fillStyle = "rgba(0, 240, 255, 0.14)";
        ctx.beginPath();
        ctx.arc(px, py, 20, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = t.accent;
        ctx.beginPath();
        ctx.arc(px, py, 6, 0, Math.PI * 2);
        ctx.fill();
      }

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

      // Outer track boundary barrier
      tracePath();
      ctx.strokeStyle = t.barrier;
      ctx.lineWidth = this.track.roadWidth + 46;
      ctx.stroke();

      // Kerbs (track boundaries)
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

      // Asphalt surface
      tracePath();
      ctx.strokeStyle = t.road;
      ctx.lineWidth = this.track.roadWidth;
      ctx.stroke();

      // Center dashed road markings
      tracePath();
      ctx.strokeStyle = t.roadLine;
      ctx.lineWidth = 4;
      ctx.setLineDash([26, 26]);
      ctx.stroke();
      ctx.setLineDash([]);

      // Start / Finish Zone & Starting Grid Boxes
      const sp = this.track.points[0];
      ctx.save();
      ctx.translate(sp.x, sp.y);
      ctx.rotate(sp.angle);

      // Finish zone glow
      ctx.fillStyle = "rgba(0, 240, 255, 0.14)";
      ctx.fillRect(-30, -this.track.halfWidth, 60, this.track.roadWidth);

      // Checkered finish line
      const rows = 2;
      const cols = 10;
      const cellW = 14;
      const cellH = this.track.roadWidth / cols;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          ctx.fillStyle = (r + c) % 2 === 0 ? "#ffffff" : "#0b1120";
          ctx.fillRect(-cellW + r * cellW, -this.track.halfWidth + c * cellH, cellW, cellH);
        }
      }

      // Starting grid boxes (YOU & RIVAL)
      ctx.strokeStyle = "rgba(255, 255, 255, 0.55)";
      ctx.lineWidth = 3;
      ctx.strokeRect(-72, -48, 52, 34);
      ctx.strokeRect(-72, 14, 52, 34);
      ctx.restore();

      // Boost pads
      this.track.boostPads.forEach((pad) => {
        ctx.save();
        ctx.translate(pad.x, pad.y);
        ctx.rotate(pad.angle);
        ctx.fillStyle = "rgba(0, 240, 255, 0.2)";
        ctx.fillRect(-28, -22, 56, 44);
        ctx.strokeStyle = "#00f0ff";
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

      this.skids.draw(ctx);

      // Draw moving obstacles (Level 2+)
      for (let i = 0; i < this.track.movingObstacles.length; i++) {
        const obs = this.track.movingObstacles[i];
        ctx.save();
        ctx.translate(obs.x, obs.y);
        // Track rail showing shifting path
        ctx.strokeStyle = "rgba(255, 184, 0, 0.25)";
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(obs.baseX - obs.x - obs.nx * obs.amp, obs.baseY - obs.y - obs.ny * obs.amp);
        ctx.lineTo(obs.baseX - obs.x + obs.nx * obs.amp, obs.baseY - obs.y + obs.ny * obs.amp);
        ctx.stroke();

        ctx.fillStyle = "rgba(255, 46, 151, 0.28)";
        ctx.beginPath();
        ctx.arc(0, 0, obs.radius + 8, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#ff2e97";
        ctx.strokeStyle = "#ffb800";
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(0, 0, obs.radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }

      // Visual Route Tracking System (toggleable)
      if (this.showRoutes) {
        const drawRoute = (samples, color) => {
          if (!samples || samples.length < 2) return;
          ctx.save();
          ctx.strokeStyle = color;
          ctx.lineWidth = 4;
          ctx.lineJoin = "round";
          ctx.lineCap = "round";
          ctx.beginPath();
          for (let i = 0; i < samples.length; i++) {
            const sx = samples[i][1];
            const sy = samples[i][2];
            if (i === 0) ctx.moveTo(sx, sy);
            else ctx.lineTo(sx, sy);
          }
          ctx.stroke();

          // Starting point marker
          const start = samples[0];
          ctx.fillStyle = "#22f59a";
          ctx.beginPath();
          ctx.arc(start[1], start[2], 7, 0, Math.PI * 2);
          ctx.fill();

          // Ending point marker
          const end = samples[samples.length - 1];
          ctx.fillStyle = "#ffb800";
          ctx.beginPath();
          ctx.arc(end[1], end[2], 7, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        };

        // AI copied route (red line)
        if (this.ghost.active) {
          drawRoute(this.ghost.samples, "rgba(255, 59, 92, 0.72)");
        }
        // Player current route (blue line)
        drawRoute(this.recorder.samples, "rgba(56, 189, 248, 0.85)");
      }

      this.particles.draw(ctx);

      // Ghost Rival Copy
      if (this.ghost.active && this.state !== "menu") {
        this.car.draw(ctx, {
          ghost: true,
          bodyColor: "#e2e8f0",
          accentColor: "#00f0ff",
          glowColor: "rgba(0,240,255,0.65)",
          x: this.ghost.x,
          y: this.ghost.y,
          angle: this.ghost.angle,
          boosting: this.ghost.boosting,
          label: "COPY",
        });
      }

      // AI Rival Car
      this.car.draw(ctx, {
        bodyColor: "#ff2e97",
        accentColor: "#ffb800",
        glowColor: "rgba(255,46,151,0.7)",
        x: this.aiCar.x,
        y: this.aiCar.y,
        angle: this.aiCar.angle,
        boosting: this.aiCar.boosting,
        label: this.state === "menu" ? "AI RIVAL" : "RIVAL",
      });

      // Player Car
      this.car.draw(ctx, {
        bodyColor: "#00f0ff",
        accentColor: "#ffffff",
        glowColor: "rgba(0,240,255,0.75)",
        label: "YOU",
      });

      ctx.restore();

      if (this.state === "racing" || this.state === "countdown" || this.state === "paused") {
        this.minimap.render(this.track, this.car, this.aiCar, this.ghost);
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
