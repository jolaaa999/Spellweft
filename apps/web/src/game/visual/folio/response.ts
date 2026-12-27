import type { CombatEvent, PlayerState } from "@spellweft/combat-core";
import type { Motion } from "./sculpt";

const unit = (x: number) => Math.max(0, Math.min(1, x));
const signed = (x: number) => Math.max(-1, Math.min(1, x));
const ease = (x: number) => {
  const t = unit(x);
  return t * t * (3 - 2 * t);
};

/** One compression and one recovery. Nothing is integrated back into the simulated position. */
export function pulse(time: number, start: number, peak: number, end: number) {
  return ease((time - start) / (peak - start)) * (1 - ease((time - peak) / (end - peak)));
}

/**
 * Project changes in ground speed into the current facing. Command velocity can
 * still be non-zero against a wall. Repeated draws of one simulation tick must
 * not turn into a series of false starts and stops.
 */
export class Footing {
  private time = -1;
  private x = 0;
  private z = 0;
  private shiftX = 0;
  private shiftZ = 0;
  private plant = 0;
  private landing = 0;
  private dashing = false;
  vx = 0;
  vz = 0;
  travel = 0;
  elapsed = 0;

  sample(player: PlayerState, time: number, dt: number) {
    const dx = player.position.x - this.x, dz = player.position.z - this.z;
    this.travel = this.elapsed = 0;
    const elapsed = time - this.time;
    const fresh = this.time < 0;
    if (fresh || elapsed < 0 || elapsed > .21 || Math.hypot(dx, dz) > 2.85) {
      this.shiftX = this.shiftZ = this.plant = this.landing = 0;
      this.vx = fresh ? player.velocity.x : 0;
      this.vz = fresh ? player.velocity.z : 0;
    } else {
      if (dt <= 0) return;
      const fade = Math.exp(-dt * 14);
      this.shiftX *= fade;
      this.shiftZ *= fade;
      this.plant *= Math.exp(-dt * 11);
      this.landing *= Math.exp(-dt * 12);
      if (elapsed <= 1e-7) return;
      if (this.dashing && player.dashTimer <= 0) this.landing = 1;
      const previous = Math.max(4.3, Math.hypot(this.vx, this.vz));
      const ax = this.vx / previous, az = this.vz / previous;
      this.travel = Math.hypot(dx, dz);
      this.elapsed = elapsed;
      this.vx = dx / elapsed;
      this.vz = dz / elapsed;
      const scale = Math.max(4.3, Math.hypot(this.vx, this.vz));
      const bx = this.vx / scale, bz = this.vz / scale;
      this.shiftX = signed(this.shiftX + bx - ax);
      this.shiftZ = signed(this.shiftZ + bz - az);
      this.plant = Math.max(this.plant, unit(ax * (ax - bx) + az * (az - bz)));
    }
    this.dashing = player.dashTimer > 0;
    this.time = time;
    this.x = player.position.x;
    this.z = player.position.z;
  }

  project(m: Motion, yaw: number, facing: number, dt: number) {
    if (dt <= 0) return;
    const right = Math.cos(yaw), front = Math.sin(yaw);
    m.driveX = signed(right * this.shiftX - front * this.shiftZ);
    m.driveZ = signed(front * this.shiftX + right * this.shiftZ);
    m.plant = this.plant;
    m.landing = this.landing;
    const error = Math.atan2(Math.sin(facing - yaw), Math.cos(facing - yaw));
    const current = m.turn ?? 0;
    m.turn = current + (signed(error / 1.08) - current) * (1 - Math.exp(-dt * 32));
  }
}

type Contact = Extract<CombatEvent, { type: "player-hit" | "projectile-hit" }>;

/** Damage is already resolved. Treat a field tick as a glint even when several surfaces overlap. */
export function contactWeight(hit: Contact) {
  if (!(hit.damage > 0) || !Number.isFinite(hit.damage)) return 0;
  if (hit.type === "projectile-hit" && (hit.source === "field" || hit.source === "surface")) {
    return hit.critical ? .31 : .14;
  }
  if (hit.critical) return 1;
  const heavy = hit.type === "player-hit" ? 15 : 32;
  return hit.damage >= heavy ? .84 : .49 + .22 * unit(hit.damage / heavy);
}

export class ContactResponse {
  private power = 0;
  private age = 0;
  private change = 0;

  strike(force: number) {
    if (!(force > 0) || !Number.isFinite(force)) return;
    // A salvo resolves all damage in combat. Its visible recoil gets one peak.
    if (this.power >= force && this.age < .104) return;
    if (this.power > force && this.age < .13) return;
    this.power = force;
    this.age = 0;
  }

  advance(m: Motion, dt: number) {
    if (!this.power) return;
    this.age += dt;
    // 保留约两帧压身，立刻还力。轻触比暴击更快回正，持续场仍只给微光。
    const u = this.age / (.105 + .121 * this.power);
    m.hurt = this.power * (1 - ease((u - .17) / .49));
    m.rebound = this.power * pulse(u, .32, .66, 1);
    if (u >= 1) this.power = 0;
  }

  /** Loaded phase-two actors are already open. A live change folds the silhouette before it unfurls. */
  phase(m: Motion, phase: number, dt: number, busy: boolean) {
    if (m.phase === 1 && phase === 2) this.change = .48;
    m.phase = phase;
    if (phase !== 2) {
      m.unfurl = 0;
      m.gather = 0;
      return;
    }
    // Never interrupt a locked windup. Once begun, finish rather than holding a crouch into the next cast.
    if (!busy || this.change < .48) this.change = Math.max(0, this.change - dt);
    const elapsed = .48 - this.change;
    m.unfurl = ease((elapsed - .092) / .235);
    m.gather = pulse(elapsed, 0, .123, .255) - .43 * pulse(elapsed, .221, .32, .48);
  }
}

/** Local Y compression about the foot plane with an approximately constant volume. */
export function compression(m: Motion) {
  const hurt = m.hurt;
  const recoil = .057 * hurt + .057 * hurt ** 3 - .041 * (m.rebound ?? 0);
  return 1 - (recoil + .104 * (m.gather ?? 0)) * (1 - m.fall);
}
