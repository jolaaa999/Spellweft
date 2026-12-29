import type { VfxEvent, VfxProjectileState, VfxVec3 } from "../types";
import { CHAIN_CONTACT_Y, isKnownElement } from "../elements";
import type { InkBatch } from "../weave/InkBatch";
import { signature, type Signature } from "../weave/SpellInk";
import {
  amber, cinder, electric, fallProfile, fork, frost, glint, Grain, ion, profileFor, rime, shale, silt, stone,
  vapor, veil, venom, wakeProfile, type GrainProfile,
} from "./grains";
import { WakeMeter } from "./WakeMeter";
import { MAX_DEFEAT_SITES as SITES } from "../limits";

const LIMIT = 640;
const capacity = (q: number) => Math.ceil(128 + 512 * q);
const STEP = 1 / 120;
const FLOOR = .078;
const TURN = 2 * Math.PI;
const GOLDEN_ANGLE = 2.39996323;
const clampQuality = (value: number) => Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
type Solid = (x: number, z: number) => boolean;

/**
 * 只读真实行程、命中和击杀事件。粒子的反弹、余热和沉降只表现已经发生的事，
 * 不参与弹道、掉落或存储。所有状态由当前场景持有，无额外时钟。
 */
export class ParticleField {
  private readonly grains = Array.from({ length: LIMIT }, () => new Grain());
  private readonly meter = new WakeMeter();
  // 每条地形直击登记一段新粒子 [first, end) 和同一法线。空气侧定位只需按次查询。
  private readonly faces = new Float32Array(LIMIT * 4);
  private faceEnd = 0;
  private count = 0;
  private total = 0;
  private reflected = 0;
  private seed = 1;
  private serial = 0;
  private deaths = 0;
  private remainder = 0;
  private fresh = 0;
  private freshRock = 0;
  private freshDeath = 0;
  private freshSites = 0;
  private peakQuality = 0;
  private wave = 0;
  // 上次 advance 压紧后的旧粒子前缀。新地形段始终追加在它之后。
  private settled = 0;
  private readonly victims: (Grain | undefined)[] = [undefined, undefined, undefined];
  private cursor = 0;
  private quality = 1;

  get active(): number { return this.count; }
  get emitted(): number { return this.total; }
  beginFlight(p: VfxProjectileState) { this.meter.prime(p); }
  get bounces(): number { return this.reflected; }

  private roll(): number {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
    return this.seed / 4294967296;
  }

  /** 已经过的路段才甩出微粒。距离决定个数，弹体实际切线决定初始动量。 */
  trail(p: VfxProjectileState, x: number, y: number, z: number, quality: number): void {
    if (!p.alive || p.owner !== "player" || p.weave?.motion === "beam" || !isKnownElement(p.element)) return;
    const q = clampQuality(quality);
    const steps = this.meter.measure(p, x, y, z, q);
    // 即使当前余量用尽也消费这段里程，以免下一帧在同一个点补发整团。
    const count = Math.min(steps, Math.floor(52 * q) - this.fresh, Math.floor(302 * q) - this.count);
    if (count <= 0) return;
    this.peakQuality = Math.max(this.peakQuality, q);
    const dx = p.position.x - x, dy = p.position.y - y, dz = p.position.z - z;
    const distance = Math.hypot(dx, dy, dz), speed = Math.hypot(p.velocity.x, p.velocity.y, p.velocity.z);
    const ux = dx / distance, uy = dy / distance, uz = dz / distance;
    const flat = Math.hypot(ux, uz);
    const sx = flat > .001 ? -uz / flat : 1, sz = flat > .001 ? ux / flat : 0;
    const radius = Math.max(.13, Math.min(.66, p.radius));
    const lite = q <= .45;
    const element = p.weave?.field === "mend" ? "mend" : p.element;
    const mark = signature(p.spellId,element)?.shape;
    for (let j = 0; j < count; j++) {
      const sample = Math.floor((j + .5) * steps / count);
      const n = this.meter.serial + sample;
      const t = Math.min(1, this.meter.first + sample * this.meter.stride);
      // 与命中分开发种，改变模拟帧的切分不会改变同一颗火星的方向。
      this.seed = (Math.imul(p.id + 1, 1597334677) ^ Math.imul(n, 2246822519)) >>> 0;
      const mat = wakeProfile(element, n, lite,mark);
      const g = this.grains[this.count++];
      this.fresh++;
      this.total++;
      const twist = n * GOLDEN_ANGLE + (p.id & 8191) * .79 + (this.roll() - .5) * .67;
      const a = Math.cos(twist), b = Math.sin(twist);
      // 切线的正交平面内错开落点，垂直弹道也有确定的扇出方向。
      const ox = sx * a - sz * uy * b, oy = flat * b, oz = sz * a + sx * uy * b;
      const offset = radius * (.24 + .63 * this.roll());
      g.x = x + dx * t + ox * offset;
      g.y = Math.max(FLOOR + .024, y + dy * t + oy * offset);
      g.z = z + dz * t + oz * offset;
      const sideways = (.42 + .58 * this.roll()) * (electric(mat) ? 6.1 : mat === rime ? 1.4 : 3.2);
      const drift = Math.min(6.8, speed * (.058 + .15 * this.roll())) * (mat === rime ? .47 : 1);
      const lift = element === "fire" ? .98 + 2.13 * this.roll()
        : mat === frost ? ((n & 2) ? 1.8 : -1.42) + .94 * this.roll()
        : element === "lightning" ? .44 : .31 + this.roll() * .63;
      g.vx = ux * drift + ox * sideways;
      g.vy = uy * drift + oy * sideways * (mat === frost ? .28 : .7) + lift;
      g.vz = uz * drift + oz * sideways;
      g.profile = mat;
      g.order = 2;
      g.wakeId = p.id;
      g.age = g.bounce = 0;
      g.angle = twist;
      g.spin = (this.roll() < .5 ? 1 : -1) * (mat === frost ? 5 + 10 * this.roll() : 3 + 5 * this.roll());
      g.size = mat.size * (.79 + .46 * this.roll()) * (.89 + .35 * radius);
      g.life = mat.lifetime * (.81 + .19 * this.roll()) * (lite ? .56 : 1);
      if (p.weave?.motion === "mine") g.life = Math.min(g.life,.24);
    }
  }

  /** 仅在确实没有空位时扫描一次旧前缀，后续首片直接取槽，不交换索引。 */
  private reclaim(): Grain | undefined {
    for (let i = this.settled - 1; i >= 0; i--) {
      const g = this.grains[i];
      // 先让尾流、次碎片与将熄的粒子让位，再取直击，最后才动前批仍亮的主碎片。
      const tier = g.order < 0 ? 2 : g.order > 0 || g.age >= .72 * g.life ? 0 : 1;
      g.nextVictim = this.victims[tier];
      this.victims[tier] = g;
    }
    this.settled = 0;
    for (let tier = 0; tier < this.victims.length; tier++) {
      const g = this.victims[tier];
      if (g) {
        this.victims[tier] = g.nextVictim;
        g.nextVictim = undefined;
        return g;
      }
    }
    return undefined;
  }

  /** 击杀只在倒下的位置发一次。外层锐片短促放射，内层亮尘继续随热流、重力和涡流运动。 */
  dissolve(x: number, y: number, z: number, element: string, quality: number, elite: boolean,
           mark?: Signature["shape"], heading?: number, critical?: boolean): void {
    const q = clampQuality(quality);
    if (!q || !Number.isFinite(x + y + z)) return;
    // 同帧中途降档时，已按高档产生的粒子仍计入该帧预算，新粒子的尺寸和寿命采用当前档。
    const peak = Math.max(this.peakQuality, q);
    const remaining = Math.max(0, SITES - this.freshSites);
    const births = Math.min(Math.floor(104 * peak) - this.freshDeath,
      Math.max(remaining, Math.floor(104 * q) - this.freshDeath),
      Math.floor(192 * peak) + Math.min(Math.floor(32 * peak), this.freshRock) - this.fresh);
    if (births <= 0) return;
    const free = capacity(peak) - this.count;
    const reuse = free <= 0 && remaining > 0 ? this.reclaim() : undefined;
    if (free <= 0 && !reuse) return;
    // 先为余下落点各保一片。满池只置换主碎片，不能让早到的精英耗尽整批。
    const later = Math.max(0, remaining - 1);
    const room = Math.min(births, free);
    const share = elite ? Math.ceil(room * .36) : Math.floor((room - Math.ceil(14 * q)) * .17);
    const wanted = Math.ceil((elite ? 32 : 15) * q / (1 + this.count / 420));
    const count = reuse ? 1 : Math.max(1, Math.min(room - later, share, wanted));
    this.peakQuality = peak;
    if (this.freshSites === 0) this.wave++;
    this.freshSites++;
    this.seed = (Math.imul(++this.deaths, 1597334677) ^ Math.imul(x * 64, 9173) ^ Math.imul(z * 64, 21703)) >>> 0;
    this.freshDeath += count;
    const phase = this.roll() * TURN;
    const directed = heading !== undefined && Number.isFinite(heading);
    const impulse = (elite ? 1.19 : 1) * (critical ? 1.18 : 1) * (q <= .45 ? .78 : 1);
    for (let i = 0; i < count; i++) {
      const fast = i % 3 !== 1;
      const mat = fallProfile(element, i, fast,mark);
      // 每组三粒依次贯穿、上浮、向侧方解体；没有真实来向时保留放射。
      const through = directed && i % 3 === 0;
      const angle = through
        ? heading + (this.roll() - .5) * (i ? 1.41 : .18)
        : phase + GOLDEN_ANGLE * i + .39 * this.roll();
      const ux = Math.cos(angle), uz = Math.sin(angle);
      const reach = (.048 + this.roll() * .17) * (elite ? 1.63 : 1);
      const speed = (through ? 9.4 + this.roll() * 2.7 : fast ? 4.6 + this.roll() * 4.2 : .58 + this.roll() * 1.77)
        * impulse * (mat === frost ? .77 : electric(mat) ? 1.13 : 1);
      const g = reuse ?? this.grains[this.count++];
      this.fresh++;
      this.total++;
      g.x = x + ux * reach;
      g.y = Math.max(FLOOR + .045, y + (.28 + .4 * this.roll()) * (elite ? 1.41 : 1));
      g.z = z + uz * reach;
      g.vx = ux * speed;
      g.vy = mat === frost && fast ? -1.35 - this.roll() * 2.8
        : (fast ? -.87 + this.roll() * 4.2 : 1.25 + this.roll() * 2.31) * (elite ? 1.21 : 1);
      g.vz = uz * speed;
      g.profile = mat;
      g.order = i === 0 ? -1 : 1;
      g.wave = this.wave;
      g.age = g.bounce = 0;
      g.angle = angle;
      g.spin = (this.roll() < .5 ? 1 : -1) * (4.1 + 7.14 * this.roll());
      g.size = mat.size * (.87 + .45 * this.roll()) * (elite ? 1.22 : 1)
        * (i === 0 ? critical ? 1.66 : 1.31 : 1);
      // 冰片留出第一次弹跳的时间，雷光切得短，热屑继续上浮。
      const duration = mat === frost ? .54 : fast ? electric(mat) ? .145 : .21 : .53;
      g.life = (duration + this.roll() * (fast ? .102 : .34)) * (q <= .45 ? .6 : 1);
    }
  }

  emit(event: VfxEvent, direction: number | undefined, quality: number, burstLimit = 9): void {
    const q = clampQuality(quality);
    if (!q || this.count >= LIMIT) return;
    if (event.type !== "cast" && event.type !== "trigger-activated" && event.type !== "projectile-hit" &&
        event.type !== "explosion" && event.type !== "terrain-hit" && event.type !== "terrain-explosion") return;
    // 空施法和持续扣血既不重复播放直击，也不推进该层的随机序列。
    if (event.type === "projectile-hit" && ((event.source !== "direct" && event.source !== "chain")
      || !Number.isFinite(event.damage) || event.damage <= 0)) return;
    if ((event.type === "cast" || event.type === "trigger-activated") && !(event.projectileCount > 0)) return;
    const origin = event.position;
    if (!origin || !Number.isFinite(origin.x) || !Number.isFinite(origin.z) || !Number.isFinite(origin.y)) return;
    this.seed = (Math.imul(++this.serial, 747796405) ^ Math.imul(origin.x * 64, 9173) ^ Math.imul(origin.z * 64, 21703)) >>> 0;
    const heading = direction !== undefined && Number.isFinite(direction) ? direction : this.roll() * TURN;
    switch (event.type) {
      case "terrain-hit": {
        if (event.blockedByUnloaded) {
          // 未加载处没有发生实体破碎，只留一两粒暗淡的回光。
          this.scatter(origin, veil, q, 2, .16, heading + Math.PI, .86);
          return;
        }
        const mag = Math.hypot(event.normalX, event.normalZ);
        const normal = Number.isFinite(mag) && mag > .0001 ? Math.atan2(event.normalZ, event.normalX) : heading + Math.PI;
        // 切向分量为擦掠带来偏转；即使斜入射，出射锥仍保持在朝外半球。
        const bias = Number.isFinite(direction) ? .33 * Math.sin(heading - normal) : 0;
        const first = this.count;
        this.scatter(origin, stone, q, event.owner === "enemy" ? 8 : 14, 1, normal + bias, 1.06);
        if (this.count > first) {
          this.faces[this.faceEnd++] = first;
          this.faces[this.faceEnd++] = this.count;
          this.faces[this.faceEnd++] = Math.cos(normal);
          this.faces[this.faceEnd++] = Math.sin(normal);
        }
        return;
      }
      case "terrain-explosion": {
        const units = Math.min(100, event.cellsRemoved);
        if (!(units > 0) || !(event.radius > 0)) return;
        const density = Math.floor(5 + 3 * Math.sqrt(units));
        this.scatter(origin, stone, q, density, .8 + .21 * Math.min(4, event.radius), heading, Math.PI);
        return;
      }
      case "projectile-hit": {
        const chain = event.source === "chain";
        const from = chain ? event.from : undefined;
        const angle = from && Number.isFinite(from.x) && Number.isFinite(from.z)
          ? Math.atan2(origin.z - from.z, origin.x - from.x) : heading;
        const energy = Math.min(1, Math.sqrt(event.damage) / 8);
        const mark = chain ? undefined : signature(event.spellId,event.element)?.shape;
        this.scatter(origin, profileFor(event.element,mark), q, chain ? 4 : 8 + Math.floor(8 * energy),
          .72 + .51 * energy, angle, !Number.isFinite(direction) && !from ? Math.PI : 1.35,
          chain ? CHAIN_CONTACT_Y : 0, !chain && Number.isFinite(direction) ? (event.critical ? 1.26 : 1) : 0);
        return;
      }
      case "explosion": {
        if (!(event.radius > 0)) return;
        const radius = Math.min(5, event.radius);
        const sparks = Math.min(burstLimit, 5 + Math.ceil(1.3 * radius));
        this.scatter(origin, profileFor(event.element), q, sparks, .68 + radius * .22, heading, Math.PI);
        return;
      }
      case "cast":
        if (q > .45) {
          this.scatter(origin, profileFor(event.element), q, 2 + Math.min(5, event.projectileCount),
            .34, heading, direction === undefined ? Math.PI : .91);
        }
        return;
      case "trigger-activated":
        this.scatter(origin, glint, q, 3 + Math.min(8, event.projectileCount * 2), .64, heading, Math.PI);
        return;
    }
  }

  private scatter(p: VfxVec3, profile: GrainProfile, q: number, amount: number, power: number,
                  axis: number, spread: number, minHeight = 0, punch = 0): void {
    const rock = profile === stone;
    // 原上限 224 新生、640 存量中为稍后统一处理的死亡留 64 / 80，仍有 32 个地形位。
    // 最低档 0.15 下 64*q 不足 12。保留位只能被已出现的落点消耗，不能被次碎片借走。
    const reserve = Math.max(0, SITES - this.freshSites, Math.ceil(64 * q) - this.freshDeath);
    const room = Math.floor(192 * q) + (rock ? Math.floor(32 * q) : 0) - this.fresh - reserve;
    const held = Math.max(0, Math.ceil(80 * q) - this.freshDeath);
    const available = Math.min(room, capacity(q) - held - this.count);
    const n = Math.min(available, Math.ceil(amount * q / (1 + this.count / 224)));
    const start = this.roll() * TURN;
    if (n > 0) this.peakQuality = Math.max(this.peakQuality, q);
    for (let i = 0; i < n; i++) {
      const g = this.grains[this.count++];
      this.fresh++;
      this.total++;
      if (rock) this.freshRock++;
      const jet = punch > 0 && i % 3 === 0;
      const mat = rock ? (i % 5 === 4 ? silt : i % 2 ? shale : stone)
        : jet && profile === cinder ? amber : profile;
      const angle = spread === Math.PI
        ? start + GOLDEN_ANGLE * i + this.roll() * .21
        : axis + (jet ? .32 : spread) * (this.roll() + this.roll() - 1);
      const force = power * (jet ? (1.07 + .26 * this.roll()) * punch : .43 + .57 * this.roll());
      const speed = force * (mat === ion || mat === fork ? 10.6 : mat === amber ? 7.8 : mat === silt ? 2.5 : mat === venom ? 4.1 : 6);
      g.x = p.x;
      g.y = Math.max(FLOOR + .02, p.y, minHeight);
      g.z = p.z;
      g.vx = Math.cos(angle) * speed;
      g.vz = Math.sin(angle) * speed;
      g.vy = jet && mat === frost ? -2.8 * force
        : (this.roll() * (rock ? 5.1 : 3.5) + (mat === cinder ? .6 : mat === silt ? .3 : -.75)) * force;
      g.profile = mat;
      g.order = 0;
      g.age = g.bounce = 0;
      g.angle = angle;
      g.spin = (this.roll() < .5 ? 1 : -1) * (3.6 + 9 * this.roll());
      g.size = mat.size * (.71 + .61 * this.roll()) * (power < .5 ? .74 : 1);
      g.life = mat.lifetime * (.64 + .36 * this.roll()) * (q <= .45 ? .65 : 1) * (power < .5 ? .61 : 1);
    }
  }

  /** 命中格心来自整格或 1/4 微格。先检查撞击后是否已经打开，再沿法线探最近的空气面。 */
  private expose(solid: Solid, budget: number): number {
    for (let k = 0; k < this.faceEnd && budget >= 3; k += 4) {
      const first = this.faces[k], end = this.faces[k+1];
      const { x, z } = this.grains[first];
      budget--;
      if (!solid(x, z)) continue;
      const nx = this.faces[k+2], nz = this.faces[k+3];
      budget--;
      let distance = .135;
      if (solid(x + nx * distance, z + nz * distance)) {
        distance = .51;
        budget--;
        if (solid(x + nx * distance, z + nz * distance)) continue;
      }
      for (let i = first; i < end; i++) {
        this.grains[i].x = x + nx * distance;
        this.grains[i].z = z + nz * distance;
      }
    }
    return budget;
  }

  private closeBatch(): void {
    this.fresh = this.freshRock = this.freshDeath = this.freshSites = 0;
    this.peakQuality = this.settled = this.faceEnd = 0;
    this.victims.fill(undefined);
  }

  advance(seconds: number, quality: number, solid?: Solid): void {
    if (!Number.isFinite(seconds) || seconds < 0) return;
    this.quality = clampQuality(quality);
    let budget = 32 + Math.floor(128 * this.quality);
    if (solid) budget = this.expose(solid, budget);
    this.closeBatch();
    // 最长寿命不足一秒；大步跳转时直接清场，不能补出穿屏的长线。
    if (!this.quality || seconds >= 1 || !this.count) {
      if (!this.quality || seconds >= 1) this.meter.reset();
      this.remainder = this.count = 0;
      return;
    }
    // 近满载时逐步缩短次要装饰的剩余寿命，保持原有运动步长和主碎片亮起的时间。
    const pressure = Math.max(0, Math.min(1, (this.count / capacity(this.quality) - .8) * 5));
    this.remainder += seconds;
    const steps = Math.floor(this.remainder / STEP + 1e-7);
    this.remainder = Math.max(0, this.remainder - steps * STEP);
    for (let step = 0; step < steps && this.count; step++) {
      // 移动步长小于 1/4 格。一个渲染帧最多 160 次点查询，窗口轮转，超额只留自由飞行和落地。
      const quota = Math.floor(budget / (steps - step) / 3);
      const start = this.cursor % this.count;
      const span = this.count;
      for (let i = span - 1; i >= 0; i--) {
        const g = this.grains[i];
        g.age += STEP;
        if (pressure && g.order >= 0 && g.age > .065) {
          g.life -= STEP * pressure * (g.order > 0 ? 2.5 : 1.5);
        }
        if (g.order === -1 && g.age > .14) g.order = 1;
        if (g.age >= g.life || (step===0 && g.order===2 && !this.meter.opacity(g.wakeId,g.x,g.y,g.z))) {
          this.grains[i] = this.grains[--this.count];
          this.grains[this.count] = g;
          continue;
        }
        const p = g.profile;
        const drag = 1 / (1 + p.drag * STEP);
        // 旋流在 XZ 平面卷曲轨迹，电离子隔几个固定步改变切向速度。
        const kick = electric(p) && Math.floor((g.age - STEP) * 32) !== Math.floor(g.age * 32);
        const turn = kick ? .47 * (Math.floor(g.age * 32) % 2 ? 1 : -1) : p.curl * STEP;
        const sine = Math.sign(g.spin) * turn;
        const damp = kick ? drag / Math.sqrt(1 + turn * turn) : drag;
        const vx = (g.vx - g.vz * sine) * damp;
        const vz = (g.vz + g.vx * sine) * damp;
        g.vx = vx;
        g.vz = vz;
        g.vy = (g.vy - p.gravity * STEP) * drag;
        g.angle += g.spin * STEP;
        g.y += g.vy * STEP;
        const x = g.x + vx * STEP, z = g.z + vz * STEP;
        if (solid && p !== veil && p !== vapor && p !== silt && p !== rime && (i - start + span) % span < quota) {
          budget--;
          if (solid(x, z)) {
            // 单轴受阻沿另一轴滑，正好撞在拐角才同时反射两个分量。
            budget -= 2;
            const hitX = solid(x, g.z), hitZ = solid(g.x, z);
            if (hitX || !hitZ) g.vx = -vx * p.rebound;
            else g.x = x;
            if (hitZ || !hitX) g.vz = -vz * p.rebound;
            else g.z = z;
            if (p.rebound > 0 && g.bounce < 2 && vx*vx + vz*vz > .5) {
              this.reflect(g);
            } else {
              g.vx = g.vz = 0;
              g.life = Math.min(g.life, g.age + .074);
            }
          } else {
            g.x = x;
            g.z = z;
          }
        } else {
          g.x = x;
          g.z = z;
        }

        if (g.y >= FLOOR) continue;
        g.y = FLOOR;
        if (p === venom) {
          // 触地后同一个槽位由下落毒滴变成上浮雾团，继承动量，不能衍生新伤害。
          g.profile = vapor;
          g.vx *= .18;
          g.vz *= .18;
          g.vy = .75;
          g.size = vapor.size;
          g.life = Math.min(vapor.lifetime, g.life - g.age);
          g.age = 0;
        } else if (p.rebound > 0 && g.vy < -1.4 && g.bounce < 2) {
          g.vy *= -p.rebound;
          g.vx *= .68;
          g.vz *= .68;
          this.reflect(g);
        } else {
          g.vy = 0;
          g.vx *= .78;
          g.vz *= .78;
          g.life = Math.min(g.life, g.age + .082);
        }
      }
      this.cursor = start + quota;
    }
    this.settled = this.count;
  }

  private reflect(grain: Grain): void {
    grain.bounce++;
    this.reflected++;
    grain.spin *= -.64;
  }

  draw(ink: InkBatch, maxQuads: number): number {
    const room = Math.floor(Math.min(maxQuads, ink.capacity - ink.quads));
    if (!(room > 0) || !this.count) return 0;
    const n = Math.min(this.count, room);
    const stop = ink.quads + room;
    const clarity = 1 / Math.sqrt(1 + this.count * .006);
    let painted = 0;
    // 不依赖槽位顺序。即使上一批亮芯仍在，几何吃紧时先画本批所有主碎片。
    const tight = n < this.count;
    for (let pass = 0; pass < 4 && painted < n; pass++) {
      const priority = tight ? pass - 1 : 2 - pass;
      for (let i = this.count - 1; i >= 0 && painted < n; i--) {
        const grain = this.grains[i];
        // 上批尚亮的主片与直击同级，保留原来的四个绘制顺序。
        const order = tight && grain.order === -1 && grain.wave !== this.wave ? 0 : grain.order;
        if (order !== priority) continue;
        const before = ink.quads;
        const extra = this.quality > .45 && stop - before > n - painted;
        const fade = grain.order===2 ? this.meter.opacity(grain.wakeId,grain.x,grain.y,grain.z) : 1;
        if (fade > 0) grain.draw(ink, clarity * fade, extra);
        if (ink.quads > before) painted++;
      }
    }
    return painted;
  }

  reset(): void {
    this.meter.reset();
    this.closeBatch();
    this.count = this.cursor = this.wave = 0;
    this.total = this.reflected = this.serial = this.deaths = this.remainder = 0;
    this.quality = this.seed = 1;
  }
}
