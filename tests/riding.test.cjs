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
