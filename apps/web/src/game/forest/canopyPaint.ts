import { hash2 } from "../noise";

type Brush = CanvasRenderingContext2D;

function glaze(n: number, warm = 0): string {
  const channel = (c: number) => Math.round(Math.max(0, Math.min(255, c)));
  return "rgb(" + channel(n + warm * 8) + "," + channel(n + 3) + "," + channel(n - warm * 18) + ")";
}

/** 一笔分成厚暗部、迎光面和局部掠光。阴面略偏青，叶尖偏金，整片冠层的色相仍由顶点决定。 */
function dab(g: Brush, x: number, y: number, angle: number, width: number, shape: number, light: number): void {
  g.save();
  g.translate(x, y);
  g.rotate(angle);
  g.scale(width, width * (shape === 1 ? .97 : shape === 2 ? .82 : .69));
  g.beginPath();
  g.moveTo(-.63, .12);
  g.quadraticCurveTo(-.57, -.38, -.15, -.44);
  g.quadraticCurveTo(.11, -.67, .47, -.49);
  if (shape === 3) {
    g.quadraticCurveTo(.68, -.51, .96, -.32);
    g.lineTo(.82, -.16);
    g.quadraticCurveTo(1.08, -.13, 1.16, .02);
    g.quadraticCurveTo(1.02, .31, .66, .33);
  } else {
    g.quadraticCurveTo(.73, -.61, .91, -.31);
    g.quadraticCurveTo(1.23, -.08, .91, .19);
    g.quadraticCurveTo(.85, .43, .54, .41);
  }
  g.quadraticCurveTo(.23, .67, -.11, .43);
  g.quadraticCurveTo(-.53, .45, -.63, .12);
  g.closePath();
  g.fillStyle = glaze(light * .77, -.64);
  g.fill();

  g.beginPath();
  g.moveTo(-.53, .04);
  g.quadraticCurveTo(-.39, -.32, -.04, -.34);
  g.quadraticCurveTo(.11, -.58, .49, -.42);
  g.quadraticCurveTo(.85, -.52, .98, -.12);
  g.quadraticCurveTo(.82, .11, .48, .065);
  g.quadraticCurveTo(.13, .24, -.53, .04);
  g.fillStyle = glaze(light, light > 217 ? .61 : .12);
  g.fill();
  if (light > 224) {
    g.beginPath();
    g.moveTo(.06, -.31);
    g.quadraticCurveTo(.35, -.59, .64, -.33);
    g.quadraticCurveTo(.45, -.39, .06, -.31);
    g.fillStyle = glaze(light + 22, .85);
    g.fill();
  }
  g.restore();
}

/** 迎光的树顶和两种侧面各自成片用笔。大块面保留阴影，少数叶组挑出嫩色。 */
export function paintFoliage(g: Brush, tile: number, size: number): void {
  const rnd = (i: number, k: number) => hash2(i, k, 8101 + tile * 113);
  g.save();
  g.scale(size / 256, size / 256);
  g.fillStyle = tile === 2 ? "#c8d1c2" : "#afbfbc";
  g.fillRect(0, 0, 256, 256);
  const clusters = tile === 3 ? 64 : 53;
  for (let i = 0; i < clusters; i++) {
    const angle = i * 2.39996 + tile + rnd(i, 1) * .66;
    const radius = Math.sqrt((clusters - i - .66) / clusters) * 163;
    const x = 128 + Math.cos(angle) * radius;
    const y = 128 + Math.sin(angle) * radius;
    const breadth = 16 + rnd(i, 2) * 13;
    const stroke = angle + (tile === 2 ? -.71 : .23) + .56 * Math.sin(i * 3.11);
    const tone = 177 + rnd(i, 3) * 59 + (tile === 2 ? 9 : 0) + (230 - x - y) * .066;
    for (let k = -1; k <= 1; k++) {
      const t = stroke + k * .83;
      const d = breadth * (k ? .6 : .95);
      dab(g, x + Math.cos(t) * d, y + Math.sin(t) * d, t,
        breadth * (.73 + .32 * rnd(i, k + 7)), tile, tone + k * 6);
    }
    if (rnd(i, 9) > .27) dab(g, x - 2, y - 5, stroke + .28, breadth * .66, tile, tone + 16);
    if (rnd(i, 11) > .76) {
      const t = stroke - .88;
      dab(g, x + 7 * Math.cos(t), y - 3 + 7 * Math.sin(t), t, breadth * .39, tile, 255);
    }
  }
  g.restore();
}

/** 外伸的短枝只用几簇圆钝的叶子遮住冠面轮廓。枝梢向外，根部埋入暗色冠腹。 */
export function paintShoot(g: Brush, tile: number): void {
  const cedar = tile === 6;
  const rnd = (i: number, k: number) => hash2(i, k, 8599 + tile * 13);
  const shape = cedar ? 3 : 1;
  // 共享的宽暗面将叶组接成一枝，远景缩小后不会剩下相互分离的细黑线。
  g.fillStyle = glaze(172, -.5);
  g.beginPath();
  g.moveTo(132, 237);
  g.quadraticCurveTo(117, 181, 61, 174);
  g.quadraticCurveTo(99, 155, 58, 93);
  g.quadraticCurveTo(111, 137, 133, 52);
  g.quadraticCurveTo(142, 115, 196, 100);
  g.quadraticCurveTo(173, 145, 207, 159);
  g.quadraticCurveTo(139, 165, 132, 237);
  g.fill();
  for (let i = 0; i < 4; i++) {
    const y = 187 - i * 36;
    const x = 126 + 13 * Math.sin(i * 1.52 + tile);
    for (const sign of [-1, 1]) {
      const w = 34 - 2.7 * i + rnd(i, sign + 4) * 8;
      const t = -.5 * Math.PI + sign * ((cedar ? 1.03 : .94) - .12 * i + .16 * rnd(i, sign + 9));
      const reach = (cedar ? 52 : 58) - 11 * i;
      const px = x + Math.cos(t) * reach, py = y + Math.sin(t) * reach;
      dab(g, px, py, t, w, shape, 179 + 12 * i + 19 * rnd(i, sign + 17));
      // 沿外缘补短而宽的叉叶，留出一片片透光的缺口，不画针状的单叶排线。
      dab(g, px + Math.cos(t) * w * .84, py + Math.sin(t) * w * .86, t - sign * .48,
        w * .67, shape, 211 + 9 * i + 12 * rnd(i, sign + 24));
      dab(g, px - Math.cos(t) * w * .39, py + w * .37, t + sign * .38,
        w * .69, shape, 193 + 14 * i);
    }
    dab(g, x, y - 9, -1.68 + .46 * rnd(i, 21), 39 - i * 1.7, shape, 209 + 10 * i);
  }
  dab(g, cedar ? 134 : 117, 43, cedar ? -1.33 : -1.94, 26, shape, 244);
  dab(g, cedar ? 115 : 136, 55, cedar ? -2.37 : -.96, 17, shape, 252);
  dab(g, cedar ? 95 : 81, 94, -2.28, 12, shape, 258);
}
