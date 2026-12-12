// Fixed-step powertrain, suspension and rider inputs. The renderer and audio
// graph read the same state, even on a slow display or with sound disabled.
(function () {
  'use strict';
  var TB = window.TB, C = TB.C, R = TB.road, M = TB.motion = {};
  var clamp = TB.util.clamp, lerp = TB.util.lerp;
  function follow(a, b, rate, dt) { return lerp(a, b, 1 - Math.exp(-rate * dt)); }

  // Firing positions in a 720-degree four-stroke cycle, gear speeds as a
  // fraction of each bike's nominal top speed at the rev limit.
  M.motors = [
    { name: 'Single', idle: 1350, limit: 8100, pulses: [0], ratios: [0.31, 0.49, 0.68, 0.88, 1.13], stiffness: 0.85 },
    { name: '270° twin', idle: 1450, limit: 10000, pulses: [0, 270], ratios: [0.32, 0.48, 0.63, 0.79, 0.95, 1.13], stiffness: 0.95 },
    { name: 'V-twin', idle: 1150, limit: 7900, pulses: [0, 315], ratios: [0.34, 0.50, 0.66, 0.81, 0.96, 1.13], stiffness: 1 },
    { name: 'Inline four', idle: 1550, limit: 13400, pulses: [0, 180, 360, 540], ratios: [0.37, 0.53, 0.68, 0.83, 0.98, 1.13], stiffness: 1.15 }
  ];

  function axle() { return { travel: 0, velocity: 0, height: 0 }; }
  M.reset = function (r, index) {
    var id = r.isPlayer ? TB.bikes.indexOf(r.bike) : (index || 0) % M.motors.length;
    var motor = M.motors[Math.max(0, id)];
    r.drive = { motor: motor, gear: 1, rpm: motor.idle, load: 0, shift: 0, shifts: 0, direction: 0 };
    r.suspension = { front: axle(), rear: axle(), speed: r.speed, x: r.x, lateral: 0,
      pitch: 0, heave: 0, roadPitch: null, accel: 0, rough: 0 };
    r.pose = { hang: 0, tuck: 0, rise: 0, brace: 0, gaze: 0, breath: 0 };
    r.fall = null;
  };

  function motorStep(r, dt, speed, throttle, launch) {
    var d = r.drive, motor = d.motor, gears = motor.ratios, n = d.gear - 1;
    var ratio = r.speed / r.maxSp, was = n;
    d.shift = Math.max(0, d.shift - dt);
    // A rolling trial starts in the right gear immediately. The lower
    // downshift threshold prevents hunting at steady speed on a climb.
    var rollingStart = Math.abs(speed - r.suspension.speed * C.S) > 12;
    if (rollingStart) {
      n = 0;
      while (n < gears.length - 1 && ratio > 0.91 * gears[n]) n++;
      d.shift = 0;
    } else if (!d.shift) {
      if (n < gears.length - 1 && ratio > gears[n] * (throttle ? 0.94 : 0.85)) n++;
      else if (n && ratio < gears[n - 1] * (r.brake ? 0.72 : 0.65)) n--;
      if (was !== n) {
        d.direction = Math.sign(n - was); d.shifts++;
        d.shift = d.direction > 0 ? 0.115 : 0.15;
      }
    }
    d.gear = n + 1;
    var cut = d.shift > 0 && d.direction > 0;
    var rpm = ratio * motor.limit / gears[n];
    var slip = launch ? 0.6 : 0.31;
    rpm = Math.max(motor.idle, rpm, throttle ? motor.limit * slip : 0);
    if (d.shift && d.direction < 0) rpm += motor.limit * d.shift * 0.7;
    rpm = Math.min(motor.limit, rpm);
    d.rpm = rollingStart ? rpm : follow(d.rpm, rpm, d.shift ? 24 : 13, dt);
    d.load = follow(d.load, cut ? 0 : throttle ? 1 : 0, cut ? 50 : 14, dt);
  }

  // The same patch reaches the back tyre one wheelbase later. Sample by
  // distance, never by display time, so parked bikes stay still.
  function texture(z, rough) {
    return 0.0025 * Math.sin(z * 1.25) + 0.0018 * Math.sin(z * 2.34)
      + rough * (0.027 * Math.sin(z * 2.8) + 0.013 * Math.sin(z * 4.91 + 1.4) + 0.012 * Math.sin(z * 1.16));
  }
  function spring(axle, ground, compression, frequency, damping, dt) {
    // Semi-implicit Euler at 60 Hz. Positive travel means compression.
    var offset = ground - axle.height;
    axle.velocity += (frequency * frequency * (offset - compression) - 2 * damping * frequency * axle.velocity) * dt;
    axle.height += axle.velocity * dt;
    axle.travel = clamp(ground - axle.height, -0.047, 0.088);
    if (axle.travel !== ground - axle.height) {
      axle.height = ground - axle.travel;
      axle.velocity *= 0.35;
    }
  }

  var front = {}, rear = {}, center = {};
  M.step = function (r, dt) {
    if (r.crashT >= 0 || r.out) return;
    var s = r.suspension, speed = r.speed * C.S, delta = (r.speed - s.speed) * C.S;
    var accel = Math.abs(delta) > 12 ? 0 : clamp(delta / dt, -14, 12);
    s.accel = follow(s.accel, accel, 23, dt);
    s.lateral = follow(s.lateral, clamp((r.x - s.x) * R.roadHalf / dt, -9, 9), 16, dt);
    s.x = r.x;
    if (!r.isPlayer) { r.brake = s.accel < -4; r.throttle = s.accel > 0.6 ? 1 : 0; }
    motorStep(r, dt, speed, r.throttle || r.revving, r.revving);
    s.speed = r.speed;

    var stiff = r.drive.motor.stiffness;
    var lean = clamp(r.lean, -1, 1), sp = clamp(r.speed / r.maxSp, 0, 1);
    var z = r.z * C.S;
    s.rough = clamp((Math.abs(r.x) - 0.96) * 10, 0, 1);
    R.frame(r.z, r.x, center);
    R.frame(r.z + 0.82 / C.S, r.x, front);
    R.frame(r.z - 0.76 / C.S, r.x, rear);
    var pitch = Math.atan2(front.y - rear.y, 1.58);
    // Vertical acceleration at a crest unloads both springs.
    var bend = s.roadPitch === null ? 0 : clamp((pitch - s.roadPitch) * speed / dt, -12, 12);
    s.roadPitch = pitch;
    var load = (0.013 * lean * lean + 0.0015 * bend) / stiff;
    var transfer = s.accel / stiff;
    var rippleF = texture(z + 0.82, s.rough), rippleR = texture(z - 0.76, s.rough);
    spring(s.front, rippleF, load - transfer * (transfer < 0 ? 0.0056 : 0.0023), 19 * stiff, 0.64, dt);
    spring(s.rear, rippleR, load + transfer * (transfer > 0 ? 0.0039 : 0.002), 22 * stiff, 0.71, dt);
    s.pitch = Math.atan2(s.front.travel - s.rear.travel, 1.58);
    s.heave = (0.76 * (front.y - center.y - s.front.travel) + 0.82 * (rear.y - center.y - s.rear.travel)) / 1.58;

    // Let the eyes lead the turn and the hips follow the bike. The rider
    // stands slightly on the pegs on gravel and braces under deceleration.
    var p = r.pose, ahead = R.segAt(r.z + r.speed * 0.32);
    p.breath += dt * (2.4 + sp * 1.6);
    p.brace = follow(p.brace, clamp(-s.accel / 10, 0, 1), 11, dt);
    p.hang = follow(p.hang, lean * clamp(speed / 12, 0, 1), 10, dt);
    p.gaze = follow(p.gaze, clamp(0.6 * lean + 0.15 * ahead.curve, -1, 1), 12, dt);
    p.tuck = follow(p.tuck, clamp(sp * 0.86 + (r.draft || 0) * 0.36 + r.drive.load * 0.17 - p.brace * 0.85, 0, 1), 6, dt);
    p.rise = follow(p.rise, s.rough * Math.min(1, speed / 10), 9, dt);
  };
})();
