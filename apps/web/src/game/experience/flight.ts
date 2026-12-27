import type { Mesh } from "@babylonjs/core";
import type { CombatState, XpOrbState } from "@spellweft/combat-core";
import { Shape, type InkBatch } from "../../vfx/weave/InkBatch";
import type { BattleInk } from "../battleArt/ink";

function unit(n: number): number {
  return Math.max(0, Math.min(1, n));
}

/**
 * 球龄、位置和速度全部取自战斗步。按这一步的切线回画短尾迹，
 * 读档、暂停、镜头跳转和对象池复用都无需保留上一帧的世界坐标。
 */
export function drawCrystal(
  mesh: Mesh, ink: BattleInk, orb: XpOrbState, state: CombatState, trails: InkBatch | undefined, quality: number,
): void {
  const dx = orb.position.x - state.player.position.x;
  const dz = orb.position.z - state.player.position.z;
  const distance = Math.hypot(dx, dz);
  const bonus = state.playerMods?.pickupRadiusBonus ?? 0;
  const gap = Math.max(0, distance - 1 - bonus);
  const close = unit(1 - gap / 1.9);
  const phase = (orb.id * 2.399963) % (Math.PI * 2);
  const age = trails ? orb.age : 0;
  const vx = orb.vx ?? 0, vz = orb.vz ?? 0;
  const speed = Math.hypot(vx, vz);
  const pull = unit((speed - 1.6) / 12);
  const grade = unit((orb.value - 8) / 18);

  // 磁引扩展了实际拾取半径。把最后一段接到 TrailFeedback 的 1.34 米收束光点上。
  const reach = unit(1 - gap / (3.5 + bonus));
  const tuck = Math.min(Math.max(0, bonus - .34), Math.max(0, distance - 1.34)) * reach * reach * (3 - 2 * reach);
  const shift = tuck / Math.max(.001, distance);
  const x = orb.position.x - dx * shift;
  const z = orb.position.z - dz * shift;
  const bob = trails ? .049 * Math.sin(age * 3.8 + phase) + .144 * Math.sin(Math.PI * unit(age / .28)) : 0;
  const y = orb.position.y + (1 - close) * (bob + .11 * pull) - .12 * close;
  mesh.position.set(x, y, z);
  mesh.rotation.y = phase + age * 2.13;
  mesh.rotation.z = trails && speed > 0 ? -.33 * pull * vx / speed : 0;
  mesh.scaling.setAll((.53 + .126 * grade) * (1 - .3 * close * close));
  ink.set(mesh, age, phase, pull, grade);

  if (!trails || speed <= 2 || trails.quads >= trails.capacity) return;
  const length = Math.min(1.14, speed * Math.min(age, .067)) * (1 - close * .4);
  const sx = vx / speed * length, sz = vz / speed * length;
  const width = .029 + .033 * pull;
  const opacity = .17 + .36 * pull;
  if (quality <= .4 || length < .32 || trails.quads + 3 > trails.capacity) {
    trails.line(x - sx, y - .035, z - sz, x, y, z, .004, width, 0x1bc6a8, .02, 0xa0ffce, opacity);
    return;
  }
  const curve = (orb.id % 2 ? 1 : -1) * .15 * (1 - close);
  const tx = x - sx + sz * curve, tz = z - sz - sx * curve;
  const mx = x - sx * .48 + sz * curve * .22, mz = z - sz * .48 - sx * curve * .22;
  const join = trails.quads;
  trails.line(tx, y - .08, tz, mx, y - .02, mz, .003, width * .61, 0x13a5ac, .015, 0x42e7b5, opacity * .63);
  trails.line(mx, y - .02, mz, x, y, z, width * .61, width, 0x42e7b5, opacity * .63,
    0xbcffdc, opacity, trails.quads > join ? join : -1);
  const mote = .047 + .029 * grade;
  trails.stamp(Shape.Star, tx, y - .044, tz, mote, mote * 1.38, phase + age * 4,
    grade > .65 ? 0xffde86 : 0x96ffcc, opacity);
}
