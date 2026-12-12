// Single-player split timing and non-interactive replays, indexed by simulation time.
(function () {
  'use strict';
  var TB = window.TB, road = TB.road, U = TB.util;
  var timing = (TB.timing = { run: null });
  var prefix = 'bikerace.ghost.v1.';
  var memory = Object.create(null);
  var MAX_FRAMES = 4096;

  function checkpoints(G) {
    var trial = road.track.trial, seg = TB.C.segL;
    if (G.practice) return [
      { name: 'Apex', z: trial.apex * seg },
      { name: 'Corner exit', z: trial.exit * seg },
      { name: 'Timing line', z: G.finishZ }
    ];
    var first = G.finishZ / 3, second = G.finishZ * 2 / 3;
    if (trial) {
      first = trial.finish * seg;
      var ridgeEnd = road.segs.findIndex(function (s, i, list) { return i && list[i - 1].ridge && !s.ridge; });
      if (ridgeEnd > trial.finish) second = ridgeEnd * seg;
    }
    return [
      { name: trial ? 'Hairpin straight' : 'Sector 1', z: first },
      { name: trial ? 'Ridge descent' : 'Sector 2', z: second },
      { name: 'Finish', z: G.finishZ }
    ];
  }

  function valid(record, run) {
    if (!record || !Number.isFinite(record.time) || record.time <= 0 ||
        !Array.isArray(record.splits) || record.splits.length !== run.gates.length ||
        !Array.isArray(record.frames) || record.frames.length < 2 || record.frames.length > MAX_FRAMES + 1) return false;
    var lastT = -1, lastZ = -Infinity;
    for (var frame of record.frames) {
      if (!Array.isArray(frame) || frame.length !== 5 || !frame.every(Number.isFinite) ||
          frame[0] <= lastT || frame[1] < lastZ || Math.abs(frame[2]) > 2500 || Math.abs(frame[3]) > 1100) return false;
      lastT = frame[0]; lastZ = frame[1];
    }
    return record.frames[0][0] === 0 && record.frames[0][1] === Math.round(run.startZ) &&
      lastZ === Math.round(run.finishZ) && Math.abs(lastT - record.time * 1000) <= 1 &&
      record.splits.every(function (t, i, a) { return Number.isFinite(t) && t > 0 && (!i || t >= a[i - 1]) && t <= record.time; });
  }

  function read(run) {
    var record = memory[run.key];
    try {
      var raw = window.localStorage.getItem(run.key);
      if (raw) {
        var stored = JSON.parse(raw);
        if (valid(stored, run) && (!record || stored.time < record.time)) record = stored;
      }
    } catch (e) { /* private browsing or a truncated save */ }
    return record || null;
  }

  function sample(run, t, p, z) {
    var frames = run.frames, ms = Math.round(t * 1000);
    var pose = [ms, Math.round(z), Math.round(p.x * 1000), Math.round(p.lean * 1000), p.crashT >= 0 ? 1 : 0];
    if (frames.length && frames[frames.length - 1][0] === ms) { frames[frames.length - 1] = pose; return; }
    if (frames.length >= MAX_FRAMES) {
      run.frames = frames = frames.filter(function (_, i) { return i % 2 === 0; });
      run.interval *= 2;
    }
    frames.push(pose);
    run.nextSample = t + run.interval;
  }

  timing.begin = function () {
    var G = TB.G;
    if (G.duo) { timing.run = null; return; }
    var surface = road.grip < 1 ? 'wet' : 'dry';
    var group = G.practice ? 'hairpin.' + TB.save.bike : 'race.' + G.trackIdx + '.' + TB.save.level;
    var run = timing.run = {
      key: prefix + group + '.' + surface, surface: surface, startZ: TB.player.z, finishZ: G.finishZ,
      gates: checkpoints(G), splits: [], frames: [], interval: 0.125, nextSample: 0,
      invalid: G.assisted ? 'Demo run' : '', best: null, improved: false, complete: false
    };
    if (!run.invalid) run.best = read(run);
    sample(run, 0, TB.player, run.startZ);
  };

  timing.surfaceChanged = function () {
    var G = TB.G, run = timing.run;
    if (!G || !run || run.complete) return;
    var state = G.state === 'paused' ? G.prevState : G.state;
    if (state === 'countdown') timing.begin();
    else if (state === 'race') { run.invalid = 'Surface changed'; run.best = null; }
  };

  timing.step = function (p, prevZ, time, dt) {
    var run = timing.run;
    if (!run || run.complete) return;
    while (run.splits.length < run.gates.length) {
      var gate = run.gates[run.splits.length];
      if (p.z < gate.z) break;
      var part = U.clamp((gate.z - prevZ) / Math.max(1, p.z - prevZ), 0, 1);
      run.splits.push(time - dt + dt * part);
    }
    if (run.splits.length === run.gates.length) {
      run.complete = true;
      run.time = run.splits[run.splits.length - 1];
      if (run.invalid) return;
      sample(run, run.time, p, run.finishZ);
      // Re-read at the line in case another tab just posted a faster run.
      var best = read(run);
      run.personalBestTime = best ? Math.min(best.time, run.time) : run.time;
      if (!best || run.time < best.time) {
        var record = { time: run.time, splits: run.splits.slice(), frames: run.frames };
        memory[run.key] = record; run.improved = true;
        try { window.localStorage.setItem(run.key, JSON.stringify(record)); } catch (e) { /* session best is still playable */ }
      }
    } else if (!run.invalid && time + 1e-7 >= run.nextSample) {
      sample(run, time, p, p.z);
    }
  };

  // Interpolate a pose for the renderer. A ghost never enters the field of riders.
  timing.pose = function (time, out) {
    var run = timing.run;
    if (!run || !run.best || time < 0 || time > run.best.time) return false;
    var frames = run.best.frames, ms = time * 1000, lo = 0, hi = frames.length - 1;
    while (hi - lo > 1) {
      var mid = (lo + hi) >> 1;
      if (frames[mid][0] <= ms) lo = mid; else hi = mid;
    }
    var a = frames[lo], b = frames[hi], f = U.clamp((ms - a[0]) / (b[0] - a[0]), 0, 1);
    if (a[4] || b[4]) return false;
    out.z = U.lerp(a[1], b[1], f);
    out.x = U.lerp(a[2], b[2], f) / 1000;
    out.lean = U.lerp(a[3], b[3], f) / 1000;
    return true;
  };
})();
