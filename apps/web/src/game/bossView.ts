import { usePaintedLight } from "./visual/unlit";
import { Color3, StandardMaterial, TransformNode, type Mesh, type Scene } from "../render/runtime";
import type { CombatState, EnemyState } from "@spellweft/combat-core";
import { hammeredSurface, type Part } from "./guardianArt/foundry";
import { forgeArmour } from "./guardianArt/armour";
import { forgeArm, forgeLeg, landing } from "./guardianArt/limbs";
import { Collapse } from "./guardianArt/collapse";
import { Regalia, type Hinges } from "./guardianArt/regalia";
import { guardReadout, wardRoute } from "./expedition/wards/director";
import { lightReceiver } from "./visual/folio/lanterns";

function enamel(scene: Scene, name: string): StandardMaterial {
  const material = new StandardMaterial("boss." + name, scene);
  material.backFaceCulling = false;
  usePaintedLight(material);
  material.emissiveColor = Color3.White();
  material.specularColor = Color3.Black();
  return material;
}

const clamp = (n: number) => Math.max(0, Math.min(1, n));
const ease = (n: number) => n * n * (3 - 2 * n);

/**
 * 遗迹守卫。用六个批次承载整副盔甲、两臂、两腿和脚下软影。
 * 前摇的方向和时长只读取战斗状态，读档第一帧也能接住动作中段。
 */
export class BossView {
  private readonly root: TransformNode;
  private readonly body: TransformNode;
  private readonly regalia: Regalia;
  private readonly contact: Mesh;
  private readonly motion = typeof window === "undefined" ? undefined : window.matchMedia?.("(prefers-reduced-motion: reduce)");
  private fall?: Collapse;
  private disposed = false;
  private previousOpen = 0;
  private readonly fists: Part[];
  private readonly legs: Part[];
  private readonly metal: StandardMaterial;
  private readonly shadow: StandardMaterial;
  private elapsed = 0;
  private stride = 0;
  private phase = 1;
  private visible = false;
  private actor?: EnemyState;
  private lastHp = 0;
  private impact = 0;
  private opening = 0;
  private striking = false;

  constructor(scene: Scene) {
    this.root = new TransformNode("boss.root", scene);
    this.body = new TransformNode("boss.body", scene);
    this.body.parent = this.root;
    this.metal = enamel(scene, "enamel");
    lightReceiver(this.metal);
    this.metal.diffuseTexture = hammeredSurface(scene);
    const hinges: Hinges = { crown: [], plates: [] };
    const shell = forgeArmour(hinges).bake("armor", this.body, this.metal);
    this.regalia = new Regalia(shell, hinges);
    this.fists = [-1, 1].map(s => forgeArm(s).bake("gauntlet." + s, this.body, this.metal));
    this.legs = [-1, 1].map(s => forgeLeg(s).bake("greave." + s, this.root, this.metal));
    this.shadow = enamel(scene, "shadow");
    this.shadow.disableDepthWrite = true;
    const contact = this.contact = landing().bake("ring", this.root, this.shadow).mesh;
    contact.hasVertexAlpha = true;
    contact.alphaIndex = -1;
    contact.position.y = .055;
    this.root.setEnabled(false);
  }

  get state(): { visible: boolean; phase: number } {
    return { visible: this.visible, phase: this.phase };
  }

  private setPhase(next: number) {
    if (this.phase === next) return;
    this.phase = next;
    for (const part of this.fists) part.ignite(next >= 2);
    for (const part of this.legs) part.ignite(next >= 2);
  }

  update(state: CombatState, dt: number): void {
    if (this.disposed) return;
    const boss = state.enemies.find(enemy => enemy.isBoss && enemy.alive);
    if (!boss) {
      if (this.visible) this.reset();
      return;
    }
    if (this.fall) this.reset();
    const step = Number.isFinite(dt) ? Math.max(0, Math.min(dt, .1)) : 0;
    const ai = boss.ai;
    const fresh = this.actor !== boss;
    if (fresh) {
      this.actor = boss;
      this.visible = true;
      this.elapsed = this.stride = this.opening = this.impact = 0;
      this.lastHp = boss.hp;
      this.root.setEnabled(true);
    }
    // 恢复第二阶段时直接读取新形态，不能再表演一次破甲。
    const changing = !fresh && ai.phase > this.phase;
    const reduced = this.motion?.matches;
    if (changing) this.previousOpen = this.regalia.extension;
    this.opening = reduced ? 0 : changing ? 1 : Math.max(0, this.opening - step / .79);
    this.setPhase(ai.phase);
    this.impact = boss.hp < this.lastHp ? 1 : Math.max(0, this.impact - step / .145);
    this.lastHp = boss.hp;
    const hot = this.phase >= 2 ? 1 : 0;
    const coronation = this.phase >= 3;
    const winding = boss.windupTimer > 0;
    const lunging = ai.lungeLeft > 0;
    const locked = winding || lunging || ai.behavior === "attack";
    this.striking = !changing && (locked || (!fresh && this.striking && ai.recoveryLeft > 0));

    this.root.position.set(boss.position.x, 0, boss.position.z);
    const target = state.player?.position;
    let dx = target ? target.x - boss.position.x : 0;
    let dz = target ? target.z - boss.position.z : -1;
    if (locked && Math.hypot(ai.aimX, ai.aimZ) > .001) {
      dx = ai.aimX;
      dz = ai.aimZ;
    }
    // 模型默认朝 -Z。非施法状态沿最短弧转身，前摇和冲锋严格对齐既有方向线。
    let yaw = fresh ? 0 : this.root.rotation.y;
    if (Math.hypot(dx, dz) > .001) {
      const facing = Math.atan2(-dx, -dz);
      const turn = facing - yaw;
      yaw = fresh || locked ? facing : yaw + Math.atan2(Math.sin(turn), Math.cos(turn)) * (1 - Math.exp(-step * 13));
    }
    this.root.rotation.y = yaw;

    // 星轮的三枚宝石取本局实际路线，借招时亮起对应冠尖，破盾后外甲垂落。
    const route = wardRoute(state);
    const guard = guardReadout(state, boss.id);
    const broken = guard?.phase === "broken";
    const wardTime = guard && guard.duration > 0 ? clamp(guard.remaining / guard.duration) : 0;
    const guardPose = broken ? -ease(wardTime) : guard?.phase === "windup" ? 1-ease(wardTime)
      : guard?.phase === "active" ? 1 : 0;
    const spell = winding || lunging ? route?.find(id => ai.attackSpecId === "guardian.echo." + id) : undefined;
    const source = spell ?? (guardPose > 0 ? guard?.biome : undefined);
    const targetOpen = coronation ? 2 : hot;
    const extension = targetOpen + (this.previousOpen - targetOpen) * ease(this.opening);
    this.regalia.colour(route,this.phase,source,broken);
    this.regalia.set(extension,guardPose,source ? route?.indexOf(source) ?? -1 : -1);

    // 脚步只跟随实际移动。在墙边空挥、蓄力或暂停时不原地踏步。
    const vx = boss.velocity?.x ?? 0, vz = boss.velocity?.z ?? 0;
    const speed = Math.hypot(vx, vz);
    const gait = locked ? 0 : clamp(speed / Math.max(.01, boss.speed ?? 1));
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const side = (vx * c - vz * s) / (speed || 1);
    const fore = (vx * s + vz * c) / (speed || 1);
    if (!locked) this.stride += speed * step * 3.45;
    this.elapsed += step * (1 + .34 * hot);
    const travel = Math.sin(this.stride) * gait;
    const lift = Math.cos(this.stride) * gait;
    const breath = Math.sin(this.elapsed * 2.61);
    const shake = reduced ? 0 : this.impact * this.impact;
    const opening = winding ? 0 : Math.sin(this.opening * Math.PI);

    const charge = winding ? clamp(1 - boss.windupTimer / (boss.windupDuration || 1)) : 0;
    const ready = winding ? .15 + .85 * ease(clamp(charge * 1.38)) : 0;
    const slam = ai.attackKind === "aoe" ? ready : 0;
    const ram = lunging ? 1 : ai.attackKind === "charge" ? ready : 0;
    const volley = slam || ram ? 0 : ready;
    // 只由刚刚出招的硬直驱动收势。转阶段的仪式不能错当作上一招的后摇。
    const spec = this.striking && ai.recoveryLeft > 0 && !winding && !lunging
      ? boss.attacks?.find(a => a.id === ai.attackSpecId) : undefined;
    const recovery = spec?.recovery ?? 0;
    const release = recovery > 0 && ai.recoveryLeft <= recovery ? (ai.recoveryLeft / recovery) ** 2 : 0;
    const crush = spec?.kind === "aoe" ? release : 0;
    const recoil = spec?.kind === "barrage" ? release : 0;
    const brace = ram || crush;
    const stagger = Math.min(0,guardPose);
    const squat = .074*ready + .052*ram - .19*stagger;

    // 从腰部略微仰起胸口，让俯视镜头看到星核。脚仍以真实地面为锚。
    const tilt = this.root.getScene().activeCamera?.name === "camera.third-person" ? .047 : .177;
    this.body.position.set(.043 * travel, 1.532 + .035 * breath + .042 * Math.abs(lift)
      + .125 * opening + .067 * slam - .11 * ram - .26 * crush - squat, .054 * shake - .045 * ram);
    this.body.rotation.set(.076 + c * tilt + .082 * shake + .139 * recoil + .109 * opening - .151 * brace + .194*stagger,
      (locked ? 0 : .034 * Math.sin(this.elapsed * 1.62)) - .134 * ram, -.048 * travel + .046 * shake);
    const tremor = winding && !reduced ? Math.sin(31 * this.elapsed) * charge * charge : 0;
    for (let i = 0; i < 2; i++) {
      const sign = i ? 1 : -1;
      const leg = this.legs[i].mesh;
      const rise = Math.max(0, lift * sign);
      leg.position.set(sign * (.464 + .038 * hot + .06 * brace + .164 * travel * side),
        .136 * rise, sign * (.16 * travel * fore - .17 * ram));
      leg.rotation.set(.091 * rise * fore, -.104 * sign, -.056 * rise * side);
      leg.scaling.y = 1 - .53 * squat;

      // 弹幕向两翼张臂，冲锋只架起前拳，震地则抡起双拳。
      const arm = this.fists[i].mesh;
      const lead = sign === 1;
      const punch = ram * (lead ? (lunging ? 1.58 : 1.18) : -.48);
      arm.position.set(sign * (1 + .045 * ready + .058*extension - .084*guardPose),
        .455 + .134 * ready + .041 * tremor + .085 * opening - .153 * crush + .066*extension + .116*guardPose,
        .011 - (lead ? .09 : -.045) * ram - .108*Math.max(0,guardPose));
      arm.rotation.set(.056 + .041 * breath + (1 - ready) * .157 * travel * sign
        + 2.42 * slam + .936 * volley + punch + .43 * opening + .493 * recoil + .063 * shake,
        sign * (.07 - .118 * volley + .092 * slam),
        sign * (.049 + .058 * hot + .67 * volley + .423 * slam + .256 * opening + .073*extension
          + .327 * recoil - (lead ? .205 : -.078) * ram));
    }
    // 仅给自身染色，不开灯、不影响预警。命中时有短促铜色反闪和腰部后仰。
    const shine = .04 * ready + .023 * tremor + .031 * opening + .16*stagger;
    this.metal.emissiveColor.set(.954 + .046 * hot + shine + .14 * shake, .966 - .11 * hot + shine - .32 * shake,
      1 - .157 * hot + shine - .39 * shake + (coronation ? .15 : 0));
  }

  /** 仅由真实胜利事件启动。普通离场和没有活体的 update 仍直接隐藏。 */
  defeat(progress: number): void {
    if (!this.visible || this.disposed) return;
    if (!Number.isFinite(progress) || progress >= .92 || this.motion?.matches) {
      this.reset();
      return;
    }
    this.fall ??= new Collapse({
      body:this.body, fists:this.fists, legs:this.legs, metal:this.metal,
      contact:this.contact, crown:this.regalia,
    });
    this.fall.sample(clamp(progress));
  }

  reset(): void {
    if (this.disposed) return;
    this.fall = undefined;
    this.root.scaling.setAll(1);
    this.contact.scaling.setAll(1);
    this.contact.position.set(0,.055,0);
    this.visible = false;
    this.actor = undefined;
    this.striking = false;
    this.elapsed = this.stride = this.impact = this.opening = 0;
    this.setPhase(1);
    this.root.setEnabled(false);
  }

  dispose(): void {
    if (this.disposed) return;
    this.reset();
    this.disposed = true;
    this.root.dispose();
    this.metal.dispose(false, true);
    this.shadow.dispose();
  }
}
