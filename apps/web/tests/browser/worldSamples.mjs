// 由游戏页面执行。计时器在软件绘制和独显上的含义不同，按真实区块与帧的状态等待。
export function prefetchReady() {
  const g = window.__spellweft;
  const { world } = g.app;
  const p = g.state().player.position;
  const { chunkX, chunkZ } = world.chunkOf(p.x, p.z);
  const radius = world.residency.config.prefetchRadius;
  for (let dx = -radius; dx <= radius; dx++) {
    for (let dz = -radius; dz <= radius; dz++) {
      const x = chunkX + dx, z = chunkZ + dz;
      if (Math.hypot(dx, dz) <= radius && world.isInsideWorld(x, z) && !world.grid.getChunk(x, z)) return false;
    }
  }
  return world.residency.stats().pendingEvictions === 0;
}

// 确认同一批被逐出区块的网格和装饰都被释放。暂停预取，避免下一帧合法回填了同坐标。
export async function sampleEviction() {
  const g = window.__spellweft, { world, terrainView, props } = g.app;
  const r = world.residency;
  if (r.paused || !g.saves.frozen()) throw Error('采样前需停住战斗并让前一次保存结束');
  const player = g.state().player.position;
  const center = world.chunkOf(player.x, player.z);
  r.pause();
  try {
    const rows = [];
    world.grid.forEachChunk(({ chunkX, chunkZ }) => {
      if (r.isProtected(chunkX, chunkZ)) return;
      const key = chunkX + ',' + chunkZ;
      const entry = terrainView.chunkMeshes.get(key);
      const meshes = [...Object.values(entry ?? {}), ...(props?.details.get(key) ?? [])]
        .filter(mesh => typeof mesh?.isDisposed === 'function');
      rows.push({ key, chunkX, chunkZ, meshes, sprites: [...(props?.byChunk.get(key) ?? [])],
        distance: Math.hypot(center.chunkX - chunkX, center.chunkZ - chunkZ) });
    });
    rows.sort((a, b) => b.distance - a.distance || a.chunkX - b.chunkX || a.chunkZ - b.chunkZ);
    // 最远几块通常只做预取，未给它们分配植被。必须让逐出样本覆盖实际显示过的区块。
    const visible = rows.findIndex(row => row.sprites.length > 0);
    const forced = await g.saves.forceEvict(Math.max(6, visible + 2));
    const gone = rows.filter(row => world.grid.getChunkResidency(row.chunkX, row.chunkZ) === 'evicted');
    const nextFrame = () => new Promise(resolve => requestAnimationFrame(resolve));
    await nextFrame();
    await nextFrame();
    const end = performance.now() + 38000;
    while (terrainView.stats.pending || terrainView.stats.microPending) {
      if (performance.now() > end) throw Error('逐出后共边重建没有完成');
      await nextFrame();
    }
    const live = new Set((g.scene.spriteManagers ?? []).flatMap(manager => manager.sprites ?? []));
    const leaked = gone.filter(({ key, meshes, sprites }) => terrainView.chunkMeshes.has(key) ||
      terrainView.queued.has(key) || props?.byChunk.has(key) || props?.details.has(key) ||
      props?.layouts.has(key) || props?.retry.has(key) || meshes.some(m => !m.isDisposed()) ||
      sprites.some(sp => live.has(sp) || props?.fadeTargets.has(sp)));
    return { forced, gone: gone.map(row => row.key), leaked: leaked.map(row => row.key),
      releasedMeshes: gone.reduce((n, row) => n + row.meshes.length, 0),
      releasedProps: gone.reduce((n, row) => n + row.sprites.length, 0) };
  } catch (error) {
    r.resume();
    throw error;
  }
}
