import type { Animate, Pose, V } from "../sculpt";
import type { Design } from "./forms";
import type { FabricMotion } from "./cadence";
import { ankleY, type Arm, hipY, kneeY, type Leg } from "./limbs";

interface Rig {
  torso: number; head: number; eyes: number; hat: number; cape: number; hem: number; skirt: number;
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
  // Extend the support interval near mid-stance and round off the toe-off.
  // Lateral movement opens the stance without letting one boot pass through the other.
  const reach = .284 * step * (.9 + .1 * step * step) + .183 * dash;
  const across = Math.abs(lateral) * move;
  const ax = s * (Math.max(-.05, .69 * reach * lateral + .082 * across)
    + .051 * dash + .034 * fall + .033 * brace);
  const az = s * (reach * forward - .024 - .083 * across - .051 * attack) + (s < 0 ? .128 : -.082) * fall;
  const ay = lift * .129;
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
  return (p, m: FabricMotion) => {
    const time = m.time, fall = smooth(m.fall), alive = 1 - fall;
    const win = m.victory * alive, hit = m.hurt * (alive - win);
    const canAct = alive - win - hit, rush = canAct * m.dash;
    const special = (canAct - rush) * (m.flourish ?? m.special);
    const cast = (canAct - rush - special) * (m.extension ?? m.cast);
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
    const motion = m.reducedMotion ? .35 : 1;
    const follow = (m.follow ?? 0) * grounded * motion, recoil = (m.recoil ?? 0) * grounded * motion;
    const spring = (m.rebound ?? 0) * (alive - win);
    const gather = (m.prepare ?? 0) * (grounded - special) * motion;
    const stroke = (m.stroke ?? 0) * (grounded - special) * motion;
    const loose = (alive - win) * motion;
    const tail = (m.clothTwist ?? 0) * loose, billow = (m.clothPitch ?? 0) * loose;
    // Ember throws from the shoulder, Frostbell lowers her centre of mass, Stormcaller leads with the hip.
    const wind = (frost ? .078 : storm ? .167 : .203) * gather;
    const arc = (frost ? .041 : storm ? .118 : .146) * stroke;
    const stance = (frost ? .05 : storm ? -.021 : .018) * throwWeight;
    const tick = time * (frost ? 2.37 : storm ? 3.28 : 2.87) + phase;
    const breath = Math.sin(tick) * alive;
    const swing = Math.sin(m.stride), passing = Math.cos(m.stride);
    const lateral = Math.sin(m.steer), forward = Math.cos(m.steer);
    const step = swing * walk, hipsTwist = -0.147 * step * forward;
    const bounce = ((storm ? .022 : frost ? .006 : .015) - .076 * swing * swing) * walk;
    const hips: V = [
      -.044 * passing * walk - .036 * throwWeight - .065 * fall + .035 * driveX - .025 * steer
        - .012 * gather + (storm ? .054 : .029) * stroke,
      bounce + 0.007 * breath - 0.044 * rush - 0.038 * hit - 0.025 * throwWeight - 0.235 * fall
        - .021 * push - .035 * brace - .021 * landing - .012 * recoil - .031 * gather - .52 * stance,
      0.014 * walk - 0.052 * hit + 0.033 * cast - 0.016 * win - 0.089 * fall
        + .024 * driveZ + .021 * follow - .026 * recoil + .016 * spring - .029 * gather,
    ];
    const lean = 0.014 + 0.016 * breath + 0.119 * forward * walk + 0.46 * forward * rush
      + 0.125 * cast - 0.11 * special - 0.265 * hit - 0.123 * win + 0.871 * fall
      + .116 * driveZ + .082 * landing + .05 * follow - .06 * recoil + .068 * spring
      + stance - .54 * wind + .035 * stroke;
    const turn = 0.087 + (storm ? -0.167 : frost ? 0.073 : 0) * poised + 0.03 * Math.sin(tick * 0.46) * alive
      - hipsTwist - (storm ? .411 : frost ? .248 : .33) * cast - .15 * special
      + .211 * hit + .257 * steer - .068 * follow + .05 * recoil + wind + arc;
    const bank = 0.028 * breath + 0.067 * passing * walk - lateral * (0.114 * walk + 0.361 * rush)
      + .064 * cast - .218 * hit + .22 * fall - .101 * driveX - .065 * steer + .056 * spring
      - .074 * gather + (storm ? .122 : .043) * stroke;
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
      -.013 * breath - .078 * steer + .15 * tail, -.057 * step + .066 * driveX + .046 * billow] : rest);
    p.set(bones.cape, [
      0.072 + lag + 0.314 * walk + 0.232 * rush + 0.097 * throwWeight + 0.156 * special + 0.103 * win
        - .37 * lean + .147 * fall + .158 * push + .17 * landing + .089 * recoil + .252 * billow,
      .054 * breath + .162 * step - .281 * lateral * rush - .174 * steer + (storm ? .51 : .353) * tail,
      .075 * step - .23 * bank + .06 * cast - .138 * driveX + .165 * tail,
    ]);
    // 上身先转，衣摆保留上一刻的走向。减动时收小幅度；结束姿态时完全归零。
    const drift = (m.hemTwist ?? m.clothTwist ?? 0) * loose;
    const flutter = (m.hemPitch ?? m.clothPitch ?? 0) * loose;
    const sweepBack = (storm ? .44 : .34) * drift + .21 * (drift - tail);
    const lift = (frost ? .17 : .23) * flutter + .085 * (flutter - billow);
    p.set(bones.hem, [Math.max(-.075, lift), sweepBack, .059 * drift + .016 * flutter]);
    p.set(bones.skirt, [
      0.042 * breath + 0.043 * walk + 0.127 * rush + 0.094 * cast + (storm ? 0.24 : 0.055) * fall,
      hipsTwist + .037 * breath - .097 * steer + .144 * tail,
      -.082 * passing * walk + .08 * fall - .061 * driveX + .029 * stroke,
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
        - .061 * follow + .089 * recoil - .087 * landing + .177 * gather - .053 * stroke,
      -.42 * cast + .143 * rush + .048 * breath + .175 * salute + .148 * steer - sweep + .36 * wind - .8 * arc,
      (storm ? 0.098 : frost ? -0.053 : 0) * poised + 0.026 * breath + 0.189 * cast + 0.114 * rush + 0.973 * salute - 0.324 * hit - 0.237 * fall,
    ]);
    p.set(right.elbow, [
      -.061 + .063 * Math.sin(tick + .6) * alive + .098 * cast - .111 * salute + .211 * hit - .211 * gather,
      -0.216 * cast - 0.099 * rush + 0.071 * recoil, 0.051 * step + 0.116 * salute + 0.105 * brace,
    ]);
    p.set(right.wrist, [
      0.041 + 0.057 * breath + 1.387 * cast + (frost ? 0.734 : 0.427) * special + 0.301 * win
        - 1.01 * rush - 0.39 * hit - 0.141 * armSwing + 0.245 * fall
        + flick + .122 * landing + .112 * spring + .303 * gather + (storm ? .164 : .062) * stroke,
      -.161 * cast + .16 * hit + .064 * steer + arc * 1.19,
      -.032 + sweep + .033 * look - 1.228 * salute - .185 * rush - .594 * fall + .7 * arc - .36 * wind,
    ]);
    const open = (frost ? 1.11 : 0.86) * special + 0.82 * win + (frost ? 0.32 : storm ? 0.056 : 0.119) * poised;
    p.set(left.shoulder, [
      -.045 - .49 * armSwing + .46 * rush - .459 * open - (frost ? .581 : .361) * cast + .343 * fall
        - (frost ? .194 : .088) * gather,
      -0.135 * armSwing - 0.318 * rush + 0.298 * cast + 0.219 * open + 0.157 * steer,
      -0.07 - 0.037 * breath - 0.193 * cast - 0.925 * open + 0.178 * hit + 0.253 * fall
        - .154 * brace - (frost ? .187 : .068) * follow + .069 * recoil + .096 * stroke + .08 * gather,
    ]);
    p.set(left.elbow, [-0.123 - 0.058 * breath - 0.376 * open - 0.306 * hit,
      0.083 * step + 0.153 * cast, 0.084 - 0.086 * open]);
    p.set(left.wrist, [-0.196 * open - 0.107 * cast, 0.17 * open, -0.088 + 0.127 * breath + 0.303 * open]);

    const transfer = passing * Math.abs(passing) * walk * (1 - .77 * brace) + .72 * rush;
    placeLeg(p, bones.rear, hips, step, Math.max(0, transfer), lateral, forward, walk, rush, throwWeight, fall, brace);
    placeLeg(p, bones.lead, hips, step, Math.max(0, -transfer), lateral, forward, walk, rush, throwWeight, fall, brace);
  };
}
