import type { CombatEvent, CombatState, EnemyState } from "@spellweft/combat-core";
import type { Mesh } from "@babylonjs/core";
import { isExpeditionElite } from "../../expedition/elites";
import { pulse } from "./response";

type Defeat = Extract<CombatEvent, {type: "enemy-died"}>;
type Hit = Extract<CombatEvent, {type: "projectile-hit"}>;
export interface Contact {
  force: number;
  strike: boolean;
  hit?: Hit;
  defeat?: Defeat;
}

const unit = (n: number) => Math.max(0, Math.min(1, n));

/** 最后一次命中的余势只作用于留在画面上的身体，死亡位置、掉落与计数由模拟处理。 */
export class Fall {
  readonly rate: number;
  readonly duration: number;
  readonly dx: number;
  readonly dz: number;
  private readonly pitch: number;
  private readonly roll: number;
  private readonly turn: number;
  private readonly height: number;

  constructor(
    private readonly x: number, private readonly z: number, private readonly yaw: number,
    enemy: EnemyState, state: CombatState, contact: Contact | undefined, reduced: boolean,
  ) {
    const elite = isExpeditionElite(enemy.definitionId);
    const weight = Math.max(.82, Math.min(2.25, enemy.radius * 2.2));
    this.duration = elite ? .52 : .395 + .04 * weight;
    this.rate = 1 / this.duration;
    // 已越过生命终点时实体可能已从数组移除。沿用它在伤害结算时取得的击退矢量。
    let vx = enemy.knockbackX, vz = enemy.knockbackZ;
    const impulse = Math.hypot(vx, vz);
    if (!(impulse > .01)) {
      const from = contact?.hit?.from ?? state.player.position;
      vx = enemy.position.x - from.x;
      vz = enemy.position.z - from.z;
    }
    const length = Math.hypot(vx, vz);
    const nx = length > .001 ? vx / length : 0, nz = length > .001 ? vz / length : 0;
    const force = Math.max(contact?.force ?? 0, unit(impulse / 12));
    const energy = reduced ? 0 : (.16 + .84 * force) / weight;
    const travel = Math.min(.39, energy * .38);
    // 靠岩檐时在可见平面上收短，不给角色撞墙时穿过去的错觉。
    const wall = travel && length > .001 && state.terrain
      ? state.terrain.castRay({x,z}, {x:nx,z:nz}, travel + .16) : null;
    const room = wall ? Math.max(0, Math.min(wall.distance - .16, travel)) : travel;
    this.dx = nx * room;
    this.dz = nz * room;
    const along = nx * Math.sin(yaw) + nz * Math.cos(yaw);
    const side = nx * Math.cos(yaw) - nz * Math.sin(yaw);
    this.pitch = .24 * along * energy;
    this.roll = -.28 * side * energy;
    this.turn = ((enemy.id % 2 ? 1 : -1) * .14 + .36 * side) * energy;
    this.height = .185 * energy;
  }

  /** 水平位移缓出；重心短暂离地、下落，再轻触一次。缩放和解体仍由各生灵骨架处理。 */
  project(mesh: Mesh, t: number) {
    const arc = unit(t / .49);
    const bounce = pulse(t, .49, .58, .72);
    const rise = this.height * (4 * arc * (1 - arc) + .16 * bounce);
    const displacement = 1 - (1 - unit(t / .73)) ** 3;
    const tilt = pulse(t, 0, .245, .72) - .25 * pulse(t, .44, .57, .78);
    mesh.position.x = this.x + this.dx * displacement;
    mesh.position.z = this.z + this.dz * displacement;
    mesh.position.y += rise;
    mesh.rotation.set(this.pitch * tilt, this.yaw + this.turn * displacement, this.roll * tilt);
    return rise;
  }
}
