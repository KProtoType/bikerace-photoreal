const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const stepsPerSecond = 60;
const dt = 1 / stepsPerSecond;
const sources = Array.from(fs.readFileSync(path.join(root, 'index.html'), 'utf8')
  .matchAll(/<script src="(src\/[\w-]+\.js)(?:\?[^"]*)?"><\/script>/g),
  ([, file]) => new vm.Script(fs.readFileSync(path.join(root, file), 'utf8'), { filename: file }));

function game(storage = new Map()) {
  const context = vm.createContext({
    localStorage: {
      getItem(key) { return storage.get(key) ?? null; },
      setItem(key, value) { storage.set(key, value); }
    }
  });
  context.window = context;
  for (const source of sources) source.runInContext(context);
  vm.runInContext('Math.random = TB.util.rng(12345)', context);
  context.TB.loadSave();
  return context.TB;
}

function tap(tb, key) {
  tb.input.press(key); tb.update(dt); tb.input.release(key);
}

test('steering at rest, lean-in and reversing direction on all four bikes', () => {
  const tb = game();
  tb.road.build(tb.tracks[0]);
  for (const bike of tb.bikes) {
    const p = tb.playerCtl.create(bike);
    for (let i = 0; i < stepsPerSecond; i++) tb.playerCtl.update(p, dt, { right: true }, true);
    assert.deepEqual([p.x, p.z, p.speed, p.lean], [0, 0, 0, 0]);
    p.speed = 6000;
    tb.playerCtl.update(p, dt, { right: true }, true);
    const firstLean = p.lean;
    assert.ok(firstLean > 0 && firstLean < 0.3 && p.x > 0);
    for (let i = 0; i < 10; i++) tb.playerCtl.update(p, dt, { right: true }, true);
    assert.ok(p.lean > firstLean);
    tb.playerCtl.update(p, dt, { left: true }, true);
    assert.ok(p.lean > 0, 'reversing input must first roll the bike upright');
  }
});

test('wet braking takes more distance and the garage reports the lower corner speed', () => {
  const tb = game();
  tb.road.build(tb.tracks[0]);
  function stop(wet) {
    tb.road.setWet(wet);
    const bike = tb.bikes[2], p = tb.playerCtl.create(bike);
    p.speed = 60 / tb.C.mphK;
    for (let i = 0; i < 600 && p.speed > 0; i++) tb.playerCtl.update(p, dt, { down: true }, true);
    assert.equal(p.speed, 0);
    return { distance: p.z * tb.C.S, hairpin: tb.playerCtl.stats(bike).hairpin };
  }
  const dry = stop(false), wet = stop(true);
  assert.ok(dry.distance > 25 && dry.distance < 40);
  assert.ok(wet.distance > dry.distance * 1.18);
  assert.ok(wet.hairpin < dry.hairpin);
});

test('a powered bike builds a draft in a live rider’s wake, carries speed out, and can cancel by braking', () => {
  const tb = game();
  tb.road.build(tb.tracks[1]);
  const p = tb.playerCtl.create(tb.bikes[2]), solo = tb.playerCtl.create(tb.bikes[2]);
  const lead = tb.playerCtl.create(tb.bikes[2]);
  p.speed = solo.speed = 40 / tb.C.mphK;
  for (let i = 0; i < 100; i++) {
    lead.z = p.z + 2000; lead.x = p.x; lead.speed = p.speed;
    tb.playerCtl.update(p, dt, { up: true }, true, [lead]);
    tb.playerCtl.update(solo, dt, { up: true }, true);
  }
  assert.ok(p.draft > 0.85 && p.speed > solo.speed && p.z > solo.z);
  lead.x = p.x + 0.35;
  tb.playerCtl.update(p, dt, { up: true }, true, [lead]);
  assert.equal(p.wake, null); assert.ok(p.slingshot > 0.7);
  tb.playerCtl.update(p, dt, { down: true }, true, [lead]);
  assert.equal(p.slingshot, 0);
  for (const state of [{ z: p.z - 10 }, { finished: true }, { crashT: 0 }, { health: 0 }]) {
    Object.assign(lead, { z: p.z + 2000, x: p.x, speed: p.speed, health: 100, crashT: -1, finished: false }, state);
    tb.playerCtl.update(p, dt, { up: true }, true, [lead]);
    assert.equal(p.wake, null);
  }
});

// Same fixed-step rider aims for the same line on both attempts. Only its
// braking point changes. The timing line sits well beyond the physical corner.
function rideTrial(tb, wet, brakeMetres) {
  tb.road.setWet(wet); tb.startRace(0, true);
  const trial = tb.road.track.trial, seg = tb.C.segL;
  let exitMph = 0, warnings = 0;
  for (let i = 0; i < 2400 && tb.G.state !== 'results'; i++) {
    const p = tb.player, s = p.z / seg, mph = p.speed * tb.C.mphK;
    const distance = (trial.apex - s) * seg * tb.C.S;
    const brake = brakeMetres && distance <= brakeMetres && s < trial.exit - 10 && mph > 50;
    const targetX = s < trial.apex - 20 ? 0.30 : s <= trial.exit - 9 ? -0.20 : 0.05;
    const upcoming = tb.road.segAt(p.z + p.speed * 0.16);
    const turn = (targetX - p.x) * 2.2 + tb.racer.curveDemand(p.speed, upcoming, p.bike.handle);
    tb.input.down = {
      ArrowUp: !brake && (s >= trial.exit - 12 || !brakeMetres || distance > brakeMetres || mph < 49),
      ArrowDown: !!brake, ArrowLeft: turn < -0.13, ArrowRight: turn > 0.13
    };
    tb.update(dt);
    if (s <= trial.exit && p.z / seg > trial.exit) exitMph = p.speed * tb.C.mphK;
    if (p.scrub > 0.24 && p.crashT < 0) warnings++;
  }
  assert.equal(tb.G.state, 'results'); assert.equal(tb.timing.run.splits.length, 3);
  return { time: tb.G.results.time, exitMph, crashes: tb.player.crashes, warnings };
}

test('braking before the Emerald Ridge hairpin beats a flat-out run on both surfaces', () => {
  const tb = game();
  const save = JSON.stringify(tb.save);
  for (const wet of [false, true]) {
    const late = rideTrial(tb, wet, 0), early = rideTrial(tb, wet, wet ? 38 : 24);
    assert.ok(late.warnings > 0);
    assert.equal(early.crashes, 0);
    assert.ok(early.time < late.time && early.exitMph > late.exitMph);
  }
  assert.equal(JSON.stringify(tb.save), save, 'a trial must not pay race prizes or unlock a podium');
});

test('the fastest ghost survives reload, interpolates and stays separate by course, bike (trial) and surface', () => {
  const storage = new Map(), tb = game(storage);
  const best = rideTrial(tb, false, 24);
  const slower = rideTrial(tb, false, 0);
  assert.ok(slower.time > best.time); assert.equal(tb.timing.run.improved, false);
  const next = game(storage);
  next.startRace(0, true);
  const run = next.timing.run, pose = {};
  assert.equal(run.best.time, best.time);
  assert.ok(next.timing.pose(best.time / 2, pose));
  assert.ok(pose.z > run.startZ && pose.z < run.finishZ && Number.isFinite(pose.lean));
  assert.equal(next.timing.pose(best.time + 1, pose), false);
  assert.equal(next.rivals.list.length, 0);
  next.road.setWet(true); assert.equal(next.timing.run.best, null);
  next.road.setWet(false); assert.equal(next.timing.run.best.time, best.time);
  next.save.bike = 1; next.startRace(0, true); assert.equal(next.timing.run.best, null);
  next.startRace(0); assert.equal(next.timing.run.best, null); assert.equal(next.rivals.list.length, 8);
});

test('paused time, retries, live weather changes and bad storage cannot replace a solo best', () => {
  const storage = new Map(), tb = game(storage);
  rideTrial(tb, false, 24); const original = new Map(storage);
  tap(tb, 'Enter'); assert.equal(tb.G.state, 'countdown');
  while (tb.G.state === 'countdown') tb.update(dt);
  tap(tb, 'KeyP'); const before = tb.G.raceTime;
  for (let i = 0; i < 60; i++) tb.update(dt);
  assert.equal(tb.G.raceTime, before);
  tb.road.setWet(true); assert.ok(tb.timing.run.invalid); assert.equal(tb.timing.run.best, null);
  tap(tb, 'Enter'); tb.player.z = tb.G.finishZ - 1; tb.player.speed = 6000; tb.update(dt);
  assert.deepEqual(storage, original);
  tb.road.setWet(false); tb.startRace(0, true);
  storage.set(tb.timing.run.key, '{"frames":');
  const fresh = game(storage); fresh.startRace(0, true);
  assert.equal(fresh.timing.run.best, null);
});

test('all three normal races still finish, pay prizes, and record ghosts independently of older numeric records', () => {
  const storage = new Map();
  storage.set('throttleBrawl.previewSave.v1', JSON.stringify({ cash: 3456, best: [3, 4, 5], bike: 2 }));
  const tb = game(storage);
  assert.deepEqual(Array.from(tb.save.best[0]), [3, 4, 5]);
  for (let i = 0; i < tb.tracks.length; i++) {
    tb.startRace(i);
    while (tb.G.state === 'countdown') tb.update(dt);
    // Drive the actual race update at checkpoints to exercise finish and saving
    // without timing a full AI race in the unit suite.
    const firstCash = tb.save.cash;
    for (const g of tb.timing.run.gates) {
      tb.player.z = g.z - 30; tb.player.x = 0; tb.player.speed = 4000; tb.update(dt);
    }
    while (tb.G.state !== 'results') tb.update(dt);
    assert.ok(tb.G.results.prize > 0 && tb.save.cash > firstCash);
    const time = tb.G.results.time;
    tb.startRace(i);
    assert.equal(tb.timing.run.best.time, time);
    assert.equal(tb.G.total, 9);
  }
  tb.duoAllowed = true; tb.G.duo = true; tb.startRace(1);
  assert.equal(tb.humans.length, 2); assert.equal(tb.G.total, 9); assert.equal(tb.timing.run, null);
});

test('four engines rev on the grid and shift up and down without hunting or changing speed', () => {
  const tb = game(), patterns = new Set();
  for (const [i, bike] of tb.bikes.entries()) {
    tb.save.bike = i;
    tb.startRace(0, true);
    const r = tb.player, { motor } = r.drive;
    patterns.add(motor.pulses.join(','));
    assert.equal(r.bike, bike);
    const start = r.z;
    tb.input.down = { ArrowUp: true };
    for (let j = 0; j < 45; j++) tb.update(dt);
    assert.equal(r.z, start);
    assert.ok(r.drive.rpm > motor.idle * 2);
    assert.equal(r.drive.gear, 1);
    r.revving = false;
    function step(ratio, braking) {
      r.speed = r.maxSp * ratio;
      r.brake = braking; r.throttle = braking ? 0 : 1;
      tb.motion.step(r, dt);
      assert.equal(r.speed, r.maxSp * ratio);
      assert.ok(r.drive.rpm >= motor.idle && r.drive.rpm <= motor.limit);
      assert.ok(r.drive.gear >= 1 && r.drive.gear <= motor.ratios.length);
    }
    for (let j = 0; j <= 420; j++) step(j / 420, false);
    assert.equal(r.drive.gear, motor.ratios.length);
    assert.equal(r.drive.shifts, motor.ratios.length - 1);
    for (let j = 420; j >= 0; j--) step(j / 420, true);
    assert.equal(r.drive.gear, 1);
    assert.equal(r.drive.shifts, 2 * (motor.ratios.length - 1));
  }
  assert.equal(patterns.size, 4);
});

test('load moves to opposite axles on gas and brake, the rider braces, and the springs settle', () => {
  const tb = game();
  tb.startRace(0, true);
  const r = tb.player, s = r.suspension;
  function advance(a, seconds) {
    r.brake = a < 0; r.throttle = a > 0 ? 1 : 0;
    for (let i = 0; i < seconds * 60; i++) {
      r.speed += a * dt / tb.C.S;
      r.z += r.speed * dt;
      tb.motion.step(r, dt);
      for (const axle of [s.front, s.rear]) assert.ok(axle.travel >= -0.047 && axle.travel <= 0.088);
    }
  }
  r.z = 12000; r.speed = 5000;
  advance(8, 0.7);
  assert.ok(s.rear.travel > 0.02 && s.front.travel < 0 && s.pitch < 0);
  const tuck = r.pose.tuck;
  advance(-10, 0.5);
  assert.ok(s.front.travel > 0.04 && s.rear.travel < 0 && s.pitch > 0.03);
  assert.ok(r.pose.brace > 0.8 && r.pose.tuck < tuck);
  r.x = 1.1; r.lean = -0.9;
  advance(0, 0.5);
  assert.ok(r.pose.rise > 0.75 && r.pose.hang < -0.7);
  r.x = 0; r.lean = 0; r.speed = 0;
  advance(0, 2);
  assert.ok(Math.abs(s.front.travel) < 0.0001 && Math.abs(s.rear.travel) < 0.0001);
});

test('independent bike and rider impacts, wet slides, pause and safe recovery', () => {
  const tb = game();
  function fall(wet, kind, mph) {
    tb.road.setWet(wet); tb.startRace(0, true);
    const r = tb.player;
    tb.G.state = 'race'; r.z = 12000; r.speed = mph / tb.C.mphK;
    assert.equal(tb.racer.crash(r, kind, 1), true);
    assert.equal(tb.racer.crash(r, kind, 1), false);
    let high = 0;
    for (let i = 0; i < 120; i++) {
      const speed = r.speed;
      tb.update(dt);
      assert.ok(r.speed <= speed && r.speed >= 0);
      const b = r.fall.rider;
      high = Math.max(high, b.y);
      assert.ok(b.y >= 0.19 && Math.abs(b.x) <= tb.racer.maxX());
    }
    assert.ok(r.fall.rider.impacts > 0 && !r.fall.rider.air);
    assert.ok(Math.abs(r.fall.rider.z - r.z) * tb.C.S > 0.3);
    const distance = (r.z - 12000) * tb.C.S;
    tap(tb, 'KeyP');
    const paused = JSON.stringify(r.fall);
    for (let i = 0; i < 60; i++) tb.update(dt);
    assert.equal(JSON.stringify(r.fall), paused);
    tap(tb, 'KeyP');
    for (let i = 0; i < 30; i++) tb.update(dt);
    assert.equal(r.crashT, -1); assert.equal(r.fall, null);
    assert.ok(Math.abs(r.x) <= 0.6 && r.shield > 0);
    assert.equal(tb.racer.crash(r, 'traffic', -1), false);
    return { distance, high };
  }
  const dry = fall(false, 'offroad', 70);
  assert.ok(fall(true, 'offroad', 70).distance > dry.distance);
  assert.ok(fall(false, 'offroad', 40).distance < dry.distance);
  const impact = fall(false, 'traffic', 70);
  assert.ok(impact.distance < dry.distance && impact.high > dry.high + 0.4);
});

test('a wreck cannot finish or record a ghost while the rider is down', () => {
  const tb = game();
  tb.startRace(0, true);
  tb.G.state = 'race';
  const r = tb.player;
  r.z = tb.G.finishZ - 15; r.speed = 7000; r.health = 0;
  tb.racer.crash(r, 'ko', -1);
  for (let i = 0; i < 290; i++) tb.update(dt);
  assert.equal(r.finished, false); assert.equal(tb.timing.run.complete, false);
  assert.equal(r.speed, 0); assert.ok(r.down > 0);
  for (let i = 0; i < 15; i++) tb.update(dt);
  assert.ok(r.health > 0 && r.shield > 0 && r.finished && tb.timing.run.complete);
  assert.ok(tb.timing.run.time >= 5);
});
