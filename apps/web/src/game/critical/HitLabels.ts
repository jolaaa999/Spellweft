import { Matrix, Vector3, Viewport, type Camera } from "@babylonjs/core";
import type { CombatEvent } from "@spellweft/combat-core";
import type { HudCriticalLabel } from "../../ui/hud";
import { playerAnchor } from "../cameraRig";
import { belowHeader, type HeaderZone } from "./header";

type Point = { x: number; y: number; z: number };
type Hit = Omit<HudCriticalLabel, "x" | "y"> & {
  target: number | null;
  at: Vector3;
  fresh: boolean;
  lane: number;
  lift: number;
};
type Warning = { at: Vector3; ends: Vector3[]; beam: boolean; critical: boolean; remaining: number };
type Box = { x: number; y: number; half: number; rise: number; ray?: { dx: number; dy: number } };

const MAX_HITS = 12;
const MAX_WARNINGS = 24;
const MERGE_SECONDS = .23;
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));

function overlaps(b: Box, x: number, y: number, half: number, rise: number): boolean {
  if (Math.abs(x - b.x) >= half + b.half || Math.abs(y - b.y) >= rise + b.rise) return false;
  if (!b.ray) return true;
  // Also separate along the beam normal. A diagonal shot does not block its
  // entire screen-aligned bounding box.
  const { dx, dy } = b.ray;
  return Math.abs((x - b.x) * dy - (y - b.y) * dx) <= (half + 12) * Math.abs(dy) + (rise + 12) * Math.abs(dx);
}

/** Only resolved critical damage produces numbers. Windups reserve space, never damage. */
export class HitLabels {
  private sequence = 0;
  private slow = 0;
  private readonly hits: Hit[] = [];
  private readonly warnings = new Map<number, Warning>();
  private readonly motion = typeof window === "undefined" ? undefined : window.matchMedia?.("(prefers-reduced-motion: reduce)");
  private readonly transform = new Matrix();
  private readonly viewport = new Viewport(0, 0, 1, 1);
  private readonly player = new Vector3();
  private readonly projected = new Vector3();
  private readonly edge = new Vector3();

  reset(): void {
    this.hits.length = 0;
    this.warnings.clear();
    this.slow = 0;
    this.player.setAll(0);
  }

  consume(events: readonly CombatEvent[], player: Point): void {
    this.player.set(player.x, player.y + 1.05, player.z);
    for (const event of events) {
      if (event.type === "enemy-telegraph") {
        this.reserve(event);
        continue;
      }
      if (event.type === "enemy-died" || event.type === "enemy-fired" ||
          event.type === "enemy-aoe" || event.type === "enemy-attack-missed") {
        this.warnings.delete(event.enemyId);
        continue;
      }
      if (event.type === "player-hit" && event.sourceKind === "melee") this.warnings.delete(event.sourceId);
      if (event.type !== "projectile-hit" && event.type !== "player-hit") continue;
      if (event.critical !== true || !Number.isFinite(event.damage) || event.damage <= 0) continue;

      const target = event.type === "player-hit" ? null : event.enemyId;
      const incoming = target === null;
      // A projectile may touch a large target far from its centre. Use the
      // victim's position at impact when available, retaining legacy events.
      const at = event.type === "player-hit" ? event.position ?? player : event.targetPosition ?? event.position;
      if (!Number.isFinite(at.x + at.y + at.z)) continue;
      // One short, non-renewing window per victim. Never sum different victims
      // or mix an enemy's outgoing shot with the hit that killed it.
      const recent = this.hits.find(hit => hit.fresh && hit.target === target);
      if (recent) {
        recent.damage += event.damage;
        recent.count++;
        continue;
      }
      if (this.hits.length >= MAX_HITS) {
        let spare = this.hits.findIndex(hit => !hit.incoming && (hit.lane < 0 || hit.age >= .22));
        if (spare < 0 && incoming) spare = this.hits.findIndex(hit => !hit.incoming);
        if (spare < 0 && !incoming) continue;
        this.hits.splice(Math.max(0, spare), 1);
      }
      this.hits.push({
        key: ++this.sequence, target, incoming, damage: event.damage, count: 1,
        at: new Vector3(at.x, at.y, at.z), age: 0, lifetime: incoming ? .86 : .49, fresh: true, lane: -1, lift: 0,
      });
    }
  }

  private reserve(event: Extract<CombatEvent, { type: "enemy-telegraph" }>): void {
    if (!event.shape || !(event.duration > 0) || !(event.radius > 0)) return;
    this.warnings.delete(event.enemyId);
    const critical = event.critical === true;
    if (this.warnings.size >= MAX_WARNINGS) {
      const ordinary = [...this.warnings].find(([, w]) => !w.critical);
      if (!ordinary && !critical) return;
      this.warnings.delete(ordinary?.[0] ?? this.warnings.keys().next().value!);
    }
    const beam = event.shape === "line" || event.shape === "fan";
    const at = new Vector3(event.position.x, .09, event.position.z);
    const ends: Vector3[] = [];
    if (beam) {
      at.set(event.originX ?? at.x, .09, event.originZ ?? at.z);
      const dx = event.aimX ?? 0, dz = event.aimZ ?? 0;
      const heading = Math.hypot(dx, dz) > .0001 ? Math.atan2(dz, dx) : Math.PI / 2;
      // Sample real outer and middle rays, never all 256 projectiles or a
      // fictitious centre line between a pair of shots.
      const count = event.shape === "fan" ? clamp(event.count ?? 7, 1, 256) : 1;
      const samples = Math.min(3, count);
      for (let i = 0; i < samples; i++) {
        const index = samples > 1 ? Math.round(i * (count - 1) / (samples - 1)) : 0;
        const angle = heading + (count > 1 ? (index / (count - 1) - .5) * (event.spread ?? Math.PI * .4) : 0);
        ends.push(new Vector3(at.x + Math.cos(angle) * event.radius, at.y, at.z + Math.sin(angle) * event.radius));
      }
    } else ends.push(new Vector3(at.x + event.radius, at.y, at.z));
    this.warnings.set(event.enemyId, { at, ends, beam, critical, remaining: event.duration });
  }

  private project(point: Vector3, result: Vector3): boolean {
    Vector3.ProjectToRef(point, Matrix.IdentityReadOnly, this.transform, this.viewport, result);
    return result.z >= 0 && result.z <= 1 && Number.isFinite(result.x + result.y);
  }

  private warningBounds(): Box[] {
    const boxes: Box[] = [];
    const a = this.projected, b = this.edge;
    for (const warning of this.warnings.values()) {
      if (!this.project(warning.at, a)) continue;
      for (const end of warning.ends) {
        if (!this.project(end, b)) continue;
        const dx = Math.abs(b.x - a.x), dy = Math.abs(b.y - a.y);
        boxes.push(warning.beam
          ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, half: dx / 2 + 12, rise: dy / 2 + 12,
              ray: { dx: b.x - a.x, dy: b.y - a.y } }
          : { x: a.x, y: a.y, half: dx + 6, rise: dx * .85 + 6 });
      }
    }
    return boxes;
  }

  frame(camera: Camera, dt: number, width: number, height: number,
      headers?: readonly HeaderZone[]): HudCriticalLabel[] {
    const elapsed = Number.isFinite(dt) && dt > 0 ? dt : 0;
    this.slow = elapsed >= .05 ? .48 : Math.max(0, this.slow - elapsed);
    const quiet = this.motion?.matches || this.slow > 0;
    const speed = quiet ? 0 : this.hits.length > 6 ? 14 : 30;
    // GameApp advances at most five fixed simulation steps per render. A
    // one-second stall can retire old numbers but not skip an entire windup.
    const windupStep = Math.min(elapsed, 5 / 60);
    for (const [id, warning] of this.warnings) {
      if ((warning.remaining -= windupStep) <= 0) this.warnings.delete(id);
    }
    for (let i = this.hits.length - 1; i >= 0; i--) {
      const hit = this.hits[i];
      if (hit.fresh) {
        // Age the earlier hit across the actual inter-frame gap before
        // merging. A new hit must not disappear with an expired label.
        const prior = this.hits.find(h => !h.fresh && h.target === hit.target && h.age + elapsed < MERGE_SECONDS);
        if (prior) {
          prior.damage += hit.damage;
          prior.count += hit.count;
          this.hits.splice(i, 1);
          continue;
        }
      }
      // A dropped frame expires old ink in one step. A hit only just drained
      // from combat must still get a readable first frame.
      const step = hit.fresh ? Math.min(.04, elapsed) : elapsed;
      hit.age += step;
      hit.lift += step * speed / hit.lifetime;
      hit.fresh = false;
      if (hit.age >= hit.lifetime) this.hits.splice(i, 1);
    }
    const shown: HudCriticalLabel[] = [];
    if (!this.hits.length || !(width >= 160 && height >= 160) || !Number.isFinite(width + height)) return shown;

    // Called before scene.render(). Babylon's cached scene transform may still
    // represent the previous camera. Use this frame's matrices and CSS pixels.
    camera.getViewMatrix().multiplyToRef(camera.getProjectionMatrix(), this.transform);
    camera.viewport.toGlobalToRef(width, height, this.viewport);
    const warnings = this.warningBounds();
    const occupied: Box[] = [];
    const hero = playerAnchor(camera) ?? this.player;
    const p = this.projected;
    let unit = height * .065;
    if (this.project(hero, p)) {
      this.edge.set(hero.x + 1, hero.y, hero.z);
      if (this.project(this.edge, this.edge)) unit = Math.abs(this.edge.x - p.x);
      occupied.push({ x: p.x, y: p.y, half: Math.max(30, unit), rise: Math.max(34, unit * 1.54) });
    }

    const tight = width < 720 || height < 490;
    const limit = tight || quiet ? 2 : 3;
    const row = tight ? 36 : 43;
    const top = Math.min(height * .22, 116), bottom = height - Math.min(height * .22, 105);
    // On short landscape windows Hud.vue moves objectives to the left.
    const mapDepth = height <= 478 && width > 560 ? 157 : Math.min(375, height * .53);
    // Incoming takes precedence, then keep earlier labels in their existing
    // lanes. Choosing a new lane every tick causes flicker as neighbours fade.
    for (const incoming of [true, false]) {
      for (const hit of this.hits) {
        if (shown.length >= limit) return shown;
        if (hit.incoming !== incoming || !this.project(hit.at, p)) continue;
        if (p.x < 0 || p.y < 0 || p.x > width || p.y > height) continue;
        const digits = String(Math.round(hit.damage)).length;
        const half = (incoming ? 71 : 26) + (hit.count > 1 ? 12 : 0) + 7 * Math.max(3, digits);
        if (width < 2 * half + 8) continue;
        const base = p.y - Math.max(row, unit * (incoming ? 2.6 : 1.24)) - hit.lift;
        let best = Infinity, lane = -1, x = 0, y = 0;
        for (let i = 0; i < 7; i++) {
          const dir = i < 3 ? 0 : (i % 2 ? -1 : 1);
          const cx = clamp(p.x + dir * (half + unit + 7), half + 4, width - half - 4);
          const natural = clamp(base + (i < 3 ? -i : i < 5 ? 0 : 1) * row, top, bottom);
          const cy = headers?.length ? belowHeader(headers, cx, natural, half, row / 2) : natural;
          if (cy > bottom || (!incoming && cy - natural > 2.25 * row)) continue;
          if (occupied.some(b => overlaps(b, cx, cy, half, row / 2))) continue;
          const danger = warnings.some(b => overlaps(b, cx, cy, half, row / 2));
          if (danger && !incoming) continue;
          const nearMap = cx + half > width - Math.min(width * .42, 190) && cy > height - mapDepth;
          const score = (danger ? 20 : 0) + (nearMap ? 8 : 0) + (i === hit.lane ? -1 : i) + (cy - natural) / row;
          if (score >= best) continue;
          best = score;
          lane = i;
          x = cx;
          y = cy;
        }
        if (lane < 0) continue;
        hit.lane = lane;
        occupied.push({ x, y, half, rise: row / 2 });
        shown.push({ key: hit.key, incoming, x, y, damage: hit.damage, count: hit.count, age: hit.age, lifetime: hit.lifetime });
      }
    }
    return shown;
  }
}
