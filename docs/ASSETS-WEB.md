# 咒织 · 美术与声音

## 原画及制作

《咒织》团队提供早期设计、美术和动画包，包括 SilverHair 角色设定、森林材质、Visual Reboot 大厅及界面图形。角色与地貌的后续绘制、图集整理、建模、程序化几何和粒子编排用于本项目。早期概念包的原始说明见 [concepts.md](concepts.md)。

AI-generated concept sheet, revised for Spellweft. 晶岩巨兽、菌冠女王和遗迹守卫的造型沿用项目原始设定。部分角色、植被、武器与图标由生成式工具辅助绘制。游戏运行时使用项目自制的角色动作图集、程序化模型、地面材质及着色器。

区域地表原画 realms.png 由生成式工具为本游戏绘制，包含深凿矿脉、残响遗迹、菌潮秘境、霜寂冰域、深渊裂隙和荒野边界。运行时在地形笔触、纹理和光照上分层应用。远景崖岸、沉塔、浮岛、六区立体地标及守卫铠甲由代码建模。

本版三位织者和七种非首领生灵的几何、关节与动作由项目代码生成。立体展台与战斗使用同一组模型。纸面角色原画、名录头像与兼容后备素材单独保留。局内升级的符章和卡面通过本项目的 SVG 路径绘制。

“遗迹之门”的森林入口插画由项目使用 OpenAI 图像生成工具创作，文件为 `assets/art/library/backgrounds/forest-threshold.webp`。场景准备说明、星盘线条和当前阶段单独由界面绘制。

## 法术绘制

法术事件由游戏数据与战斗模拟产生。实战和试法庭用顶点、公式和着色器计算次级粒子、弹体、预警与持续场。图鉴中的术式图标由本地矢量路径生成。角色、装备、地形与菜单仍保留独立的美术资源。

## 引擎与界面

- Babylon.js 见 [Apache 2.0 许可](public/licenses/babylon-license.md) 与 [NOTICE](public/licenses/babylon-notice.md)。
- Vue 见 [MIT 许可](public/licenses/vue-license.txt)。

## 音频

大厅的《灯下遗迹》和冒险的《织径》为咒织使用 OpenAI Sound 生成的原创器乐，随游戏离线提供。

音效采样来自 Kenney 的 Interface Sounds、Impact Sounds、RPG Audio。项目使用的采样、来源和对应文件列在 [audio-sources.md](audio-0.1/ASSET_LICENSES.md)。原始说明见 [Interface Sounds](../apps/web/public/assets/audio/LICENSE-interface.txt)、[Impact Sounds](../apps/web/public/assets/audio/LICENSE-impact.txt) 和 [RPG Audio](../apps/web/public/assets/audio/LICENSE-rpg.txt)。
