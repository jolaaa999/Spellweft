import {
  restoreMicro,
  serializeMicro,
  validateSerializedMicro,
  type SerializedMicro,
} from "@spellweft/world-core";
import type { ComponentSnapshot, RestoreContext, SnapshotContext, SnapshotProvider } from "@spellweft/save-core";
import type { WorldRuntime } from "@spellweft/world-runtime";
import { COMPONENT, type SaveTarget } from "../types.ts";
import { decodeUint16, encodeUint16 } from "../codec.ts";

/**
 * 单个微块的落盘形态。
 *
 * material / damage 必须走 base64 的定长数组：它们是 Uint16Array，
 * 直接 JSON 化会变成 {"0":1,"1":0,...} 这种逐键对象 —— 一块 32×32 就有 1024 个键，
 * 体积翻十倍以上，而且读回来是普通对象、不是定长数组（下游 slice() 会静默出错）。
 * 这与 worldChunks 的 ChunkFragmentPayload 是同一套编码，不引入第二种格式。
 */
export interface MicroBlockPayload {
  mx: number;
  mz: number;
  revision: number;
  material: string;
  damage: string;
}

/** 落盘载荷：null 表示这一局没有任何格内破坏（绝大多数存档就是这样） */
export interface WorldMicroPayload {
  micro: {
    microPerCell: number;
    blockCells: number;
    durabilityScale: number;
    blocks: MicroBlockPayload[];
  } | null;
}

export const worldMicroProviderVersion = 1;

/**
 * 微单元平面 provider（World Micro 0.2）。
 *
 * 为什么要单独一段：粗格区块分片只存整格的 material/damage，
 * 玩家用火球在岩壁上啃出的**格内**坑洞不在那里；不单独存，读档后坑会消失，
 * 而碰撞走的是微单元 —— 于是「看得见的缺口」和「走得过去的位置」对不上。
 *
 * 为什么 optional（required: false）：旧存档没有 world.micro 这一段，
 * 语义应当是「这一局没破坏过地形」，而不是坏档。读档时直接跳过即可，
 * 不需要迁移步骤，也不需要为旧档伪造一份空平面。
 *
 * 为什么依赖 world.chunks：restoreMicro 会逐块校验它覆盖的区块是否存在，
 * 区块还没写回就恢复微块，会留下「一半微单元一半空气」的块，必须拒绝。
 */
export function createWorldMicroProvider(target: SaveTarget): SnapshotProvider<WorldMicroPayload> {
  // 与 WorldChunksProvider 同一套判断：保存时用正在玩的世界，恢复时用按种子重建出来的世界。
  // 两条路径共用 digest 时如果指向同一个世界，「摘要一致」就恒成立，等于没校验。
  const resolveWorld = (): WorldRuntime => target.scratch.world ?? target.world;

  return {
    id: COMPONENT.worldMicro,
    version: worldMicroProviderVersion,
    required: false,
    requires: [COMPONENT.worldChunks],

    capture(context: SnapshotContext): WorldMicroPayload {
      void context;
      const data = serializeMicro(resolveWorld().grid);
      if (!data) return { micro: null };
      return {
        micro: {
          microPerCell: data.microPerCell,
          blockCells: data.blockCells,
          durabilityScale: data.durabilityScale,
          blocks: data.blocks.map((block) => ({
            mx: block.mx,
            mz: block.mz,
            revision: block.revision,
            material: encodeUint16(block.material),
            damage: encodeUint16(block.damage),
          })),
        },
      };
    },

    restore(snapshot: ComponentSnapshot<WorldMicroPayload>, context: RestoreContext): void {
      const world = target.scratch.world;
      if (!world) throw new Error("恢复顺序错误：world.micro 必须在 world.gen / world.chunks 之后恢复");
      const payload = snapshot.data.micro;
      // 旧档（或没破坏过地形的档）没有这一段：保持世界原样即可，不算错误
      if (!payload) return;
      const layout = world.grid.micro.layout;
      // 先解码成 core 的 SerializedMicro，再统一走 validate + restore：
      // 校验逻辑只能有一份，否则「存档写入端」和「读档校验端」会各自漂移。
      const data: SerializedMicro = {
        microPerCell: payload.microPerCell,
        blockCells: payload.blockCells,
        durabilityScale: payload.durabilityScale,
        blocks: payload.blocks.map((block) => {
          const cells = payload.blockCells * payload.blockCells * payload.microPerCell * payload.microPerCell;
          // 微块内单元数 = (blockCells × microPerCell)²
          return {
            mx: block.mx,
            mz: block.mz,
            revision: block.revision,
            material: decodeUint16(block.material, cells),
            damage: decodeUint16(block.damage, cells),
          };
        }),
      };
      if (data.microPerCell !== layout.microPerCell || data.blockCells !== layout.blockCells) {
        throw new Error(
          "微单元布局与当前世界不一致：存档 " + String(data.microPerCell) + "×" + String(data.blockCells) +
            "，当前 " + String(layout.microPerCell) + "×" + String(layout.blockCells),
        );
      }
      const remap = target.scratch.materialRemap;
      // 先校验再写入：把「重复坐标 / 未注册物质 / 伤害超耐久 / 跨区块块缺区块」挡在写世界之前，
      // 避免留下半套状态（那种状态下次保存会把坏数据固化成新基线）。
      validateSerializedMicro(data, world.grid, remap);
      restoreMicro(world.grid, data, remap);
      // 这里**不能**调 reconcileMicroSummaries：粗格是 world.chunks 按存档原样写回的，
      // 与微块来自同一时刻、本就一致；再按微单元倒推重算一次，会因取整/折算差异
      // 让区块校验和漂移，地形摘要随即不等（实测 94f052e2 → 618df767），
      // 恢复流程会以「地形摘要不一致」整单失败 —— 那等于存档读不回来。
      context.warnings.push("恢复 " + String(data.blocks.length) + " 个微块");
    },

    validate(raw: unknown): { ok: true } | { ok: false; message: string } {
      const data = raw as WorldMicroPayload;
      if (!data || typeof data !== "object" || !("micro" in data)) {
        return { ok: false, message: "微单元平面格式不正确" };
      }
      const micro = data.micro;
      if (micro === null) return { ok: true };
      if (!micro || !Array.isArray(micro.blocks)) {
        return { ok: false, message: "微单元平面缺少 blocks 数组" };
      }
      if (!Number.isInteger(micro.microPerCell) || !Number.isInteger(micro.blockCells)) {
        return { ok: false, message: "微单元平面布局字段非法" };
      }
      return { ok: true };
    },
  };
}
