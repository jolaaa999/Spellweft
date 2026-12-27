import { gold, iron, slate, type Form, type P } from "../landmarks/realmForm";
import type { Builder } from "../landmarks/realmScenery";
import { hash2, valueNoise } from "../noise";
import { amber, amethyst, aquamarine, coral, copper, juniper, lagoon, lilac, lime,
  pearl, porcelain, shale, snow, tarnish } from "./brush";

/** 贴地的小组景，墙在局部 +Z。根和碎石下半部埋入地面，不用直立贴片模拟体积。 */
function tessera(m: Form): void {
  m.spin([.063, 0, -.012], [[-.072, .207, slate], [.023, .215, slate], [.067, .177, porcelain]],
    6, .113, .67, .339);
  m.panel(tarnish, [[-.073, .071, -.018], [.047, .071, .072], [.183, .071, -.006], [.05, .071, -.093]],
    [.87, .92, 1.06, 1], [0, 1, 0]);
  m.stroke([[-.066, .075, -.015], [.051, .075, .043], [.172, .075, -.012]], [.001, 0, .018], gold, [0, 1, 0]);
  m.spin([-.217, 0, -.09], [[-.041, .094, slate], [.059, .082, porcelain]], 5, .203, .796);
  m.blade([-.133, .004, .019], 2.88, .167, .13, .063, juniper, m.edition ? lime : juniper);
}

function ore(m: Form): void {
  m.spin([.061, 0, .014], [[-.062, .207, iron], [.088, .17, shale]], 5, .18, .636);
  m.shard([.028, -.041, .013], [-.228, .168, -.099], .083, copper, 3);
  m.shard([-.101, -.064, -.117], [-.064, .113, -.176], .068, m.edition ? amber : copper, 3);
  m.spin([.241, 0, -.14], [[-.051, .071, iron], [.048, .051, copper]], 4, .126);
}

function sorrel(m: Form): void {
  const root: P = [-.063, -.023, .031];
  for (let i = 0; i < 5; i++) {
    m.blade(root, 3.037 + i * .803, .233 + .094 * m.noise(i),
      .074 + .09 * m.noise(i + 5), .093, juniper, i % 2 ? juniper : lime, .287);
  }
  m.spin([.169, 0, -.076], [[-.022, .044, juniper], [.113, .062, lime], [.131, .032, amber]], 5);
}

function shelves(m: Form): void {
  for (let i = -1; i <= 1; i++) {
    const z = i ? -.079 : .009, h = i ? .08 : .15, w = i ? .105 : .144;
    m.spin([i * .193, 0, z], [[-.053, w * .38, juniper], [h * .54, w * .55, lagoon],
      [h * .8, w, m.edition ? pearl : coral], [h, w * .79, lilac]], 5, .103, .814);
  }
}

function crust(m: Form): void {
  m.spin([.014, 0, -.028], [[-.063, .283, aquamarine], [.073, .254, snow], [.134, .162, snow]],
    6, .122, .503);
  for (const side of [-1, 1]) {
    m.shard([.093 * side, -.038, -.055], [.299 * side, .165, -.137], .066, m.edition ? snow : aquamarine, 3);
  }
}

function dulse(m: Form): void {
  const root: P = [.026, -.031, .046];
  for (let i = 0; i < 4; i++) {
    m.blade(root, 3.38 + i * .86, .268 + .054 * m.noise(7 + i), .132 + .066 * m.noise(i),
      .073, amethyst, i % 2 ? lilac : coral, .71);
  }
  m.spin([-.145, 0, -.089], [[-.03, .069, amethyst], [.086, .073, lilac], [.111, .044, pearl]], 5);
}

const banks = new Map<string, Builder>([
  ["ruins", tessera], ["mine", ore], ["forest", sorrel], ["fungal", shelves], ["ice", crust], ["abyss", dulse],
]);

/**
 * 从真实邻墙法线向通行面展开。两面对墙时朝向抵消，缩在格子中部。
 * 低频湿度决定小簇出现的地段，单点沿墙切向错开。
 */
export function bankAt(biome: string, x: number, z: number, wallX: number, wallZ: number) {
  const build = banks.get(biome);
  if (!build || valueNoise(x * .22, z * .22, 68467) < .321) return;
  const aligned = wallX !== 0 || wallZ !== 0;
  const corner = wallX !== 0 && wallZ !== 0;
  const skew = hash2(x, z, 68471) - .5;
  const a = aligned ? Math.atan2(wallX, wallZ) : skew * Math.PI * 2;
  const nx = Math.sin(a), nz = Math.cos(a);
  const depth = !aligned ? 0 : corner ? .208 : .286;
  const shift = skew * (corner ? .061 : .183);
  const scale = (corner ? .66 : .77) + .137 * hash2(x, z, 68473);
  return {
    build, scale, yaw: a + .282 * skew,
    x: x + nx * depth + nz * shift, z: z + nz * depth - nx * shift,
  };
}
