import type { CastIntent, CombatEvent, CombatState, EnemyState } from "@spellweft/combat-core";

type Cast = Extract<CombatEvent, {type: "cast"}>;
type Actors = ReadonlyMap<number, {enemy?: EnemyState}>;
interface Stance {
  yaw: number;
  motion: {dash: number};
  actionLeft: number;
  specialLeft: number;
}

/** 表现层只追随已经选定的目标。自动锁敌与移动预判均由游戏控制层决定。 */
export class HeroBearing {
  private pointer?: number;
  private requested: number | null = null;
  private last: number | null = null;
  private pending?: Cast;
  private special?: number;
  private skill?: number;
  private skillLeft = 0;
  private played = false;
  private lastHeading = 0;
  private face?: number;
  wantsFire = false;
  aiming = false;

  intend(intent: CastIntent | null) {
    this.wantsFire = !!intent?.wantsToFire;
    const direction = intent?.aimSource === "manual" ? intent.aimDirection : null;
    this.pointer = direction && Math.hypot(direction.x, direction.z) > .001
      ? Math.atan2(direction.x, direction.z) : undefined;
    this.requested = this.wantsFire && intent?.aimSource === "auto" ? intent.targetId : null;
  }

  cast(event: Cast) {
    this.pending = event;
    this.last = event.targetId;
    this.played = true;
  }

  gesture(slot: "E" | "Q", yaw?: number) {
    this.played = true;
    if (slot === "Q") this.special = yaw;
    else {
      this.skill = yaw;
      this.skillLeft = .165;
    }
  }

  private lock(state: CombatState, seen: Actors, id: number, released: boolean) {
    // 近距离秒杀时本帧的实体已经移除。沿用最后一次真实目标，避免对着联动弹扭腰。
    const saved = seen.get(id)?.enemy;
    const enemy = saved && (saved.alive || released) ? saved : state.enemies.find(e => e.id === id && e.alive);
    if (!enemy) return false;
    const dx = enemy.position.x - state.player.position.x, dz = enemy.position.z - state.player.position.z;
    if (Math.hypot(dx, dz) < .001) return false;
    this.face = Math.atan2(dx, dz);
    return true;
  }

  private launch(state: CombatState, seen: Actors, event: Cast) {
    if (event.aimSource === "manual") {
      this.face = state.player.yaw;
      return;
    }
    if (event.targetId !== null && this.lock(state, seen, event.targetId, true)) return;
    for (let i = state.projectiles.length - 1; i >= 0; i--) {
      const shot = state.projectiles[i];
      if (shot.owner !== "player" || shot.age > .19 || !shot.spellId.startsWith("spell.")) continue;
      if (Math.hypot(shot.velocity.x, shot.velocity.z) < .001) continue;
      this.face = Math.atan2(shot.velocity.x, shot.velocity.z);
      return;
    }
  }

  direction(state: CombatState, seen: Actors, pose: Stance, step: {vx:number; vz:number}, wait: number, dt: number) {
    const {vx, vz} = step;
    const {actionLeft: action, specialLeft: special} = pose;
    const heading = state.player.yaw;
    const turned = heading !== this.lastHeading;
    this.lastHeading = heading;
    this.face ??= heading;
    const speed = Math.hypot(vx, vz);
    const moving = Math.atan2(vx, vz);
    if (speed > .17 || Math.abs(heading) > .001 || this.pointer !== undefined) this.played = true;

    this.aiming = this.pointer !== undefined || action >= .1 || special >= .24;
    if (special >= .24 && this.special !== undefined) this.face = this.special;
    else if (this.skillLeft > 0 && this.skill !== undefined) this.face = this.skill;
    else if (this.pointer !== undefined) this.face = this.pointer;
    else if (this.pending) this.launch(state, seen, this.pending);
    else if (special > .57) this.face = heading;
    else if (this.requested !== null && special < .24) {
      // 连续施法间隙仍朝向同一目标，换目标留出上一击收势的时间。
      const same = this.requested === this.last;
      if ((same && wait < .51 || action < .115 && wait < .19) &&
          state.run.phase === "playing" && this.lock(state, seen, this.requested, false)) {
        this.aiming = this.played = true;
      }
    }
    this.pending = undefined;
    this.skillLeft = Math.max(0, this.skillLeft - dt);

    if (!this.played) return Math.PI - .35;
    if (pose.motion.dash > .32 && speed > .3) return moving;
    if (this.aiming) return this.face ?? heading;
    return speed > .3 ? moving : turned ? heading : pose.yaw;
  }
}
