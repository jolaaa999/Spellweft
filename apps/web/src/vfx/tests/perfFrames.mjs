/** 只有实际渲染器中连续达到目标负载，才结束创建阶段。 */
function loaded(frame, count) {
  return frame.projectiles === count && frame.bundles === count && frame.moving === true
    && Number.isFinite(frame.updateMs) && frame.updateMs >= 0;
}

export function parseSamples(value) {
  const count = Number(value ?? 5);
  if (!Number.isSafeInteger(count) || count < 1) throw new RangeError("--samples 必须是正整数");
  return count;
}

export function frameBoundary(frames, count, minimum) {
  let matches = 0;
  for (let i = 0; i < frames.length; ++i) {
    matches = loaded(frames[i], count) ? matches + 1 : 0;
    if (i + 1 >= minimum && matches >= 4) return i + 1;
  }
  return null;
}

export function requireSteadyLoad(frames, count, expected) {
  if (frames.length !== expected) throw new Error(`负载采样缺帧，期望 ${expected}，实得 ${frames.length}`);
  const index = frames.findIndex(f => !loaded(f, count));
  if (index !== -1) {
    throw new Error(`第 ${index + 1} 帧未保持 ${count} 枚运动投射物与特效全量对应，实测 ${JSON.stringify(frames[index])}`);
  }
}
