# VFX 0.3 历史资源契约

> 这份清单只用于 `pnpm art:verify` 对历史素材做完整性检查。当前战斗和试法庭使用程序化特效。发行构建排除历史战斗图集和相关运行模块。下文记录早期制作要求。

> 原则：优先复用现有 `VfxManager` 的程序化特效，图片素材只做**增强层**。
> 任何一种素材缺失，程序化部分必须仍能独立出效果，不允许为了贴图牺牲当前表现。

## 1. effectId 与优先级

| effectId | 触发点 | 现状 | 优先级 |
| --- | --- | --- | --- |
| `vfx.hit.fire` | 火球/火花命中（含灼烧首次命中） | 程序化火花粒子 | P0 |
| `vfx.hit.frost` | 冰霜/冰锥命中 | 程序化冷色碎片 | P0 |
| `vfx.hit.lightning` | 雷弧/连锁跳电命中 | 程序化折线闪光 | P0 |
| `vfx.hit.explosion` | `terrain.explode` 与爆破法杖命中 | 程序化碎屑 + 冲击环 | P0 |
| `vfx.wand.pickup` | 拾取掉落法杖 | 无 | P2（可选） |
| `vfx.wand.swap` | 暂停层切换法杖 | 无 | P2（可选） |

## 2. 资源规格（四张命中特效统一标准）

| 字段 | 要求 |
| --- | --- |
| 路径 | `apps/web/public/assets/art/vfx/<effectId 去掉 vfx. 前缀，点换斜杠>/<name>.png`，例：`art/vfx/hit/fire/fire-hit-01.png` |
| 帧尺寸 | **64×64**（单帧），PNG-32 带 alpha，紧贴内容裁边（留 ≤2px 透明边） |
| 图集行列 | 横向单行 **8 列 × 1 行**；`frameCount` 允许 6–8，行列按实际填满 |
| frameCount / fps | 火球 8/24、冰霜 7/20、雷电 6/26、爆炸碎屑 8/18 |
| 锚点 | 帧中心（`anchor: [0.5, 0.5]`），命中点即播放原点 |
| 混合模式 | 命中闪光 `additive`；碎屑 `normal`（碎屑不该发亮） |
| 缩放 | 世界单位 0.6–1.2，按武器伤害 ±20% 缩放；不要超过 1.5 |
| 播放 | **一次性**，播完即回收；不循环 |
| 清理与对象池 | 复用 `VfxManager` 的发射器池：同一 effectId 预分配 12 个槽位，超出丢弃最旧；不新建材质、不每帧 new |

## 3. 接入方式（美术不需要改渲染代码）

1. 把图集 PNG 放到上面的路径，并在 `apps/web/public/assets/art/manifest.json` 按现有格式登记（`tiles`/`atlases` 字段照抄现有条目）。
2. 把 `effectId` 与 manifest key 的对应关系写进交付说明；总控在 `VfxManager` 注册表里加一行映射即可生效。
3. 未登记的 `effectId` 自动走程序化实现，不会 404、不会黑屏。

## 4. 明确不做的事

- 不改 `SkillCastSpec`、不改命中判定、不改伤害数值；VFX 只消费既有事件。
- 不引入第二套粒子系统；所有特效走 `VfxManager`。
- 不在 `GameApp.ts` 里写贴图路径（该文件归总控）。
