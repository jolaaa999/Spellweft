import type { Animate, Pose, V } from "../sculpt";
import type { Design } from "./forms";
import { ankleY, type Arm, hipY, kneeY, type Leg } from "./limbs";

interface Rig {
  torso: number; head: number; eyes: number; hat: number; cape: number; skirt: number;
  right: Arm; left: Arm; rear: Leg; lead: Leg;
}

const rest: V = [0, 0, 0];
const smooth = (x: number) => x * x * (3 - 2 * x);

function segment(p: Pose, id: number, offset: V, x: number, y: number, z: number) {
  const xy = Math.hypot(x, y);
  // With X followed by Z this rotation maps local -Y onto the segment.
  p.set(id, [Math.atan2(-z, xy), 0, Math.atan2(x, -y)], offset, [1, Math.hypot(xy, z) / (hipY - kneeY), 1]);
}

/** Keep the sole independent of the moving torso. Bend the knee in the
 * forward-facing plane through the hip and ankle, even on a sidestep. */
function placeLeg(p: Pose, leg: Leg, hips: V, step: number, lift: number, lateral: number, forward: number,
  move: number, dash: number, attack: number, fall: number, brace: number) {
  const s = leg.side;
  const reach = s * (0.205 * step + 0.162 * dash);
  const ax = 0.51 * reach * lateral + s * (0.056 * Math.abs(lateral) * move + 0.038 * dash + 0.034 * fall + 0.029 * brace);
  const az = -s * 0.024 + reach * forward - s * 0.046 * attack + (s < 0 ? 0.128 : -0.082) * fall;
  // The leading sole stays flat through the dash and widens at the landing.
  const ay = lift * 0.113;
  const x = ax - hips[0], y = ankleY + ay - hipY - hips[1], z = az - hips[2];
  const length = Math.hypot(x, y, z);
  const bend = Math.sqrt(Math.max(0.0001, 0.219 ** 2 - 0.25 * length ** 2));
  const xy = Math.hypot(x, y);
  const factor = bend * z / (length * xy);
  const kx = 0.5 * x - factor * x, ky = 0.5 * y - factor * y, kz = 0.5 * z + bend * xy / length;
  segment(p, leg.thigh, hips, kx, ky, kz);
  segment(p, leg.shin, [hips[0] + kx, hipY - kneeY + hips[1] + ky, hips[2] + kz], x - kx, y - ky, z - kz);
  p.set(leg.boot, [lift * (0.12 - 0.35 * s * step - 0.29 * dash),
    s * (0.113 + 0.098 * brace) + 0.19 * lateral * move, 0],
    [ax, ay, az]);
}

export function animateHero(d: Design, bones: Rig): Animate {
  const { right, left } = bones;
  const frost = d.kind === "frost", storm = d.kind === "storm";
  const phase = frost ? 1.64 : storm ? 3.37 : 0;
  return (p, m) => {
    const time = m.time, fall = smooth(m.fall), alive = 1 - fall;
    const win = m.victory * alive, hit = m.hurt * (alive - win);
    const canAct = alive - win - hit, rush = canAct * m.dash;
    const special = (canAct - rush) * m.special;
    const cast = (canAct - rush - special) * m.cast;
    const throwWeight = cast + special;
    const walk = m.move * (canAct - rush);
    const poised = (canAct - rush - throwWeight) * (1 - m.move);
    // All offsets are in body space. The actual world root, camera and combat origin stay put.
    const grounded = canAct - rush;
    const driveX = (m.driveX ?? 0) * grounded, driveZ = (m.driveZ ?? 0) * grounded;
    const push = Math.min(1, Math.hypot(driveX, driveZ));
    const steer = (m.turn ?? 0) * canAct;
    const planting = (m.plant ?? 0) * grounded, landing = (m.landing ?? 0) * grounded;
    const brace = Math.min(1, planting + landing);
    const follow = (m.follow ?? 0) * grounded, recoil = (m.recoil ?? 0) * grounded;
    const spring = (m.rebound ?? 0) * (alive - win);
    const tick = time * (frost ? 2.37 : storm ? 3.28 : 2.87) + phase;
    const breath = Math.sin(tick) * alive;
    const swing = Math.sin(m.stride), passing = Math.cos(m.stride);
    const lateral = Math.sin(m.steer), forward = Math.cos(m.steer);
    const step = swing * walk, hipsTwist = -0.147 * step * forward;
    const bounce = (0.012 - 0.052 * swing * swing) * walk;
    const hips: V = [
      -0.024 * passing * walk - 0.036 * throwWeight - 0.065 * fall + 0.031 * driveX - 0.017 * steer,
      bounce + 0.007 * breath - 0.044 * rush - 0.038 * hit - 0.025 * throwWeight - 0.235 * fall
        - 0.021 * push - 0.035 * brace - 0.021 * landing - 0.012 * recoil,
      0.014 * walk - 0.052 * hit + 0.033 * cast - 0.016 * win - 0.089 * fall
        + 0.024 * driveZ + 0.021 * follow - 0.012 * recoil + 0.016 * spring,
    ];
    const lean = 0.014 + 0.016 * breath + 0.119 * forward * walk + 0.46 * forward * rush
      + 0.125 * cast - 0.11 * special - 0.265 * hit - 0.123 * win + 0.871 * fall
      + 0.116 * driveZ + 0.082 * landing + 0.05 * follow - 0.043 * recoil + 0.068 * spring;
    const turn = 0.087 + (storm ? -0.167 : frost ? 0.073 : 0) * poised + 0.03 * Math.sin(tick * 0.46) * alive
      - hipsTwist - 0.307 * cast - 0.15 * special + 0.211 * hit + 0.24 * steer - 0.068 * follow + 0.05 * recoil;
    const bank = 0.028 * breath + 0.067 * passing * walk - lateral * (0.114 * walk + 0.361 * rush)
      + 0.064 * cast - 0.218 * hit + 0.22 * fall - 0.101 * driveX - 0.065 * steer + 0.056 * spring;
    p.set(bones.torso, [lean, turn, bank], hips);

    // Counter-rotate at the neck to keep the eyes visible beneath the front brim.
    const look = Math.sin(time * 1.3 + phase) * alive;
    p.set(bones.head, [
      -0.399 - 0.71 * lean - 0.025 * breath - 0.055 * win + 0.072 * rush + 0.872 * fall,
      -turn * 0.81 + look * 0.053 + 0.227 * steer, -bank * 0.63 + 0.041 * look + (storm ? 0.071 : frost ? -0.038 : 0) * poised + 0.118 * hit + 0.164 * fall,
    ]);
    const blinkAt = (time + phase) % 3.863;
    const blink = Math.max(0, 1 - Math.abs(blinkAt - 2.411) * 13.5);
    const lid = 1 - 0.947 * Math.max(blink, hit * 0.94, fall);
    p.set(bones.eyes, rest, [0, 0, (1 - lid) * 0.009], [1, lid, 1]);
    const lag = 0.047 * Math.sin(tick - 0.56) * alive + 0.072 * Math.sin(m.stride * 2 - 0.88) * walk;
    p.set(bones.hat, d.kind === "ember" ? [0.066 + 0.58 * lag + 0.1 * rush - 0.069 * landing + 0.056 * recoil,
      -0.013 * breath - 0.078 * steer, -0.043 * step + 0.049 * driveX] : rest);
    p.set(bones.cape, [
      0.072 + lag + 0.314 * walk + 0.232 * rush + 0.097 * throwWeight + 0.156 * special + 0.103 * win
        - 0.37 * lean + 0.147 * fall + 0.158 * push + 0.17 * landing + 0.089 * recoil,
      0.054 * breath + 0.162 * step - 0.281 * lateral * rush - 0.261 * steer,
      0.075 * step - 0.23 * bank + 0.06 * cast - 0.138 * driveX,
    ]);
    p.set(bones.skirt, [
      0.042 * breath + 0.043 * walk + 0.127 * rush + 0.094 * cast + (storm ? 0.24 : 0.055) * fall,
      hipsTwist + 0.037 * breath - 0.097 * steer, -0.082 * passing * walk + 0.08 * fall - 0.061 * driveX,
    ], hips);

    // The two elbows pivot independently. The staff and the closed fingers
    // share the wrist, so the emission point follows every phase of the arc.
    const armSwing = step * forward;
    // Ember sweeps sideways, frost braces with both arms, storm snaps back at the wrist.
    const sweep = (frost ? 0.052 : storm ? 0.084 : 0.151) * (follow - 0.59 * recoil);
    const flick = (storm ? 0.215 : frost ? 0.109 : 0.152) * (follow - 0.92 * recoil);
    const salute = win + (frost ? 0.19 : storm ? 0.93 : 0.62) * special;
    p.set(right.shoulder, [
      0.232 * armSwing - 0.412 * cast + 0.365 * rush - 0.208 * salute + 0.157 * hit + 0.461 * fall
        - 0.061 * follow + 0.089 * recoil - 0.087 * landing,
      -0.42 * cast + 0.143 * rush + 0.048 * breath + 0.175 * salute + 0.148 * steer - sweep,
      (storm ? 0.098 : frost ? -0.053 : 0) * poised + 0.026 * breath + 0.189 * cast + 0.114 * rush + 0.973 * salute - 0.324 * hit - 0.237 * fall,
    ]);
    p.set(right.elbow, [
      -0.061 + 0.063 * Math.sin(tick + 0.6) * alive + 0.098 * cast - 0.111 * salute + 0.211 * hit,
      -0.216 * cast - 0.099 * rush + 0.071 * recoil, 0.051 * step + 0.116 * salute + 0.105 * brace,
    ]);
    p.set(right.wrist, [
      0.041 + 0.057 * breath + 1.387 * cast + (frost ? 0.734 : 0.427) * special + 0.301 * win
        - 1.01 * rush - 0.39 * hit - 0.141 * armSwing + 0.245 * fall
        + flick + 0.122 * landing + 0.112 * spring,
      -0.161 * cast + 0.16 * hit + 0.064 * steer, -0.032 + sweep + 0.033 * look - 1.228 * salute - 0.185 * rush - 0.594 * fall,
    ]);
    const open = (frost ? 1.11 : 0.86) * special + 0.82 * win + (frost ? 0.32 : storm ? 0.056 : 0.119) * poised;
    p.set(left.shoulder, [
      -0.045 - 0.49 * armSwing + 0.46 * rush - 0.459 * open - 0.361 * cast + 0.343 * fall,
      -0.135 * armSwing - 0.318 * rush + 0.298 * cast + 0.219 * open + 0.157 * steer,
      -0.07 - 0.037 * breath - 0.193 * cast - 0.925 * open + 0.178 * hit + 0.253 * fall
        - 0.154 * brace - (frost ? 0.187 : 0.068) * follow + 0.069 * recoil,
    ]);
    p.set(left.elbow, [-0.123 - 0.058 * breath - 0.376 * open - 0.306 * hit,
      0.083 * step + 0.153 * cast, 0.084 - 0.086 * open]);
    p.set(left.wrist, [-0.196 * open - 0.107 * cast, 0.17 * open, -0.088 + 0.127 * breath + 0.303 * open]);

    const transfer = passing * walk * (1 - 0.77 * brace) + 0.72 * rush;
    placeLeg(p, bones.rear, hips, step, Math.max(0, transfer), lateral, forward, walk, rush, throwWeight, fall, brace);
    placeLeg(p, bones.lead, hips, step, Math.max(0, -transfer), lateral, forward, walk, rush, throwWeight, fall, brace);
  };
}
