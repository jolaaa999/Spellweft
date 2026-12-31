/** 可见地形的预建范围。只延后首次造网格，逻辑区块、旧网格的破坏和逐出仍立即处理。 */
export class TerrainSight {
  private cellX = 0;
  private cellZ = 0;
  private aspect = 0;
  private duel = false;

  /** 返回是否需要复查等待中的区块。两台镜头都朝 +Z，按两个视锥的并集留出冲刺余量。 */
  update(x: number, z: number, aspect: number, duel: boolean): boolean {
    const changed = x !== this.cellX || z !== this.cellZ || aspect !== this.aspect || duel !== this.duel;
    this.cellX = x;
    this.cellZ = z;
    this.aspect = aspect;
    this.duel = duel;
    return changed;
  }

  includes(chunkX: number, chunkZ: number, span: number): boolean {
    // 0.9 rad 纵向视角下，近景镜头的上沿在前方约 34 格，拉远到最远时约 57 格。
    // 前后预留 10 格以上，包含边缘道具、冲刺、视角切换和取整。
    const front = this.duel ? 70 : 45;
    const z = chunkZ * span - this.cellZ;
    if (z > front || z + span < (this.duel ? -30 : -22)) return false;
    // 可见半宽 = 深度 × tan(fov/2) × 宽高比。以最远的地面角点计算，
    // 深度含斜俯视距离，Z 投影取两镜头较大者，另留首领偏心构图余量。
    const depth = (this.duel ? 29 : 20) + .83 * Math.max(0, Math.min(front, z + span));
    const width = depth * .49 * this.aspect + (this.duel ? 17 : 11);
    const x = chunkX * span - this.cellX;
    return x <= width && x + span >= -width;
  }
}
