import { describe, expect, it } from "vitest";
import { MemorySaveStorage, SaveManager, type SnapshotProvider } from "@spellweft/save-core";
import { SAVE_VERSIONS } from "../src/game/save/version";
import { ProfileStorage } from "../src/hub/adapters/profileStorage";
import { resolveResultRestartSlots } from "../src/hub/state/hubStore";
import { STARTER_SPELL_IDS } from "../src/hub/data/content";

const runId = "hub.local.r62";
function tab(db: MemorySaveStorage) {
  let coins = 0;
  const storage = new ProfileStorage(db);
  const manager = new SaveManager({ storage, versions: SAVE_VERSIONS, gate: { getTick:()=>0, pause:()=>()=>{} } });
  const unit: SnapshotProvider<{coins:number}> = {
    id:"wallet", version:1, required:true, capture:()=>({coins}), restore:s=>{coins=s.data.coins;},
  };
  manager.registerProvider(unit);
  return {
    async load() {
      const result = await manager.load(runId, {requireComplete:true});
      if (!result.ok && result.report.code !== "not-found") throw new Error(JSON.stringify(result));
      storage.acceptLoad();
      return coins;
    },
    add(n:number) { coins += n; return manager.saveNow({runId, reason:"manual"}); },
  };
}

describe("存档基线",()=>{
  it("两标签的同档空槽、顺序陈旧写、先后换手都不会覆盖另一页",async()=>{
    const db = new MemorySaveStorage();
    const a=tab(db),b=tab(db);
    expect(await a.load()).toBe(0);
    expect(await b.load()).toBe(0);
    expect((await a.add(10)).ok).toBe(true);
    expect(await b.add(90)).toMatchObject({ok:false,code:"revision-conflict"});
    expect(await b.load()).toBe(10);
    expect((await a.add(5)).ok).toBe(true);
    expect(await b.add(4)).toMatchObject({ok:false,code:"revision-conflict"});
    expect(await b.load()).toBe(15);
    expect((await b.add(4)).ok).toBe(true);
    expect(await a.add(4)).toMatchObject({ok:false,code:"revision-conflict"});
    expect(await tab(db).load()).toBe(19);
  });
  it("两页同一版本同时提交，底层事务只允许一个胜出",async()=>{
    const db=new MemorySaveStorage();
    const a=tab(db),b=tab(db);
    await a.load(); await b.load();
    const both=await Promise.all([a.add(1),b.add(2)]);
    expect(both.filter(s=>s.ok)).toHaveLength(1);
    expect(both.find(s=>!s.ok)).toMatchObject({code:"revision-conflict"});
    expect(await tab(db).load()).toBe(both[0].ok?1:2);
  });
  it("无出发快照的旧局重新挑战能拿齐三张基础牌，保留真实装配",()=>{
    for(const empty of [undefined,[],[null,null]]) {
      expect(resolveResultRestartSlots(empty).filter(Boolean)).toEqual(STARTER_SPELL_IDS);
    }
    expect(resolveResultRestartSlots(["spell.spark",null])).toEqual(["spell.spark",null]);
  });
});
