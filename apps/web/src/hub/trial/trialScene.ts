import {
  Camera, Color4, Engine, FreeCamera, Scene, Vector3,
} from "../../render/runtime";
import { type CombatEvent, vec3 } from "@spellweft/combat-core";
import { CharacterVisuals } from "../../game/visual/characters/characterVisuals";
import { FolioActors } from "../../game/visual/folio/actors";
import { SceneViews } from "../../game/views";
import type { CharacterAnimLibrary } from "../../game/visual/assets/characterAnimAssets";
import { FrameCadence } from "../../game/frameTiming";
import { ContactShadows } from "../../game/contactShadows";
import { SurfaceView } from "../../game/visual/surfaces/SurfaceView";
import type { GameAudioService } from "../../audio/GameAudioService";
import { TrialAudio } from "./TrialAudio";
import { VfxManager } from "../../vfx/VfxManager";
import { spellFlair, spellLight, type SpellFlair } from "../../game/fieldPreferences";
import { paintResonance } from "../../game/draft/resonance/score";
import { nearest } from "../../game/draft/shot";
import type { TrialAction } from "./trial";
import { toVfxEvents } from "../../vfx/combatCompat";
import { TrialWall } from "./TrialWall";
import { WardView } from "../../game/expedition/wards/view";
import { wardFrame } from "../../game/expedition/wards/director";
import { TrailFeedback } from "../../game/expedition/feedback";
import { EnemyTelegraphView } from "../../game/enemyTelegraphView";
import { addDamageLabel, incomingLabel, placeDamageLabels, type FloatingText } from "./damageLabels";
import { SpellTrial, STEP, WALL_MAX_Z, WALL_MIN_Z, WALL_X, type TrialReadout } from "./trial";

const VIEW_COS = 24 / Math.hypot(24, 14);

type Display = (readout: TrialReadout, text: FloatingText[]) => void;

export class TrialScene {
  private readonly engine: Engine;
  private readonly scene: Scene;
  private readonly camera: FreeCamera;
  private readonly actors: CharacterVisuals | FolioActors | null;
  private readonly geometry: SceneViews;
  private readonly shadows: ContactShadows;
  private readonly vfx: VfxManager;
  private readonly threats:EnemyTelegraphView;
  private readonly foot:TrailFeedback;
  private readonly wards:WardView;
  private readonly surfaceView: SurfaceView;
  private readonly quality: number;
  private readonly audio?: TrialAudio;
  private readonly wall: TrialWall;
  private readonly observer: ResizeObserver;
  private readonly cadence = new FrameCadence();
  private readonly keys = new Set<string>();
  private extentX = 12;
  private extentY = 6.75;
  private pointer?: { x: number; z: number };
  private pointerHeld = false;
  private queued = false;
  private actions:TrialAction[]=[];
  private dt = 0;
  private last = performance.now();
  private age = 0;
  private text: FloatingText[] = [];
  private disposed = false;
  private warm=false;
  private warmingSince=0;
  private frozen = false;
  auto = false;
  slow = false;
  get paused() { return this.frozen; }
  set paused(value: boolean) { this.frozen=value; if(value)this.blur(); this.audio?.pause(value); }

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private trial: SpellTrial,
    actors: CharacterAnimLibrary | null,
    private readonly display: Display,
    quality: "low" | "medium" | "high",
    characterId?: string,
    audio?: GameAudioService,
    private readonly prepared?:(success:boolean)=>void,
    flair?: SpellFlair,
  ) {
    this.engine = new Engine(canvas, true, { alpha: true, stencil: true, preserveDrawingBuffer: false });
    try {
      this.engine.setHardwareScalingLevel(1 / Math.min(window.devicePixelRatio || 1, quality === "high" ? 1.6 : 1));
      this.scene = new Scene(this.engine);
      this.scene.clearColor = new Color4(0, 0, 0, 0);
      this.camera = new FreeCamera("court.lens", new Vector3(0, 24, -14), this.scene);
      this.camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
      this.camera.setTarget(Vector3.Zero());
      this.scene.activeCamera = this.camera;
      try {
        this.actors = new FolioActors(this.scene, characterId);
        this.actors.setSpellLight(spellLight(flair));
        this.actors.setQuality({ low: .3, medium: .65, high: 1 }[quality]);
      } catch {
        this.actors = actors ? new CharacterVisuals(this.scene, actors, characterId) : null;
      }
      this.geometry = new SceneViews(this.scene);
      this.geometry.setSuppressed(!!this.actors);
      this.shadows = new ContactShadows(this.scene);
      this.wall = new TrialWall(this.scene);
      this.quality = { low: 0.3, medium: 0.65, high: 1 }[quality];
      this.vfx = new VfxManager(this.scene, {
        quality: this.quality,
        solid: (x, z) => this.trial.terrain.solidityAt(x, z) !== "empty",
      });
      this.vfx.setFlair(spellFlair(flair));
      this.threats=new EnemyTelegraphView(this.scene);
      this.foot=new TrailFeedback(this.scene);
      this.wards=new WardView(this.scene);
      this.vfx.ready();
      this.surfaceView = new SurfaceView(this.scene);
      this.observer = new ResizeObserver(this.resize);
      this.observer.observe(canvas);
      this.resize();
      this.reset(trial);
      this.engine.runRenderLoop(this.frame);
      document.addEventListener("visibilitychange", this.blur);
      window.addEventListener("blur", this.blur);
      if (audio) this.audio = new TrialAudio(audio);
    } catch (error) {
      this.engine.dispose();
      throw error;
    }
  }

  private resize = () => {
    if (this.disposed || this.canvas.clientHeight < 1 || this.canvas.clientWidth < 1) return;
    this.cadence.invalidate();
    this.engine.resize();
    const aspect = this.canvas.clientWidth / this.canvas.clientHeight;
    this.extentX = Math.max(11.2, 6.35 * aspect);
    this.extentY = this.extentX / aspect;
    this.camera.orthoLeft = -this.extentX;
    this.camera.orthoRight = this.extentX;
    this.camera.orthoBottom = -this.extentY;
    this.camera.orthoTop = this.extentY;
    this.displayLabels();
  };

  private displayLabels() {
    this.display(this.trial.read(), placeDamageLabels(this.text, this.canvas.clientWidth, this.canvas.clientHeight));
  }

  reset(trial: SpellTrial) {
    this.cadence.invalidate();
    this.trial = trial;
    this.dt = this.age = 0;
    this.text = [];
    this.queued = this.pointerHeld = false;
    this.actions=[];
    this.keys.clear();
    this.pointer = undefined;
    this.surfaceView.reset();
    this.threats.reset();
    this.foot?.reset();
    this.wards?.reset();
    this.vfx.reset();
    this.vfx.setPaused(this.paused);
    this.actors?.setCharacter(trial.caster);
    this.actors?.reset();
    this.geometry.reset();
    this.syncActors(0);
    this.audio?.reset();
    this.wall.sync(trial.mode, trial.terrain, WALL_X, WALL_MIN_Z, WALL_MAX_Z);
    this.last = performance.now();
    this.display(trial.read(), []);
  }

  private blur = () => {
    this.keys.clear();
    this.pointerHeld = this.queued = false;
    this.actions=[];
    this.last = performance.now();
  };

  suspendInput() { this.blur(); }

  unlockAudio() { this.audio?.unlock(); }

  shoot() { this.queued = true; this.unlockAudio(); }
  use(action:TrialAction) {
    if (this.paused || this.disposed || !this.trial.state.player.alive) return;
    this.unlockAudio();
    if(!this.actions.includes(action))this.actions.push(action);
  }

  steering() { return ["KeyW","KeyA","KeyS","KeyD"].some(k=>this.keys.has(k)); }

  key(code: string, down: boolean) {
    if (down) this.keys.add(code);
    else this.keys.delete(code);
  }

  point(event: PointerEvent, fire: boolean) {
    const box = this.canvas.getBoundingClientRect();
    this.pointer = {
      x: ((event.clientX - box.left) / box.width * 2 - 1) * this.extentX,
      z: (1 - (event.clientY - box.top) / box.height * 2) * this.extentY / VIEW_COS,
    };
    if (fire) {
      this.canvas.setPointerCapture(event.pointerId);
      this.pointerHeld = true;
      this.shoot();
    }
  }

  release() { this.pointerHeld = false; }

  private messages(events: readonly CombatEvent[]) {
    for (const e of events) {
      if (e.type==="enemy-telegraph") this.threats?.add(e);
      if (e.type==="player-hit" && e.critical) {
        const p=e.position ?? this.trial.state.player.position;
        this.vfx.incomingCritical(p,e.damage);
        incomingLabel(this.text,e.damage,50+50*p.x/this.extentX,50-50*(p.z*VIEW_COS+1.75)/this.extentY);
      }
      if (e.type === "projectile-hit") {
        const point=e.targetPosition ?? e.position;
        addDamageLabel(this.text, e, 50 + 50 * point.x / this.extentX,
          50 - 50 * (point.z * VIEW_COS + 1.2) / this.extentY);
      }
    }
  }

  /** 试法庭的弹丸与地场由 VfxManager 独占，只补没有可用画稿的角色。 */
  private syncActors(dt: number) {
    const state = this.trial.state;
    this.actors?.update(state, dt);
    this.geometry.syncActors(state, dt, this.actors);
    this.shadows.update(this.actors?.getShadowAnchors() ?? []);
  }

  private tick() {
    const player = this.trial.state.player.position;
    const target = this.trial.mode==="tide" && !this.pointerHeld
      ? nearest(this.trial.state,player) : this.pointer;
    const dx = target ? target.x - player.x : 1;
    const dz = target ? target.z - player.z : 0;
    const axis = (positive: string, negative: string) => Number(this.keys.has(positive)) - Number(this.keys.has(negative));
    const previous=this.trial.state.weapon.state.castCount;
    const events = this.trial.step(Math.hypot(dx, dz) < 1e-4 ? vec3(1, 0, 0) : vec3(dx, 0, dz),
      this.auto || this.queued || this.pointerHeld || this.keys.has("Space"), axis("KeyD", "KeyA"), axis("KeyW", "KeyS"),
      this.actions?.shift(),target ? vec3(target.x,0,target.z) : undefined);
    if(this.actors instanceof FolioActors) {
      const d=Math.hypot(dx,dz)||1;
      this.actors.setAimIntent?.({mode:"manual",targetId:null,aimSource:"manual",aimDirection:vec3(dx/d,0,dz/d),
        wantsToFire:this.auto||this.queued||this.pointerHeld||this.keys.has("Space")});
    }
    if (this.trial.state.weapon.state.castCount!==previous) this.queued=false;
    if (this.trial.lastSkill){
      if(this.actors instanceof FolioActors)this.actors.notifySkillCast(this.trial.lastSkill,Math.atan2(dx,dz));
      else this.actors?.notifySkillCast(this.trial.lastSkill);
    }
    paintResonance(this.trial.state,this.vfx);
    this.vfx.consumeEvents(toVfxEvents(events));
    this.messages(events);
    this.threats?.update(STEP,this.trial.state.enemies);
    this.foot?.consume(events,player);
    this.foot?.update(this.trial.state,STEP,this.quality,"ruins");
    this.actors?.handleEvents(events);
    const cue=this.trial.response;
    if (cue) this.vfx.riposte(this.trial.state.player.position,cue.element,cue.count);
    this.audio?.step(player.x, player.z, events, !!cue);
    if (this.trial.grid.drainEvents().length || events.some(e => e.type === "terrain-hit")) {
      this.wall.sync(this.trial.mode, this.trial.terrain, WALL_X, WALL_MIN_Z, WALL_MAX_Z);
    }
    this.syncActors(STEP);
    this.vfx.syncFields(this.trial.state.fields);
    this.vfx.syncProjectiles(this.trial.state.projectiles);
    if (this.actors instanceof FolioActors) this.vfx.syncGesture(this.actors, this.trial.state.projectiles);
    this.vfx.update(STEP);
    for (const t of this.text) t.age += STEP;
    this.text = this.text.filter(t => t.age < 0.65);
    this.age += STEP;
    if (this.age >= 1 / 24) {
      this.age = 0;
      this.displayLabels();
    }
  }

  private frame = () => {
    if (this.disposed) return;
    const now = performance.now();
    const elapsed = Math.min(0.12, (now - this.last) / 1000);
    this.last = now;
    if (document.hidden) { this.warmingSince=0; return; }
    if (!this.warm) {
      // 在真实 GPU 链接主光流着色器之前不推进模拟，首发和连射都从完整的一步开始。
      this.warmingSince ||= now;
      const linked=this.vfx.ready();
      this.syncActors(0);
      this.scene.render();
      if (linked && (this.scene.isReady() || now-this.warmingSince>5000)) {
        this.warm=true;
        this.last=performance.now();
        this.prepared?.(true);
      } else if (now-this.warmingSince>15000) {
        this.engine.stopRenderLoop(this.frame);
        this.prepared?.(false);
      }
      return;
    }
    this.vfx.setPaused(this.paused);
    let advanced = false;
    if (!this.paused) {
      this.dt += elapsed * (this.slow ? 0.25 : 1);
      while (this.dt >= STEP) {
        this.tick();
        advanced = true;
        this.dt -= STEP;
      }
    }
    if (this.cadence.draw(this.paused, now)) {
      // 慢放与暂停期间仍处理图片加载完成或失败，不推进动画时间。
      if (!advanced) this.syncActors(0);
      if (this.trial.state.player.alive) {
        const frame = wardFrame(this.trial.state);
        this.wards?.update(frame, advanced ? STEP : 0, this.quality);
        this.audio?.wards(frame, advanced);
      } else this.wards?.reset();
      this.surfaceView.update(this.trial.state.surfaces, this.trial.state.time, this.quality);
      this.scene.render();
    }
  };

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    document.removeEventListener("visibilitychange", this.blur);
    window.removeEventListener("blur", this.blur);
    this.engine.stopRenderLoop(this.frame);
    this.observer.disconnect();
    this.surfaceView.dispose();
    this.threats.dispose();
    this.foot?.dispose();
    this.wards?.dispose();
    this.vfx.dispose();
    this.actors?.dispose();
    this.geometry.dispose();
    this.shadows.dispose();
    this.wall.dispose();
    this.audio?.dispose();
    this.scene.dispose();
    this.engine.dispose();
  }
}
