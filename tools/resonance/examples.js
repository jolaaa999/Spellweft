// 这张表只描述如何配杖、何时操作。共鸣筛选、伤害、冷却和绘制均来自游戏源码。
import { SpellTrial, PRACTICE_WAND, trialSetup } from "@web/hub/trial/trial";
import { book, finale, labels, reprises } from "@web/game/draft/resonance/patterns";
import { gifts } from "@web/game/draft/gifts";
import { nearest } from "@web/game/draft/shot";
import { PLAY_SPELLS } from "@web/game/draft/pacedSpells";
import { spellIconUrl } from "@web/game/spellIcons";

export const sections=["盛放","飞弹","冲刺","击败","技能","药剂","暴击"];
export const inks={
  ice:["寒冰","#8feaff"],fire:["火焰","#ffae68"],arcane:["奥术","#d5adff"],
  lightning:["雷电","#ffdb66"],poison:["剧毒","#b4ec73"],
};
const heroes=["emberwright","frostbell","stormcaller"];
const base="wand.prism evolution.split.icicle hero.dash talent.harvest";
const suite="hero.dash evolution.split.icicle wand.prism talent.bloom skill.twin";
const style="icicle spark spark_bolt";
export const examples=[];
function put(id,group,hero,cards,traits,note,action="",mode="tide",level=5) {
  const pair=book.find(p=>p.id===id)||Object.values(reprises).find(p=>p.id===id);
  const h=id==="finale"?finale:pair.hint;
  const caster="character."+heroes[hero];
  const slots=trialSetup({wand:PRACTICE_WAND,slots:cards.split(" ").map(t=>"spell."+t)}).slots;
  const giftsList=traits.split(" ").map(t=>"gift."+t);
  const list=giftsList.map(k=>gifts.get(k));
  if (!list.every(Boolean))throw Error(id);
  const known=slots.filter(x=>!!x).map(x=>({name:PLAY_SPELLS[x].name,icon:spellIconUrl(x,PLAY_SPELLS[x].kind)}));
  const recipe=h.recipe||"13 级 ＋ 盛放 ＋ 六条基础共鸣";
  const ink=id==="finale"?"ice":h.element;
  const example={id,number:examples.length+1,title:h.name,info:h.description,recipe,element:ink,color:inks[ink][1],
    group:sections[group],role:labels[caster],caster,slots,giftsList,list,known,action,mode,note,level};
  example.search=[example.title,example.info,example.recipe,example.role,inks[ink][0],note,...known.map(x=>x.name),...list.map(x=>x.definition.name)].join(" ");
  examples.push(example);
}
// 每个配方的第一项加持都可以取下对照。没有伪造击杀、经验、冷却或蓄势。
put("finale",0,1,style,"wand.prism hero.dash talent.arc","看第八次杖击。先一圈散开，冰晶从远处折回。","", "tide",9);
put("sunfall",0,0,style,suite,"第二拍从杖尖飞出三枚焰星。随着星芒追敌，火海在落点展开。","", "tide",13);
put("floe",0,1,style,suite,"第二拍在近敌脚下铺霜，六枚冰梭从花心飞出，再朝你折返。","", "tide",13);
put("ripple",0,2,style,suite,"第二拍向三个方向引雷。看看电光怎样在相邻目标间跳跃。","", "tide",13);
put("overture",0,0,style,base,"第八拍，十二道星芒之间还会多出四枚冰锥的碎裂投影。","", "tide",9);
put("afterimage",0,1,"icicle spark","talent.arc evolution.frost.icicle evolution.split.icicle","数到第六拍，看前方两侧的投影怎么铺霜、碎裂。");
put("mirror",1,1,"icicle spark","wand.prism","普通冰锥直飞。另两枚翼弹会穿过敌群，再回来。","", "rank");
put("sparks",1,0,"fireball spark","wand.prism","观察双翼末端。带着火球时，雷弧的两翼也能爆炸。","", "rank");
put("tuning",1,2,"spark spark_bolt","wand.echo","三拍回响升为三路，紫色电弧分别穿过左右两侧。","", "rank");
put("imprint",1,1,"icicle spark","evolution.split.icicle wand.echo","数到第四拍，雷弧出手时也能附带冰锥的裂片。");
put("relay",1,2,"trigger spark","wand.prism","观察第一枚触发弹击中敌人的位置，载荷旁还会多出一对追敌星。","", "rank");
put("flint",1,1,"icicle bolt","wand.rebound evolution.split.icicle","朝前方岩壁试射。留意弹体折射后从墙面分出的三枚飞晶。","", "wall");
put("phoenix",2,0,"icicle","hero.counter evolution.split.icicle","起步的一刻，左右两翼火羽一起掠向前方。","dash");
put("chime",2,1,"icicle","hero.counter evolution.split.icicle","离开冲刺起点，看冰晶怎样跟着你转移，脚下的霜地留在原处。","dash");
put("tempest",2,2,"icicle","hero.counter evolution.split.icicle","朝敌人冲刺。两条分叉电光同时向最靠近你的敌人飞去。","dash");
put("tread",2,0,"thorn spark","hero.ward wand.echo","冲刺方向两侧各有一发法杖首个元素的追踪弹。","dash");
put("stair",2,1,"icicle","hero.dash","看起点的六枚冰针和冲刺路径上的三簇火。","dash");
put("shatter",2,1,"icicle","hero.counter wand.echo","先停火，等幻影靠过来。受击后反射的十枚冰针有两次反弹机会。","counter");
put("vine",3,1,"icicle spark","talent.bloom evolution.split.icicle","看每第三个倒下的敌人，花心会拉住旁边的幻影。","Q");
put("venom",3,0,"thorn spark","talent.bloom","每击败三名敌人，花心都会留下毒沼。","Q");
put("fuse",3,0,"fireball spark","talent.arc","跳电追击下一名敌人时，还会炸开一个火圈。","Q");
put("swallow",3,1,"icicle spark","talent.harvest wand.prism","观察第六次击败。五道飞星先向外发散，随后向角色折返。","Q");
put("circuit",3,2,"spark icicle","talent.arc wand.prism","数到第五次开火，星弧最多再跳四次。");
put("choir",3,2,"spark icicle","hero.ward talent.bloom","击败八名敌人后，三颗星会在身旁绕行。","Q");
put("winter",4,1,"icicle spark","skill.twin wand.echo","按 E 放冰燕。看它们折返到身边后，在消散的位置结冰。","E");
put("sun",4,0,"spark thorn","skill.nova talent.arc","看 Q 的落点。花冠散开的同时，引力井也会把敌人往里拽。","Q");
put("twilight",4,2,"icicle spark","skill.wake evolution.split.icicle","施放 E 时，雷星旁多出两枚冰锥投影。","E");
put("heir",4,1,"spark icicle","hero.ward skill.twin","观察 E 飞行时反向扑进敌群的三枚职业流星。","E");
put("brew",5,0,"spark icicle","potion.flare wand.prism","烈酿的火弹爆开后额外分出四枚火种。","", "rank");
put("vortex",5,2,"bolt icicle","potion.vortex talent.arc","放慢速度看同一点的引力波纹和雷场。三秒后又会选定敌人。");
put("dew",5,1,"icicle spark","potion.dew hero.ward","药效有四秒。扇形冰晶从身后发射，再折返穿过敌阵。");
put("gilded",6,2,"spark icicle","wand.gilt talent.arc potion.luck","注意命中处飞出的金翎。三束金光分开，碰到下一个目标后再跳电两次。");
put("icefall",6,1,"icicle spark","talent.lattice skill.sigil potion.luck","施放 E 后，下一处暴击炸开六枚冰棱。看落点的蓝色雪纹，进入霜地的幻影会减速。","E");
put("parry",6,0,"icicle spark","hero.focus hero.counter","先停火走向右侧。敌人的齿圈合拢时冲刺一次，受到暴击后立刻再冲一次。观察右下角的冲刺冷却。","parry");
put("eclipse",6,0,"spark icicle","potion.luck wand.gilt","在八秒药效内，暴击率升到 100%。看金翎命中处炸开的第二层光环。");
if (examples.length!==35)throw Error("组合数量不符");
export function kit(item,off) {return item.giftsList.filter(id=>!off.includes(id));}

function counts(s,id) {
  const matches=p=>{
    if(p.spellId==="weft."+id||id==="finale"&&p.spellId.startsWith("weft.finale."))return true;
    switch(id){
      case "gilded":return p.spellId==="crit.quill"&&p.weave?.chain===2;
      case "eclipse":return p.spellId==="crit.quill"&&p.explosion?.radius>0;
      case "mirror":return p.spellId==="gift.wand.prism"&&p.weave?.motion==="return";
      case "sparks":return p.spellId==="gift.wand.prism"&&!!p.explosion;
      case "fuse":return p.spellId==="gift.talent.arc"&&!!p.explosion;
      case "shatter":return p.spellId==="gift.hero.counter"&&p.weave?.bounces>0;
      case "winter":return p.spellId==="gift.skill.twin"&&p.weave?.field==="frost";
      case "brew":return p.spellId==="gift.potion.flare"&&p.weave?.split===4;
      default:return false;
    }
  };
  return s.projectiles.filter(matches).length+s.fields.filter(f=>f.spellId==="weft."+id||id==="icefall"&&f.spellId==="crit.icefall").length;
}

export class Showcase extends SpellTrial {
  constructor(item,off=[],studyLevel=item.level) {
    super(item.mode,PRACTICE_WAND,item.slots,kit(item,off),item.caster,studyLevel);
    this.chosen=item;
    this.manual=false;
    this.first=-1;
    this.highlight=0;
    this.emitted=0;
    this.peak=0;
    this.linked=this.read().resonance?.links.some(h=>h.id===item.id)??false;
  }
  step(aim,held,x=0,z=0,action,target){
    const n=this.state.run.tick;
    const {id,action:key}=this.chosen;
    if(!this.manual) {
      if (key==="counter") held=n>207;
      if (key==="parry") {
        held=n>185;
        x=n<36?1:0; z=0;
        if(n===142 || n===169){ x=n===142 ? 1:-1; action="dash"; }
      }
      if (key==="dash") {
        if(n%174===34) { action="dash"; x=n%348<174?1:-1;z=0; }
      } else if ((key==="E"||key==="Q") && (n===48||n===227||n===348)) {
        action=key;
      }
    }
    const oldDash=this.state.player.dashCooldown;
    const thrown=this.state.nextProjectileId;
    const events=super.step(aim,held,x,z,action,target);
    if(id==="parry"&&oldDash>.05&&this.state.player.dashCooldown===0&&this.state.player.alive&&
       events.some(e=>e.type==="player-hit"&&e.critical)){
      this.emitted++;
      if(this.first<0)this.first=this.state.time;
      this.peak=1;
      this.highlight=this.state.time+.85;
    }
    const nItems=counts(this.state,id);
    if (nItems && thrown<this.state.nextProjectileId) {
      const newObjects={projectiles:this.state.projectiles.filter(p=>p.id>=thrown),fields:this.state.fields.filter(f=>f.id>=thrown)};
      const batch=counts(newObjects,id);
      if (batch) {
        this.highlight=this.state.time+.54;
        this.emitted+=batch;
        if(this.first<0)this.first=this.state.time;
      }
    }
    this.peak=Math.max(this.peak,nItems);
    return events;
  }
}

/** 只用玩家可能发出的输入做固定步演示，不为演出添加技能或伤害。 */
export function measure(item,off=[]) {
  const trial=new Showcase(item,off);
  const max=60*8;
  for (let i=0;i<max;i++){
    const p=trial.state.player.position;
    const target=item.mode==="tide"?nearest(trial.state,p):undefined;
    const aim=target?{x:target.x-p.x,y:0,z:target.z-p.z}:{x:1,y:0,z:0};
    trial.step(aim,true,0,0,undefined,target?{...target,y:0}:undefined);
  }
  const read=trial.read();
  return {id:item.id,title:item.title,enabled:trial.linked,first:+trial.first.toFixed(3),emitted:trial.emitted,
    peak:trial.peak,damage:+read.damage.toFixed(1),kills:read.kills,shots:read.casts,health:read.hp,crits:read.critical?.outgoing,received:read.critical?.incoming};
}
