import { describe, expect, it } from "vitest";
import { encounterCleared } from "../src/game/encounterRule.ts";

/**
 * 遭遇战结算的硬约束（ISSUE 相关：危险目标不能靠走近完成、不能伪造战斗胜利）。
 *
 * 这些用例全部走生产路径 encounterCleared()，不依赖 SwiftShader 的实时战斗，
 * 只钉住「什么时候才算清完这一波」。
 */
describe("遭遇战结算判定", () => {
  it("还有活口时不结算", () => {
    expect(encounterCleared([11, 12], [{ id: 11 }, { id: 12 }])).toBe(false);
    expect(encounterCleared([11, 12], [{ id: 12 }])).toBe(false);
  });

  it("本波全部阵亡才结算", () => {
    expect(encounterCleared([11, 12], [])).toBe(true);
  });

  it("别处还有敌人不影响本波结算", () => {
    // 场景里别的怪活着，不能拖住这一波；本波的死光了就该结算
    expect(encounterCleared([11], [{ id: 90 }, { id: 91 }])).toBe(true);
  });

  it("一个都没拉起来时不算清完", () => {
    // 生成失败/地点不存在时 enemyIds 为空：绝不能当成胜利发奖
    expect(encounterCleared([], [{ id: 11 }])).toBe(false);
    expect(encounterCleared([], [])).toBe(false);
  });

  it("只认 id 集合，不看顺序或重复", () => {
    expect(encounterCleared([12, 11], [{ id: 11 }])).toBe(false);
    expect(encounterCleared([11, 11], [{ id: 11 }])).toBe(false);
    expect(encounterCleared([11, 12], [{ id: 13 }])).toBe(true);
  });
});
