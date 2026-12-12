// Player bike dynamics, shared by keyboard, touch and both split-screen riders.
(function () {
  'use strict';
  var TB = window.TB, C = TB.C, U = TB.util, RC = TB.racer;
  var P = (TB.playerCtl = {});
  var LOOK = [{ suit: '#2b6a86', helmet: '#c99a2a' }, { suit: '#9a3f24', helmet: '#d8d4cc' }];

  P.create = function (bike, idx, duo) {
    idx = idx || 0;
    var p = RC.make({ name: duo ? 'P' + (idx + 1) : 'YOU', isPlayer: true, suit: LOOK[idx].suit, body: bike.body, helmet: LOOK[idx].helmet, hp: 100 });
    p.bike = bike; p.idx = idx; p.label = duo ? 'P' + (idx + 1) + ' ' : ''; p.place = 9;
    p.maxSp = C.baseMax * 0.92 * bike.top;
    p.draft = 0; p.slingshot = 0; p.scrub = 0; p.slide = 0; p.wake = null; p.brake = false;
    return p;
  };

  function acceleration(bike, maxSp, sp) {
    return maxSp / 5.5 * bike.accel * (1 - 0.55 * sp * sp);
  }

  // Full-bank lateral speed, in road half-widths per second. The tyres must roll to steer.
  function turnRate(sp, handle, grip) {
    return 2.75 * handle * grip * (1 - Math.exp(-5 * sp)) * (0.8 + 0.2 * Math.min(sp, 1));
  }

  function maxBank(sp) { return Math.min(1, sp * 5); }

  P.stats = function (bike) {
    var maxSp = C.baseMax * 0.92 * bike.top, v = 0, t = 0, lo = 0, hi = 1;
    while (v * C.mphK < 60 && t < 30) {
      v += acceleration(bike, maxSp, v / maxSp) * 0.01; t += 0.01;
    }
    var hairpin = { curve: 5.7, sharp: TB.road.HAIRPIN_PUSH };
    for (var i = 0; i < 25; i++) {
      var sp = (lo + hi) / 2;
      if (turnRate(sp, bike.handle, TB.road.grip) * maxBank(sp) >= RC.curveDemand(sp * maxSp, hairpin, bike.handle)) lo = sp;
      else hi = sp;
    }
    return { top: Math.round(maxSp * 1.04 * C.mphK), t60: t, hairpin: Math.round(lo * maxSp * C.mphK) };
  };

  // Only a moving bike ahead casts a wake. Distances are measured in scene metres,
  // so the pocket feels the same on a two-lane ridge and a four-lane highway.
  function updateDraft(p, riders, dt, powered) {
    var best = null, strength = 0, previous = p.wake;
    if (powered && p.speed * C.mphK > 32 && Math.abs(p.x) < 1) {
      for (var i = 0; i < riders.length; i++) {
        var r = riders[i], gap = (r.z - p.z) * C.S;
        if (r === p || r.finished || r.crashT >= 0 || r.health <= 0 || r.speed * C.mphK < 32 || gap < 1.3 || gap > 28) continue;
        var offset = Math.abs(r.x - p.x) * TB.road.roadHalf;
        var alignment = 1 - offset / (1 + 0.012 * gap);
        var wake = alignment * Math.min(1, (28 - gap) / 15);
        if (wake > strength) { best = r; strength = wake; }
      }
    }
    p.wake = best;
    if (!powered) { p.slingshot = 0; p.draft = 0; return; }
    p.slingshot = Math.max(0, p.slingshot - dt * 0.55);
    if (best) {
      p.draft += (strength - p.draft) * (1 - Math.exp(-dt * 1.7));
    } else if (previous && previous.crashT < 0 && !previous.finished && p.draft > 0.20 &&
               Math.abs(previous.x - p.x) * TB.road.roadHalf > 0.70 && Math.abs(previous.z - p.z) * C.S < 28) {
      p.slingshot = p.draft; p.draft = 0;
    } else {
      p.draft = Math.max(0, p.draft - dt * 0.9);
    }
  }

  P.update = function (p, dt, c, racing, riders) {
    if (!RC.tick(p, dt)) return;
    var bike = p.bike, road = TB.road, seg = road.segAt(p.z), maxSp = p.maxSp;
    var oldSpeed = p.speed, sp = oldSpeed / maxSp, riding = racing && !p.finished;
    var offroad = Math.abs(p.x) > 1, grip = road.grip * (offroad ? 0.66 : 1);
    p.brake = riding && c.down;
    p.throttle = riding && c.up && !p.brake ? 1 : 0;
    updateDraft(p, riders || [], dt, p.throttle && !offroad);
    var boost = Math.max(p.draft * 0.65, p.slingshot);
    if (riding) {
      if (p.throttle) p.speed += (acceleration(bike, maxSp, sp) + maxSp * boost * 0.12) * dt;
      else p.speed -= (0.9 + 1.8 * sp * sp) / C.S * dt;
      if (p.brake) p.speed -= 10.3 / C.S * grip * (1 - 0.18 * Math.abs(p.lean)) * dt;
    } else if (p.finished) p.speed -= maxSp / 3 * dt;
    if (offroad && p.speed > maxSp * 0.3) p.speed -= maxSp / 1.6 * dt;
    var slope = (seg.p2.world.y - seg.p1.world.y) / C.segL;
    if (riding) p.speed -= U.clamp(slope * 2000, -900, 900) * dt;
    // Carry excess speed naturally out of a draft instead of snapping to the normal limiter.
    var cap = maxSp * (1.04 + 0.065 * boost);
    p.speed = U.clamp(p.speed, 0, Math.max(cap, oldSpeed - maxSp * 0.10 * dt));

    sp = p.speed / maxSp;
    p.steer = riding ? Number(!!c.right) - Number(!!c.left) : 0;
    var target = p.steer * maxBank(sp);
    var rollResponse = (10 - 4 * Math.min(sp, 1)) * bike.handle;
    p.lean += (target - p.lean) * (1 - Math.exp(-dt * rollResponse));

    // Cornering and braking share the contact patch. Scrub starts before the
    // outward demand exceeds the available turn rate, leaving time to ease off.
    var available = turnRate(sp, bike.handle, grip) * (1 - (p.brake ? 0.25 : p.throttle ? 0.04 : 0) * Math.abs(p.lean));
    var demand = RC.curveDemand(p.speed, seg, bike.handle);
    var load = Math.abs(demand) / Math.max(0.05, available);
    var scrub = U.clamp((load - 0.72) / 0.65, 0, 1);
    p.scrub += (scrub - p.scrub) * (1 - Math.exp(-dt * 10));
    var excess = U.clamp(load - 1, 0, 2);
    p.slide += (-Math.sign(demand) * excess - p.slide) * (1 - Math.exp(-dt * 5));
    // Scrubbing speed and drifting wide persist briefly past the apex.
    p.speed = Math.max(0, p.speed - 5 / C.S * Math.abs(p.slide) * dt);
    var oz = p.z;
    p.x += (p.lean * available - demand + p.slide + p.vx) * dt;
    RC.clampX(p, seg, dt);
    p.z = Math.min(road.length - 4 * C.segL, p.z + p.speed * dt);
    RC.hitScenery(p, oz);
    RC.checkOffRoad(p);
  };
})();
