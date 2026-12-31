import { spawnEnemy, vec3, type CombatState, type EnemyState, type EnemyDefinition } from "@spellweft/combat-core";
import { SKELETON_ARCHER } from "@spellweft/game-data";
import type { Riposte, DodgeWindow } from "../../game/draft/riposte";

export type Form = "line" | "area" | "fan";
export interface DrillReadout {
  active: Form;
  marked: readonly Form[];
  signal?: DodgeWindow;
  count: number;
  message: string;
  returned: boolean;
  total: number;
}

const bolt={damage:5,speed:14,radius:.31,lifetime:1.53};
const common={damage:5,windup:1.04,cooldown:.6,minRange:0,maxRange:25,recovery:1.72};
const tutor: EnemyDefinition={
  ...SKELETON_ARCHER, name:"守镜弓手", maxHp:4000, speed:0, xp:0,
  ai:{...SKELETON_ARCHER.ai,aggroRange:34,leashRange:36,knockbackResist:1,hurtStagger:0,patrol:false},
  // 让上一发先离场。同一位弓手按 Combat 的组合顺序出招，不在画面层凭空判定成功。
  attacks:[
    {...common,id:"trial.arrow",kind:"shoot",shape:"line",telegraphRadius:12,radius:bolt.radius,projectile:bolt},
    {...common,id:"trial.mark",kind:"aoe",shape:"ring",radius:1.46,telegraphRadius:1.46},
    {...common,id:"trial.fan",kind:"barrage",shape:"fan",telegraphRadius:12,radius:bolt.radius,projectile:bolt,
      count:3,spread:.29},
  ],
};

/** 试法庭专属练习，记录留在当前场次内。三枚印记分别要求真正闪过三种攻击。 */
export class RiposteDrill {
  private tutor?: EnemyState;
  private active: Form="line";
  private marked: Form[]=[];
  private count=0;
  private fired?: number;
  private outcome?: string;
  private succeeded=false;
  private dashed=false;
  private guideZ=0;

  refill(s: CombatState): void {
    if (!this.tutor?.alive) {
      this.tutor=spawnEnemy(s,tutor,vec3(4.6,0,0));
      this.outcome=undefined;
    }
  }

  /** 点击屏幕上的冲刺键时，持续给出朝场内的横移方向。键盘移动随时接管。 */
  lateral(s: CombatState, dash: boolean, steering: boolean, dt: number) {
    if (steering || s.player.dashTimer<=dt) this.guideZ=0;
    if (dash && !steering && s.player.dashCooldown<=dt) this.guideZ=s.player.position.z>0 ? -1 : 1;
    return this.guideZ;
  }

  advance(s: CombatState, first: number, returned: boolean) {
    for (let i=first;i<s.events.length;i++){
      const e=s.events[i];
      if (e.type==="enemy-telegraph" && e.enemyId===this.tutor?.id) {
        this.active=e.attack==="aoe" ? "area" : e.attack==="barrage" ? "fan" : "line";
        this.fired=undefined;
        this.outcome=undefined;
        this.dashed=this.succeeded=false;
      } else if (e.type==="player-dash") this.dashed=true;
      else if (e.type==="player-hit") this.outcome=this.active==="area" ?
        "受击了，脚下的圈亮起时往外冲" : "受击了，沿着来弹的侧面冲刺";
      else if (e.type==="enemy-fired" || e.type==="enemy-aoe") this.fired=s.time;
    }
    if (returned && !this.succeeded) {
      this.count++;
      this.succeeded=true;
      if (!this.marked.includes(this.active)) this.marked=[...this.marked,this.active];
      this.outcome=this.marked.length===3 ? "三式齐全，试试换杖回击" : "反击成功";
    }
    if (!this.outcome && this.fired!==undefined && s.time-this.fired>.4 &&
        !s.projectiles.some(p=>p.owner==="enemy" && p.alive)) {
      this.outcome=this.dashed ? "躲开了，再晚一点冲刺" : "走位避开了，试着在亮起时冲刺";
    }
  }

  read(play: Riposte, available:boolean): DrillReadout {
    const signal=play.signal;
    const prompt=signal==="leave" ? "现在冲出标记圈" : signal==="side" ? (play.axis==="A/D" ? "按 A 或 D 横闪" : "按 W 或 S 横闪") :
      this.active==="area" ? "等圈快落下再冲出" : "等来弹靠近再横闪";
    return { active:this.active,marked:this.marked,count:this.count,signal,
      message:available ? this.outcome??prompt : "请先装入能施放的投射法术",
      returned:this.succeeded, total:3 };
  }
}
