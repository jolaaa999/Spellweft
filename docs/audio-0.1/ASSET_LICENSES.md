# Game Audio 0.1 · 音频素材来源与授权

> 结论：本模块**随包发布的采样素材全部为 CC0 1.0（公共领域奉献）**，允许商用、修改、再分发，无需署名（本项目仍在文档中署名）。
> 法术与战斗提示由游戏实时合成。两首原创场景配乐的来源与处理见第 3 节。
> 下表"上游文件"不是凭记忆写的：2026-11-01 用 `git clone --depth 1` 拉下三个固定 commit 的仓库，对每个随包文件做 MD5 与上游逐一比对得到。

## 1. 素材包清单

| 包 | 作者 | 上游仓库 / 固定 commit | 授权 | 随包授权文件 |
| --- | --- | --- | --- | --- |
| Kenney Interface Sounds 1.0 | Kenney（www.kenney.nl） | `https://github.com/Calinou/kenney-interface-sounds` @ `4596a49eaf5a533948d49a47467f606bcdea70ff` | CC0 1.0 | `apps/web/public/assets/audio/LICENSE-interface.txt` |
| Kenney Impact Sounds | Kenney，Godot 移植：Boyquotes | `https://github.com/Boyquotes/kenney-impact-sounds-for-godot` @ `999dd1684873f8b020a3aa5b26e713da21688924` | CC0 1.0 | `apps/web/public/assets/audio/LICENSE-impact.txt`（CC0 全文） |
| Kenney RPG Audio | Kenney，Godot 移植：Boyquotes | `https://github.com/Boyquotes/kenney-rpg-audio-for-godot` @ `22eb79bb843bbcadcaa6ed119353a33265ffad11` | CC0 1.0 | `apps/web/public/assets/audio/LICENSE-rpg.txt`（CC0 全文） |

- 上游 commit 于 2026-11-01 用 `git ls-remote <repo> HEAD` 复核，与下载时记录一致；
- 原始包内 `License.txt`（Interface Sounds）与 `LICENSE`（CC0 全文，两个 Godot 移植包）原样保留，未修改；
- CC0 1.0 全文：<https://creativecommons.org/publicdomain/zero/1.0/>

## 2. 文件级映射（MD5 校验）

### 2.1 Interface Sounds（10 个 wav，UI 音效）

| 项目内路径 | 上游文件（`addons/kenney_interface_sounds/`） |
| --- | --- |
| `assets/audio/ui/hover.wav` | `tick_001.wav` |
| `assets/audio/ui/click.wav` | `click_002.wav` |
| `assets/audio/ui/confirm.wav` | `confirmation_001.wav` |
| `assets/audio/ui/back.wav` | `back_001.wav` |
| `assets/audio/ui/page-open.wav` | `open_001.wav` |
| `assets/audio/ui/page-close.wav` | `close_002.wav` |
| `assets/audio/ui/error.wav` | `error_004.wav` |
| `assets/audio/ui/unlock.wav` | `confirmation_002.wav` |
| `assets/audio/ui/select.wav` | `select_002.wav` |
| `assets/audio/ui/pickup.wav` | `pluck_001.wav` |

### 2.2 Impact Sounds（9 个 ogg，命中/爆炸底层）

| 项目内路径 | 上游文件（`addons/kenney impact sounds/`） |
| --- | --- |
| `assets/audio/impact/hit-soft.ogg` | `impact_soft_medium_000.ogg` |
| `assets/audio/impact/hit-heavy.ogg` | `impact_soft_heavy_000.ogg` |
| `assets/audio/impact/hit-metal.ogg` | `impact_metal_light_000.ogg` |
| `assets/audio/impact/hit-plate.ogg` | `impact_plate_light_000.ogg` |
| `assets/audio/impact/glass-light.ogg` | `impact_glass_light_000.ogg` |
| `assets/audio/impact/glass-medium.ogg` | `impact_glass_medium_000.ogg` |
| `assets/audio/impact/punch.ogg` | `impact_punch_heavy_000.ogg` |
| `assets/audio/impact/wood.ogg` | `impact_wood_heavy_000.ogg` |
| `assets/audio/impact/mining.ogg` | `impact_mining_000.ogg` |

### 2.3 RPG Audio（6 个 ogg，战斗/掉落点缀）

| 项目内路径 | 上游文件（`addons/kenney rpg audio/`） |
| --- | --- |
| `assets/audio/folks/metal-click.ogg` | `metal_click.ogg` |
| `assets/audio/folks/coins.ogg` | `handle_coins.ogg` |
| `assets/audio/folks/slice.ogg` | `knife_slice.ogg` |
| `assets/audio/folks/cloth.ogg` | `cloth_1.ogg` |
| `assets/audio/folks/drop-leather.ogg` | `drop_leather.ogg` |
| `assets/audio/folks/pot.ogg` | `metal_pot_1.ogg` |

> 所有随包采样均为**原样复制后改名**，未做剪辑、变调、降噪，因此 MD5 与上游完全一致；这也让"素材是否 CC0"可以被任何人独立复核。

## 3. 实时合成与原创配乐

| 内容 | 生成方式 | 位置 |
| --- | --- | --- |
| 法术施放/命中/爆炸的合成层 | 振荡器 + 噪声 + 滤波器 + 包络实时合成 | `apps/web/src/audio/library.ts`、`synth.ts` |
| 大厅《灯下遗迹》 | OpenAI Sound 原创器乐，循环长 64 秒 | `assets/audio/score/Lantern-Hall.mp3` |
| 冒险《织径》 | OpenAI Sound 原创器乐，循环长 93 秒 | `assets/audio/score/Woven-Path.mp3` |
| 验收台导出的 25s demo | 上述素材在浏览器内混音 | `docs/audio-0.1/evidence/spellweft-audio-demo.wav` |

两首配乐为咒织单独生成，经音量匹配和首尾等功率交叉淡化后随包离线提供。上文 Kenney 采样许可仅适用于列明的音效。验收台片段记录早期版本的配器。

## 4. 复用与再分发注意事项

1. 采样文件可以自由修改（本项目只做了重命名与路径归置，未改音频内容）；
2. 若把项目素材单独再分发，请保留 `LICENSE-*.txt`；CC0 不强制署名，但 Kenney 的页面明确"署名非必须、欢迎署名"；
3. 不要把本目录的素材与 GPL/CC-BY-NC 素材混放——本模块的授权边界是"CC0 或本仓库原创"；
4. 上游仓库若未来变更授权，本模块仍以**固定 commit**下的 CC0 授权为准。
