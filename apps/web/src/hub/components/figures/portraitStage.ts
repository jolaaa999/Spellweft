import { Camera, Color4, Engine, FreeCamera, Scene, Vector3, VertexBuffer } from "../../../render/runtime";
import { Workshop, type Puppet } from "../../../game/visual/folio/workshop";
import type { Motion } from "../../../game/visual/folio/sculpt";
import { eliteBiome, eliteInfo } from "../../../game/expedition/elites";
import { makePlinth } from "./plinth";

const clamp = (v: number) => Math.max(0, Math.min(1, v));
const ease = (v: number) => { const t = clamp(v); return t * t * (3 - 2 * t); };
const hero = (id: string) => id.startsWith("character.");

const stains: Record<string, string> = {
  "character.emberwright": "#af83ff", "character.frostbell": "#61e1ff", "character.stormcaller": "#ffb442",
  "enemy.slime": "#b6ef69", "enemy.chaser": "#ff965d", "enemy.archer": "#f1c275",
  "enemy.hexer": "#ac8cfc", "enemy.mage": "#66dfff", "enemy.crystal_brute": "#a697ff",
  "enemy.fungal_queen": "#ff8dda",
};

function resting(): Motion {
  return { time: .43, dt: 0, stride: 0, move: 0, cast: 0, special: 0, hurt: 0,
    dash: 0, attack: 0, windup: 0, fall: 0, victory: 0, steer: 0 };
}

/** Use the same motion channels as the combat puppets, without starting a
 * simulation, creating projectiles or consuming live combat events. */
function perform(m: Motion, id: string, at: number) {
  const draw = ease(at / .55) * (1 - ease((at - .62) / .23));
  const strike = ease((at - .61) / .24) * (1 - ease((at - 1.05) / .57));
  if (hero(id)) {
    m.special = draw;
    m.cast = strike;
  } else {
    m.windup = draw;
    m.attack = strike;
    const biome = eliteBiome(id);
    if (biome) m.attackKind = eliteInfo(biome).tactics[0].kind;
    if (id === "enemy.slime" || id === "enemy.chaser" || m.attackKind === "rush") {
      m.dash = .68 * strike;
      m.move = .6 * strike;
      m.stride = (at - .61) * 6.4;
    }
  }
}

interface Framing {
  radius: number; width: number; height: number; centre: number; tilt: number;
}

/** A joint can carry the crown, arrow or staff far outside the rest mesh.
 * Project its posed vertices onto the full orbit once per model, so turning
 * around or playing the attack never pumps the zoom. */
function measure(shop: Workshop, actor: Puppet, id: string): Framing {
  const positions = actor.mesh.getVerticesData(VertexBuffer.PositionKind);
  const weights = actor.mesh.getVerticesData("hinge");
  if (!positions || !weights) throw new Error("造型缺少关节数据");
  const squat = id === "enemy.chaser" || id === "enemy.slime" || id === "enemy.elite_mine" || id === "enemy.elite_abyss";
  const tilt = squat ? .479 : hero(id) ? .368 : .333;
  const cos = Math.cos(tilt), sin = Math.sin(tilt);
  let reach = 0, highest = 0, lowest = 0, restingSpan = 0;
  for (const at of [2, .34, .596, .744, .912]) {
    const sample = resting();
    perform(sample, id, at);
    shop.move(actor, sample);
    const bones = actor.rig.data;
    for (let i = 0; i < positions.length; i += 3) {
      const b = 16 * weights[i], x = positions[i], y = positions[i + 1], z = positions[i + 2];
      const px = x * bones[b] + y * bones[b + 4] + z * bones[b + 8] + bones[b + 12];
      const py = x * bones[b + 1] + y * bones[b + 5] + z * bones[b + 9] + bones[b + 13];
      const pz = x * bones[b + 2] + y * bones[b + 6] + z * bones[b + 10] + bones[b + 14];
      const r = Math.sqrt(px * px + pz * pz);
      reach = Math.max(reach, r);
      highest = Math.max(highest, py * cos + r * sin);
      lowest = Math.min(lowest, py * cos - r * sin);
    }
    if (at === 2) restingSpan = reach;
  }
  const radius = Math.max(restingSpan * (squat ? .99 : .85), .375 * highest);
  lowest = Math.min(lowest, -radius * (sin + .14));
  return { radius, width: 2.15 * Math.max(reach, radius), height: 1.105 * (highest - lowest),
    centre: .5 * (highest + lowest) / cos, tilt };
}

export interface FigureStage {
  show(id: string, turn: number): void;
  turn(radians: number): void;
  pose(held: boolean): void;
  dispose(): void;
}

// Only the foreground portrait owns a viewer. The game may separately have a
// suspended engine; the viewer never borrows, resumes or disposes that engine.
let occupied = false;

export function mountFigure(
  canvas: HTMLCanvasElement, reduced: boolean,
  presented: (id: string) => void, failed: () => void,
): FigureStage {
  if (occupied) throw new Error("造型展台已占用");
  const options: WebGLContextAttributes = {
    alpha: true, antialias: true, stencil: false, powerPreference: "low-power", preserveDrawingBuffer: true,
  };
  const gl = canvas.getContext("webgl2", options) ?? canvas.getContext("webgl", options);
  if (!gl) throw new Error("无法创建造型画布");
  let device: Engine | undefined, owner: Scene | undefined, workshop: Workshop | undefined;
  let frames = 0, dead = false;
  let resizer: ResizeObserver | undefined;
  function dispose() {
    if (dead) return;
    dead = true;
    occupied = false;
    if (frames) cancelAnimationFrame(frames);
    resizer?.disconnect();
    window.removeEventListener("resize", resize);
    canvas.removeEventListener("webglcontextlost", fail);
    try {
      workshop?.dispose();
    } finally {
      try {
        owner?.dispose();
      } finally {
        if (device) device.dispose();
        else gl?.getExtension("WEBGL_lose_context")?.loseContext();
      }
    }
  }
  function fail() {
    if (dead) return;
    try { dispose(); } finally { failed(); }
  }

  let needsSize = true;
  let queue = () => {};
  function resize() {
    needsSize = true;
    queue();
  }
  try {
    occupied = true;
    const engine = device = new Engine(gl, true, {
      ...options, audioEngine: false, doNotHandleContextLost: true, loseContextOnDispose: true,
    });
    const scene = owner = new Scene(engine);
    scene.clearColor = new Color4(0, 0, 0, 0);
    scene.skipPointerMovePicking = true;
    const lens = new FreeCamera("figure.lens", new Vector3(0, 3, 8), scene);
    lens.mode = Camera.ORTHOGRAPHIC_CAMERA;
    lens.minZ = .2;
    lens.maxZ = 30;
    scene.activeCamera = lens;
    const shop = workshop = new Workshop(scene);
    const plinth = makePlinth(scene);
    const measurements = new Map<string, Framing>();
    let model: Puppet | undefined, current = "", painted = false;
    let framing: Framing, turn = 0, action = 2, last = 0, started = 0;
    let motion = resting(), dirty = true;

    function size() {
      const w = canvas.clientWidth, h = canvas.clientHeight;
      if (!w || !h) return false;
      const pixel = Math.min(window.devicePixelRatio || 1, 2, 920 / Math.max(w, h));
      engine.setSize(Math.round(w * pixel), Math.round(h * pixel));
      const aspect = w / h;
      const half = Math.max(framing.height, framing.width / aspect) / 2;
      lens.orthoTop = half;
      lens.orthoBottom = -half;
      lens.orthoRight = half * aspect;
      lens.orthoLeft = -half * aspect;
      lens.position.set(0, framing.centre + 8 * Math.sin(framing.tilt), 8 * Math.cos(framing.tilt));
      lens.setTarget(new Vector3(0, framing.centre, 0));
      needsSize = false;
      return true;
    }

    function frame(now: number) {
      frames = 0;
      if (dead || !model) return;
      try {
        if (needsSize && !size()) return;
        if (!dirty && painted && action > 1.62 && now - last < 31) {
          queue();
          return;
        }
        const elapsed = reduced || !last ? 0 : Math.min(.057, (now - last) / 1000);
        last = now;
        motion.dt = elapsed;
        motion.time += elapsed;
        if (action < 2 && painted) action = Math.min(2, action + elapsed);
        perform(motion, current, action);
        model.mesh.rotation.y = turn;
        const intensity = Math.max(motion.cast, .72 * motion.special, motion.windup, motion.attack);
        model.light.set([.77 + .13 * intensity, .86 + .07 * intensity, 1.22, .83 + .11 * intensity]);
        shop.move(model, motion);
        const pin = hero(current) ? shop.pin(model, "tip")
          : intensity > .01 ? shop.pin(model, "muzzle") : undefined;
        plinth.draw(turn, pin, framing.radius, intensity, motion.time);
        const before = shop.draws;
        engine.beginFrame();
        try { scene.render(); } finally { engine.endFrame(); }
        if (!shop.ready || plinth.failed) {
          fail();
          return;
        }
        if (!painted) {
          if (shop.draws > before && scene.isReady()) {
            painted = true;
            presented(current);
          } else if (performance.now() - started > 6000) {
            fail();
            return;
          }
        }
        dirty = false;
        if (!reduced || !painted) queue();
      } catch {
        fail();
      }
    }
    queue = () => {
      if (!dead && !frames) frames = requestAnimationFrame(frame);
    };
    if (typeof ResizeObserver !== "undefined") {
      resizer = new ResizeObserver(resize);
      resizer.observe(canvas);
    }
    window.addEventListener("resize", resize);
    canvas.addEventListener("webglcontextlost", fail);
    return {
      show(id, angle) {
        if (dead) return;
        if (model) shop.release(current, model);
        model = shop.join(id, "figure." + id);
        current = id;
        motion = resting();
        action = 2;
        turn = angle;
        framing = measurements.get(id) ?? measure(shop, model, id);
        measurements.set(id, framing);
        const biome = eliteBiome(id);
        plinth.configure(framing.radius, biome ? eliteInfo(biome).color : stains[id] ?? "#97d6e3");
        painted = false;
        dirty = true;
        last = 0;
        started = performance.now();
        resize();
      },
      turn(angle) {
        turn = angle;
        dirty = true;
        queue();
      },
      pose(held) {
        action = reduced ? held ? hero(current) ? .94 : .6 : 2 : 0;
        dirty = true;
        queue();
      },
      dispose,
    };
  } catch (error) {
    dispose();
    throw error;
  }
}
