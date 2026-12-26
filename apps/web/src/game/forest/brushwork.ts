import { hash2 } from "../noise";

type Brush = CanvasRenderingContext2D;
const tau = Math.PI * 2;

/** 图案在 UV 边界两侧做同样的笔触，近景也没有一格格的卷绕断口。 */
function stamp(g: Brush, x: number, z: number, r: number, paint: (x: number, z: number) => void): void {
  const { width, height } = g.canvas;
  const dx = x < r ? width : x > width - r ? -width : 0;
  const dz = z < r ? height : z > height - r ? -height : 0;
  paint(x, z);
  if (dx) paint(x + dx, z);
  if (dz) paint(x, z + dz);
  if (dx && dz) paint(x + dx, z + dz);
}

function slash(g: Brush, x: number, z: number, dx: number, dz: number, w: number): void {
  g.moveTo(x, z);
  g.quadraticCurveTo(x + dx * 0.49 - dz * w, z + dz * 0.49 + dx * w, x + dx, z + dz);
  g.quadraticCurveTo(x + dx * 0.72 + dz * w * 0.69, z + dz * 0.72 - dx * w * 0.69, x, z);
}

/** 林隙的片光与暗叶。斜向画出照亮的草尖，几簇之间保留大块静色给飞弹。 */
export function woodlandBrush(g: Brush): void {
  g.save();
  for (let i = 0; i < 83; i++) {
    const h = (k: number) => hash2(i, k, 5107);
    const x = h(1) * g.canvas.width, z = h(2) * g.canvas.height;
    const wide = h(3) > 0.53;
    const r = wide ? 39 + 66 * h(4) : 18 + h(4) * 33;
    const light = h(5) > 0.54;
    const angle = -0.69 + h(6) * 0.24;
    const color = light ? "215,226,121" : "5,37,59";
    stamp(g, x, z, r + 28, (px, pz) => {
      g.save();
      g.translate(px, pz);
      g.rotate(angle);
      g.scale(1, 0.46 + h(7) * 0.28);
      const patch = g.createRadialGradient(0, 0, 0, 0, 0, r);
      patch.addColorStop(0, "rgba(" + color + ",0.45)");
      patch.addColorStop(0.64, "rgba(" + color + ",0.27)");
      patch.addColorStop(1, "rgba(" + color + ",0)");
      g.fillStyle = patch;
      g.globalAlpha = light ? 0.84 : 0.68;
      g.fillRect(-r, -r, 2 * r, 2 * r);
      for (let n = 0; n < 2; n++) {
        g.globalAlpha = n ? 0.27 : 0.13;
        g.fillStyle = "rgb(" + color + ")";
        g.beginPath();
        for (let k = n; k < 29; k += 2) {
          const d = Math.sqrt(h(10 + k)) * r * 0.86;
          const a = h(40 + k) * tau;
          const len = 7 + h(70 + k) * (wide ? 19 : 11);
          const v = h(100 + k) - 0.51;
          slash(g, d * Math.cos(a), d * Math.sin(a), len, v * len, 0.39);
        }
        g.fill();
      }
      g.restore();
    });
  }
  // 冷色草窝的暗边和每片草尖共享方向。切换两套颜色，让重复纹理被光影切开。
  for (let i = 0; i < 490; i++) {
    const x = hash2(i, 0, 5113) * g.canvas.width, z = hash2(i, 1, 5113) * g.canvas.height;
    const a = hash2(i, 2, 5113) * 1.29 - 1.87;
    const size = 5 + hash2(i, 3, 5113) * 12;
    stamp(g, x, z, 26, (px, pz) => {
      for (let n = 0; n < 2; n++) {
        g.fillStyle = n === 0 ? "#102f35" : i % 3 ? "#aeba5b" : "#72aa78";
        g.globalAlpha = n === 0 ? 0.54 : 0.71;
        g.beginPath();
        for (let k = -2; k <= 2; k++) {
          const dir = a + k * 0.53, r = (0.53 + hash2(i, k, 5119) * 0.5) * size;
          slash(g, px + k * 1.44, pz + (n ? 0 : 1.7), Math.cos(dir) * r, Math.sin(dir) * r, k % 2 ? 0.36 : 0.23);
        }
        g.fill();
      }
    });
  }
  g.restore();
}

/** 泥土里压着一层风化片岩。石屑由暗底、平面和一道窄亮边构成。 */
export function paintDust(g: Brush): void {
  const { width, height } = g.canvas;
  g.save();
  g.fillStyle = "#8e6749";
  g.fillRect(0, 0, width, height);
  const soil = ["#d6934a", "#bc9a63", "#593935", "#644838", "#c29266"];
  for (let i = 0; i < 2800; i++) {
    const x = hash2(i, 1, 5147) * width, z = hash2(i, 2, 5147) * height;
    const size = (i < 210 ? 66 : i < 1200 ? 28 : 9) * (0.38 + hash2(i, 3, 5147));
    const angle = hash2(i, 4, 5147) * 0.93 - 0.39;
    const r = size * (0.24 + hash2(i, 5, 5147) * 0.29);
    g.fillStyle = soil[i % soil.length];
    g.globalAlpha = i < 210 ? 0.18 : i < 1200 ? 0.13 : 0.27;
    stamp(g, x, z, size, (px, pz) => {
      g.beginPath();
      g.ellipse(px, pz, size, r, angle, 0, tau);
      g.fill();
    });
  }
  for (let i = 0; i < 180; i++) {
    const h = (k: number) => hash2(i, k, 5153);
    stamp(g, h(1) * width, h(2) * height, 65, (x, z) => {
      const large = i % 4 === 1;
      for (let j = 0; j < 7; j++) {
        const a = h(4 + j) * tau, r = h(12 + j) * 48;
        const px = x + r * Math.cos(a), pz = z + r * Math.sin(a) * 0.78;
        const w = (large && j <= 1 ? 9.3 : 4.7) * (0.44 + h(20 + j));
        const d = w * (0.29 + h(28 + j) * 0.41);
        for (let n = 0; n < 2; n++) {
          const u = px + n * 0.83, v = pz - n * 1.8;
          g.globalAlpha = n ? 0.84 : 0.62;
          g.fillStyle = n ? (j % 3 ? "#c6874e" : "#b6976e") : "#442f2d";
          g.beginPath();
          g.moveTo(u - 0.85 * w, v + 0.24 * d);
          g.lineTo(u - 0.49 * w, v - 0.88 * d);
          g.lineTo(u + 0.62 * w, v - d);
          g.lineTo(u + w, v + d * 0.13);
          g.lineTo(u + w * 0.33, v + d * 0.76);
          g.lineTo(u - w * 0.42, v + d * 0.98);
          g.fill();
        }
        if (w > 4.4) {
          g.globalAlpha = 0.71;
          g.fillStyle = "#e7be80";
          g.beginPath();
          g.moveTo(px - w * 0.42, pz - d);
          g.lineTo(px + w * 0.68, pz - d - 1.6);
          g.lineTo(px + w * 0.43, pz - 0.55 * d);
          g.fill();
        }
      }
    });
  }
  g.restore();
}
