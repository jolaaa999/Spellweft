import { grantXp, spawnEnemy, triggerTrap, vec3, type CombatState, type CombatEvent } from "@spellweft/combat-core";
import { regionAtWorld, type HarvestGrant, type WorldRuntime } from "@spellweft/world-runtime";
import { preparePack } from "./roster";
import { advanceWards,hasWards } from "./wards/director";
import { encounterPositions } from "../encounterPlacement";
import { eliteName, beforeStepElitePhase } from "./elites";
import { challenger } from "./opposition";
import { echoDefinition, isPaired, openPair, quarry, recordPairDeath, weaveAttacks } from "./duet/bond";
import { tickEclipse } from "./eclipse";
import { answerSeal } from "./reprisal";
import { advanceGuard, guarding } from "./vigilJourney";
import { areas, distance, surveyDestination, type Camp } from "./layout";
import { MECHANISM_REACH, interactMechanism, stepMechanism, type MechanismSignal } from "./mechanisms";
import { clues, clueGoal, configureGuardian, device, expedition, installCamp, ready, seals, REQUIRED, type Expedition } from "./progress";
import type { ExpeditionBiome, ExpeditionSite as Site } from "./types";

export interface JourneyPort {
  world: WorldRuntime;
  /** 传送和非战斗交互由调用方持有，不另建界面状态。 */
  interacting?: () => boolean;
  loot: (items: HarvestGrant[])=>void;
  message: (message:string)=>void;
  effect?:(kind:import("./feedback").TrailSignal,at:{x:number;z:number})=>void;
  ambush: (count:number,x:number,z:number)=>number;
  arrive: (camp:Camp)=>boolean;
  keepEnemies: ()=>Set<number>;
}
export type Action="use"|"safe"|"risk";

export function nearSite(s:CombatState,j:Expedition) {
  const pos=s.player.position;
  return j.camp.sites.find(site=>distance(site,pos)<=MECHANISM_REACH &&
    (site.kind==="hunt"?!j.secured&&!j.eliteId:site.kind==="gate"?!j.summoned:!device(j,site)?.done));
}
export function hasOpenChest(s:CombatState){
  return expedition(s)?.devices.some(d=>d.choosing)??false;
}
function award(s:CombatState,j:Expedition,type:"seal"|"trial"|"safe"|"risk",port:JourneyPort) {
  const rank=j.camp.rank;
  const data={
    safe:{ore:2+rank,mana:1,rare:0,heal:8,xp:.18},
    risk:{ore:5+rank,mana:2,rare:1,heal:0,xp:.48},
    trial:{ore:2,mana:rank+1,rare:1,heal:16,xp:.35},
    seal:{ore:rank*3,mana:rank+1,rare:rank,heal:36,xp:.65},
  }[type];
  if (type === "seal" && isPaired(j)) {
    data.mana += 3;
    data.rare += 2;
  }
  const items:HarvestGrant[]=[{id:"ore",count:data.ore},{id:"mana-crystal",count:data.mana}];
  if (data.rare)items.push({id:"special-crystal",count:data.rare});
  port.loot(items);
  const hp=Math.min(data.heal,s.player.maxHp-s.player.hp);
  if(hp>0&&s.player.alive)s.player.hp+=hp;
  // 探索给一段进度，避免宝箱、踏盘和猎印连在一起时未交战就连升多级。
  const portion = !j.ascent ? data.xp : type === "seal" ? .42 :
    type === "trial" ? .23 : type === "risk" ? .28 : .11;
  const xp=Math.ceil(s.run.xpToNext*portion);
  grantXp(s,xp);
  return "矿石 +"+data.ore+"　魔晶 +"+data.mana+(data.rare?"　结晶 +"+data.rare:"")+
    (hp>0?"　生命 +"+Number(hp.toFixed(1)):"")+"　经验 +"+xp;
}

function consume(s:CombatState,j:Expedition,site:Site,signals:MechanismSignal[],port:JourneyPort){
  if (!signals.length)return;
  const lines:string[]=[];
  for(const sig of signals) {
    // 实时提示随机关本身更新。固定 toast 会在倒数或换盘之后留下上一步的旧数字。
    if(sig.type==="notice")continue;
    if(sig.type==="penalty"){
      port.effect?.("mistake",s.player.position);
      if(sig.reason==="blast"){
        const lost=triggerTrap(s,10+4*site.rank);
        lines.push(lost>0?"机关爆发　生命 −"+Number(lost.toFixed(1)):"护身挡住机关爆发");
      }else{
        const mana=Math.min(s.weapon.state.mana,12+site.rank*4);
        s.weapon.state.mana=Math.max(0,s.weapon.state.mana-mana);
        const danger=port.ambush(site.rank+1,site.x,site.z);
        lines.push("踏错符印 · 重走 ①"+(mana>0?"　法力 −"+Math.round(mana):"")+(danger?"　惊动 "+danger+" 名守卫":""));
      }
      continue;
    }
    if(sig.reward==="trial")j.trials++;else {j.opened++;if(sig.reward==="risk")j.risks++}
    if(j.tracker===site.id)j.tracker=null;
    if(!s.player.alive)break;
    port.effect?.(sig.reward==="trial"?"trial":"reward",s.player.position);
    lines.push(sig.message+"　"+award(s,j,sig.reward,port));
  }
  if(lines.length)port.message(lines.join("  /  "));
}

function eclipseStep(s: CombatState, j: Expedition, port: JourneyPort, dt: number) {
  const tier = j.ascent?.tier;
  if (!tier || !j.eclipse) return;
  const player = s.player.position;
  const cell = port.world.worldToCell(player.x, player.z);
  const location = regionAtWorld(port.world.world, cell.cellX, cell.cellZ)?.biomeId;
  const biome = location && Object.hasOwn(areas, location) ? location as ExpeditionBiome : undefined;
  const atDevice = j.devices.some(d => {
    if (d.done) return false;
    if (d.kind === "cache") return d.choosing || d.remaining > 0;
    const site = j.camp.sites.find(x => x.id === d.id);
    return d.started && !!site && distance(player, site) < 7.3;
  });
  const previous = j.eclipse.pulse;
  const armed = previous?.phase === "warning";
  tickEclipse(j.eclipse, s, {
    tier, rank: j.camp.rank, biome: biome ?? j.camp.biome,
    encounter: j.eliteId !== null, boss: j.summoned,
    // 荒野没有对应地貌，已取得猎印后留一段选择中继门的空档。
    enabled: !!biome && !atDevice && !port.interacting?.() && (!j.secured || j.summoned),
  }, dt);
  // 仅第一次落地成功时反击；读入余波或暂停续帧不会重发。
  const now = j.eclipse.pulse;
  if (armed && now?.phase === "broken" && previous === now) {
    answerSeal(s, now.biome);
    port.effect?.("trial", s.player.position);
  }
}

/** 每个固定步只消费一次。暂停、读档、升级弹窗与地图外帧率都不改变倒计时。 */
export function beforeJourneyStep(s:CombatState,dt:number,port:JourneyPort) {
  const j=expedition(s);
  if(!j||s.run.phase!=="playing"||!s.player.alive)return;
  if (j.eliteId !== null) {
    beforeStepElitePhase(s);
    if (isPaired(j)) weaveAttacks(s, j);
  }
  if(hasWards(s)){
    preparePack(s,port.world,j.camp.rank,j.eliteId!==null||j.summoned,j.ascent?.tier);
    advanceWards(s,dt);
  }
  eclipseStep(s, j, port, dt);
  if (j.vigil && s.run.phase === "playing" && s.player.alive) advanceGuard(s, j, dt, port);
  for(const d of j.devices){
    if(d.done||s.run.phase!=="playing")continue;
    if(d.kind==="cache"?!d.choosing&&d.choice===null:!d.started)continue;
    const site=j.camp.sites.find(t=>t.id===d.id)!;
    consume(s,j,site,stepMechanism(site,d,s.player.position,dt),port);
  }
}

/** 匹配正式击杀事件，不能由血条消失、离屏或一次补员决定猎印。 */
export function recordHunt(s:CombatState,e:Extract<CombatEvent,{type:"enemy-died"}>,port:JourneyPort){
  const j=expedition(s);
  if (!j || j.secured || j.eliteId === null || !s.player.alive ||
      s.run.phase === "gameover" || s.run.phase === "victory" ||
      j.huntIds.length !== j.camp.rank - 1 || e.enemyId <= (j.huntIds.at(-1) ?? 0) ||
      e.enemyId >= s.nextEnemyId || s.run.kills <= j.enteredKills) return false;
  const paired = isPaired(j);
  if (paired) {
    const result = recordPairDeath(s, j, e);
    if (result === "ignore") return false;
    if (result === "first") {
      const survivor = quarry(s, j);
      if (survivor) {
        j.tracker = null;
        port.message("双猎 · 还需击败" + survivor.name);
      }
      return false;
    }
  } else if (j.eliteId !== e.enemyId || e.definitionId !== "enemy.elite_" + j.camp.biome ||
      s.enemies.some(enemy => enemy.id === e.enemyId && enemy.alive)) return false;

  // 无论先后手，三枚猎印只存本站本体编号。先封存，再发出唯一的战利品及升级事件。
  j.huntIds.push(j.eliteId);
  if (j.vigil) j.vigilSealAt = s.run.elapsed;
  j.eliteId=null;j.secured=true;j.tracker=null;
  port.effect?.("seal",e.position);
  const bonus=award(s,j,"seal",port);
  port.message("猎印 "+seals(j)+"/"+REQUIRED+" · "+(paired ? "双猎完成" : eliteName(j.camp.biome)+" 已击败")+"　"+bonus+
    (j.vigil ? "　回到猎场，守印三拍" : ""));
  return true;
}

function startHunt(s:CombatState,j:Expedition,site:Site,port:JourneyPort) {
  if(j.secured||j.eliteId!==null||s.boss.spawned)return;
  if(!ready(s,j)){
    port.message("追踪 "+clues(s,j)+"/"+clueGoal(j)+" · 击败敌人、解开踏盘或搜寻宝箱");
    return;
  }
  const foe=challenger(site.biome,site.rank,hasWards(s),j.ascent?.tier ?? 0,j.route.at(-2));
  if (foe.isBoss||foe.id!=="enemy.elite_"+site.biome)throw Error("非法精英定义");
  const echo = isPaired(j) ? echoDefinition(j.route.at(-2)!, site.rank, j.ascent!.tier, foe) : undefined;
  if (echo && (echo.isBoss || j.pairs?.length !== site.rank - 2)) throw Error("双猎次序无效");
  const group = echo ? [foe, echo] : [foe];
  // 整组先找齐位置，避免先刷一只，再因墙面或人群阻挡而永远拿不到猎印。
  const spots = encounterPositions(port.world, s, group, { x: site.x - (echo ? 0 : 2.2), z: site.z + 6 });
  if (spots.length !== group.length) { port.message("猎场周围太挤，先清出空位再按 G"); return; }
  const enemy = spawnEnemy(s, foe, spots[0]);
  j.eliteId = enemy.id;
  j.tracker = null;
  if (echo) {
    openPair(s, j, enemy, spawnEnemy(s, echo, spots[1]));
    port.message("双猎 · " + foe.name + "与" + echo.name + "同时现身");
  } else port.message(foe.name + " 现身 · 击败它取得猎印");
}

/** 越过中继门时，只退场旧区域的普通补员。不计击杀，原地点遭遇守卫继续与所属地点绑定。 */
function goThrough(s:CombatState,j:Expedition,site:Site,port:JourneyPort) {
  if(!j.secured){port.message(isPaired(j) ? "先击败本体与残影，取得猎印" : "先击败本域精英，取得猎印");return}
  if(j.summoned||s.boss.spawned)return;
  if(guarding(j)){port.message("星冕尚未点亮 · 回猎场守满三拍");return}
  if(j.devices.some(d=>d.kind==="cache"&&d.remaining>0)){port.message("先躲过宝箱机关");return}
  if(!site.destination){
    if(seals(j)!==REQUIRED)return;
    j.summoned=true;j.tracker=null;
    configureGuardian(s,j);
    port.effect?.("boss",site);
    port.message("三枚猎印齐鸣 · 遗迹守卫应召而来");
    return;
  }
  if(j.camp.rank>=3||j.route.includes(site.destination))return;
  const next=surveyDestination(port.world,s.run.seed,[...j.route,site.destination]);
  if(!next||!port.arrive(next)){port.message("中继门尚未稳定，请稍后重试或选择另一扇门");return}
  port.effect?.("gate",site);
  const keep=port.keepEnemies();
  s.enemies=s.enemies.filter(e=>keep.has(e.id));
  s.projectiles=[];s.surfaces.clear();s.fields=[];s.pendingTriggers=[];
  // 原地掉落的经验交给原来的拾取流程，转场不会补发或清除已选奖励。
  for(const orb of s.pickups)orb.position={...s.player.position,y:orb.position.y};
  s.player.velocity=vec3();s.player.dashTimer=0;
  s.player.invulnerableTimer=Math.max(s.player.invulnerableTimer,1.65);
  s.run.spawnTimer=1;
  const fresh=installCamp(s,next,j);
  port.effect?.("arrive",next.landing);
  port.message("第 "+fresh.camp.rank+" 站 · "+areas[fresh.camp.biome]+"　追踪 "+eliteName(fresh.camp.biome));
}

export function useSite(s:CombatState,action:Action,port:JourneyPort) {
  const j=expedition(s);
  if(!j||s.run.phase!=="playing"||!s.player.alive)return false;
  const site=nearSite(s,j);
  if(!site)return false;
  const d=device(j,site);
  if(d) {
    const opening=d.kind==="cache"&&!d.choosing&&d.choice===null;
    const signals=interactMechanism(site,d,s.player.position,action);
    if(opening&&d.choosing)port.effect?.("cache",site);
    consume(s,j,site,signals,port);
  }
  else if(action==="use"){
    if(site.kind==="hunt")startHunt(s,j,site,port);
    else goThrough(s,j,site,port);
  }
  return true;
}
