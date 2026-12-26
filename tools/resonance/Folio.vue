<template>
 <div class="atlas" :style="{'--ink':selected.color}" :class="{theatre}">
  <header class="mast">
   <div class="brand"><svg viewBox="0 0 54 54" fill="none" aria-hidden="true" stroke="currentColor" stroke-width="1.2"><circle cx="27" cy="27" r="21" stroke-dasharray="1 4"/><circle cx="27" cy="27" r="18"/><path d="M27 1L32 17L43 12L37 22L53 27L37 32L43 42L32 37L27 53L22 37L11 42L17 32L1 27L17 22L11 12L22 17Z"/><path fill="currentColor" d="M27 8Q25 26 12 27Q25 28 27 46Q29 28 42 27Q29 26 27 8Z"/></svg>
    <div>咒织<span>SPELLWEFT</span></div>
   </div>
   <div class="head-name">共鸣图鉴<small>{{ examples.length }} 种联动</small></div>
   <div class="tools"><button class="plain" @click="surprise"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h3c5 0 7 12 12 12h3m-4 4 4-4-4-4M3 18h3c1.8 0 2.9-1.3 4-3m4-6c1.1-2 2.4-3 4-3h3m-4-4 4 4-4 4"/></svg>随机一组</button>
    <button class="plain" aria-haspopup="dialog" @click="guide">操作说明</button></div>
  </header>
  <main>
   <aside>
    <header>
     <label class="search"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="7"/><path d="m16 16 6 6"/></svg><input v-model.trim="keyword" type="search" placeholder="查找法术、加持、角色…" aria-label="查找配方"><span>{{ choices.length }}</span></label>
     <div class="sections"><button v-for="g in ['全部',...sections]" :key="g" @click="group=g" :aria-pressed="group===g">{{ g }}</button></div>
    </header>
    <div class="catalog" ref="catalog" role="group" aria-label="共鸣配方" @keydown="walk">
     <button class="entry" v-for="item in choices" :key="item.id" :data-link="item.id" :aria-pressed="item===selected" @click="visit(item)" :style="{'--color':item.color}">
       <span class="num">{{ label(item.number) }}</span>
       <img v-if="glyph[item.id]" :src="glyph[item.id]" alt="">
       <GiftSeal v-else :gift="item.list[0].face"/>
       <span class="item-name">{{ item.title }}<small>{{ item.group }}　/　{{ item.role }}</small></span>
       <i v-if="seen.has(item.id)" aria-label="已触发" title="已实际触发">✦</i>
     </button>
     <div v-if="!choices.length" class="empty">没有找到配方<button @click="keyword='';group='全部'">查看全部</button></div>
    </div>
    <footer>已触发 <b>{{ seen.size }}</b> / {{ examples.length }} <span>本次浏览</span></footer>
   </aside>
   <section class="stage" :data-id="selected.id" :data-ready="ready" :data-proof="proven">
    <header class="heading">
     <div class="sequence">{{ label(selected.number) }}<i></i></div>
     <h1>{{ selected.title }}</h1>
     <div class="role"><b>{{ selected.role }}</b><small>练习等级 {{ selected.level }}</small></div>
     <div class="arrows">
       <button @click="jump(-1)" aria-label="上一组" title="上一组 · ←">‹</button>
       <button @click="jump(1)" aria-label="下一组" title="下一组 · →">›</button>
     </div>
    </header>
    <div class="viewport">
     <canvas ref="surface" tabindex="0" aria-label="立体试法场，WASD 移动，E 与 Q 施法"
       @pointerdown.prevent="aim($event,true)" @pointermove="aim($event,false)" @pointerup="scene?.release()" @pointercancel="scene?.release()" @lostpointercapture="scene?.release()" />
     <div class="status" aria-live="polite" :class="{lit: flashing, muted:!active}"><span>✦</span>
        {{ !active ? "搭配未生效" : proven ? selected.title+" 已触发" : "等待触发" }}</div>
     <div class="score"><div><span>实伤</span><strong>{{ Math.round(reading?.damage||0) }}</strong></div>
      <div class="count-casts"><span>出手</span><strong>{{ reading?.casts||0 }}</strong></div>
      <div class="count-crit" :class="{counter:selected.id==='parry'}"><span>{{selected.id==='parry'?'受暴':'暴击'}}</span><strong>{{ (selected.id==='parry'?reading?.critical?.incoming:reading?.critical?.outgoing)||0 }}</strong></div>
      <div><span>击败</span><strong>{{ reading?.kills||0 }}</strong></div>
     </div>
     <div class="legend"><span>{{ modeName }}</span><span>{{ manual?"自由操作":"循环演示" }}</span></div>
     <div class="actions"><button v-for="key in keys" :key="key" :disabled="!ready||holding||!!reading?.cooldowns?.[key]"
        @click="ability(key)" :aria-label="key==='dash'?'冲刺':key">
        <kbd>{{ key==="dash"?"Shift":key }}</kbd>
        {{ reading?.cooldowns?.[key] ? reading.cooldowns[key].toFixed(1)+"s" : key==="dash"?"冲刺":key==="E"?"技能":"绝技" }}
        </button></div>
     <div v-if="!ready||err" class="shade"><p>{{ err ? '当前设备未能启用 WebGL，打开硬件加速后再试。' : '正在点亮观星台…' }}</p><button v-if="err" @click="initialize">重试</button></div>
     <div class="clock" aria-hidden="true"><i :style="{width:Math.min(100,seconds*12.5)+'%'}"></i></div>
    </div>
    <nav aria-label="演示控制">
       <button @click="pause()" id="pause" :disabled="!ready" :aria-pressed="holding">
        <svg v-if="holding" viewBox="0 0 20 20" aria-hidden="true"><path d="M5 3l11 7-11 7z"/></svg>
        <svg v-else viewBox="0 0 20 20" aria-hidden="true"><path d="M6 3v14m8-14v14"/></svg>{{ holding?"继续":"暂停" }}</button>
       <button @click="replay" id="again" :disabled="!ready"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5v6h6M4 11a8 8 0 1 1 2 7"/></svg>重放</button>
       <button id="slow" @click="speed" :aria-pressed="slow">慢放 ×¼</button>
       <button id="drive" @click="switchDrive" :aria-pressed="manual">{{ manual?'自动演示':'自己操作' }}</button>
       <button @click="wide" id="wide" :aria-pressed="theatre"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 9V3h6m6 0h6v6M3 15v6h6m6 0h6v-6"/></svg>{{ theatre?'返回':'大画面' }}</button>
    </nav>
    <section class="key-row">
      <article><div class="row-title"><b>{{ selected.recipe }}</b></div><p>{{ selected.info }}</p>
        <div class="look"><i>✧</i>{{ selected.note }}</div>
      </article>
      <button class="compare" id="compare" @click="compare" :aria-pressed="!!off.length">{{ off.length?'恢复整组':'去掉关键加持' }}</button>
    </section>
    <section class="build" aria-label="装备搭配">
      <div class="wand"><small>法杖牌序</small><div class="icons"><div v-for="(s,i) in selected.known" :key="i" :title="s.name"><img :src="s.icon" :alt="s.name"><sub>{{i+1}}</sub></div></div></div>
      <div class="gifts"><small>可点选加持　<span>{{ off.length?'重装后恢复对应联动':'取下一项，观察变化' }}</span></small>
       <div><button v-for="g in selected.list" :key="g.definition.id" :data-trait="g.definition.id" @click="toggle(g.definition.id)"
        :aria-pressed="!off.includes(g.definition.id)" :title="g.definition.description">
        <GiftSeal :gift="g.face"/>{{ g.definition.name }}</button></div>
      </div>
    </section>
    <div v-if="theatre" class="foot">{{selected.note}}</div>
   </section>
  </main>
  <dialog id="how" ref="help" @close="restore">
   <div><h2>先看一轮，再拆开试</h2><button @click="help.close()" aria-label="关闭">×</button></div>
   <p>每页都是一套能在《咒织》里组出的配方。演示从头计拍，按需要自动冲刺、施放技能或等待受击。八秒后重新开始。</p>
   <p>左上角的星光来自本次模拟中新出现的投射物、持续场或暴击返还的冲刺。右上角为整组实伤、出手、暴击与击败数。「逆刃回光」页显示受暴击次数。每把杖的盛放进度只按有效出弹计算。</p>
   <p>选「去掉关键加持」会从头运行同样的场景。你也可以点任意加持，比较恢复它前后发生的变化。</p>
   <dl><dt>← →</dt><dd>翻看配方</dd><dt>空格 / R</dt><dd>暂停或继续 / 从头重放</dd>
    <dt>V / Esc</dt><dd>展开 / 收起大画面</dd><dt>W A S D</dt><dd>移动，Shift 冲刺，E 与 Q 施法</dd>
    <dt>鼠标左键</dt><dd>在场内按住连射，松开回到自动瞄准</dd></dl>
   <p>静音单文件。使用 RC18 的战斗与绘制程序，不读取冒险存档。本次浏览的触发记录在关闭页面后清空。</p>
   <details><summary>许可与署名</summary><pre v-text="licenses"></pre></details>
  </dialog>
 </div>
</template>
<script setup>
import { ref, shallowRef, computed, reactive, nextTick, onMounted, onBeforeUnmount } from "vue";
import { examples,sections,Showcase } from "./examples.js";
import GiftSeal from "@web/ui/draft/GiftSeal.vue";
import { spellIconUrl } from "@web/game/spellIcons";
const glyph=Object.fromEntries(Object.entries({
  finale:"double",sunfall:"fireball",floe:"icicle",ripple:"spark",overture:"bolt",
  afterimage:"triple",mirror:"icicle",sparks:"fireball",relay:"trigger",
  phoenix:"ember_skein",chime:"icicle",tempest:"spark",vine:"spore",venom:"thorn",
  fuse:"fireball",swallow:"bolt",circuit:"spark_bolt",winter:"icicle"
}).map(([id,x])=>[id,spellIconUrl("spell."+x,"projectile")]));
import { TrialScene } from "@web/hub/trial/trialScene";
const licenses=document.querySelector("#notices").textContent.trim();
const initial=location.hash.slice(1);
const selected=shallowRef(examples.find(item=>item.id===initial)??examples[0]);
const group=ref("全部"),keyword=ref(""),off=ref([]),theatre=ref(false);
const catalog=ref(),help=ref(),surface=ref();
const seen=reactive(new Set());
const holding=ref(false),manual=ref(false),slow=ref(false),ready=ref(false),err=ref(false);
const reading=shallowRef(null),seconds=ref(0),active=ref(true),proven=ref(false),flashing=ref(false);
const keys=["dash","E","Q"];
const choices=computed(()=>examples.filter(x=>(group.value==="全部"||x.group===group.value)&&(!keyword.value||x.search.includes(keyword.value))));
const modeName=computed(()=>({rank:"纵列",tide:"群潮",wall:"岩壁",orbit:"包围"})[selected.value.mode]);
const label=i=>String(i).padStart(2,"0");
let scene, sample, frame=0,beforeHelp=false;
function cancelReplay(){if (frame) cancelAnimationFrame(frame);frame=0;}
function refresh(v) {
  if(!sample) return;
  reading.value=v;
  seconds.value=sample.state.time;
  active.value=!!v?.resonance?.links.some(x=>x.id===selected.value.id);
  proven.value=sample.first>=0;
  if(proven.value) seen.add(selected.value.id);
  flashing.value=proven.value && sample.highlight>seconds.value;
  if(!holding.value && !frame && (v.defeated||(!manual.value && seconds.value>=8))) {
    frame=requestAnimationFrame(()=>{frame=0;if(!holding.value&&!document.hidden) replay()});
  }
}
function replay() {
  if (!scene || !ready.value) return;
  cancelReplay();
  sample=new Showcase(selected.value,off.value);
  sample.manual=manual.value;
  scene.reset(sample);scene.auto=true;
  scene.slow=slow.value;
  scene.paused=holding.value=false;
}
function initialize(){
  ready.value=false;err.value=false;
  cancelReplay();
  scene?.dispose();scene=undefined;
  try{
    sample=new Showcase(selected.value,off.value);
    scene=new TrialScene(surface.value,sample,null,refresh,"high",sample.caster,undefined,success=>{
      if(!success) {err.value=true;scene?.dispose();scene=undefined;return}
      ready.value=true;
      if(help.value?.open) scene.paused=true;
    });
    scene.auto=true;
    scene.slow=slow.value;
    sample.manual=manual.value;
  }catch(error){err.value=true;console.error(error)}
}
function visit(item){
  if (!item) return;
  selected.value=item;off.value=[];manual.value=false;
  if (ready.value)replay();
  else if(scene) {sample=new Showcase(item);scene.reset(sample)}
  nextTick(()=>{
    const el=catalog.value?.querySelector('[aria-pressed="true"]');
    if (!el||theatre.value)return;
    const b=el.getBoundingClientRect(),p=catalog.value.getBoundingClientRect();
    if (p.width<650 && innerWidth>860){
      if(b.top<p.top)catalog.value.scrollTop+=b.top-p.top;
      else if(b.bottom>p.bottom)catalog.value.scrollTop+=b.bottom-p.bottom;
    } else if(b.left<p.left || b.right>p.right)catalog.value.scrollLeft+=b.left-p.left-15;
  })
}
function jump(step){
  const list=choices.value.length?choices.value:examples;
  const at=list.indexOf(selected.value);
  visit(list[at<0?(step<0?list.length-1:0):(at+step+list.length)%list.length]);
}
function surprise(){
  group.value="全部";keyword.value="";
  let list=examples.filter(x=>x!==selected.value&&!seen.has(x.id));
  if(!list.length)list=examples.filter(x=>x!==selected.value);
  visit(list[Math.floor(Math.random()*list.length)]);
}
async function walk(e) {
  if(!["ArrowUp","ArrowDown","ArrowLeft","ArrowRight"].includes(e.key))return;
  e.preventDefault();e.stopPropagation();
  jump(["ArrowUp","ArrowLeft"].includes(e.key)?-1:1);
  await nextTick();catalog.value.querySelector('[aria-pressed=true]')?.focus({preventScroll:true});
}
function toggle(id) {
  off.value=off.value.includes(id)?off.value.filter(t=>t!==id):[...off.value,id];
  if(ready.value)replay();else if(scene){sample=new Showcase(selected.value,off.value);scene.reset(sample)}
}
function compare(){
  if(off.value.length){
    off.value=[];
    if(ready.value)replay();else if(scene){sample=new Showcase(selected.value);scene.reset(sample)}
  }else toggle(selected.value.giftsList[0])
}
function pause(to=!holding.value) {
  if(!scene||!ready.value)return;
  cancelReplay();scene.suspendInput();scene.paused=holding.value=to;
}
function speed(){slow.value=!slow.value;if(scene)scene.slow=slow.value}
function switchDrive(){ manual.value=!manual.value; if(sample) sample.manual=manual.value; if(!manual.value)replay();else pause(false); }
function wide(){theatre.value=!theatre.value;scene?.suspendInput();surface.value?.focus({preventScroll:true})}
function guide(){beforeHelp=holding.value;pause(true);help.value.showModal()}
function restore(){pause(beforeHelp)}
function ability(key){
  if(!ready.value || !scene || holding.value)return;
  if(!manual.value) {manual.value=true;sample.manual=true}
  scene.use(key);
}
function aim(e,fire){
  if(!scene || holding.value || !ready.value)return;
  if(fire){surface.value.focus({preventScroll:true});if (!manual.value){manual.value=true;sample.manual=true}}
  if(fire||manual.value)scene.point(e,fire);
}
function key(e) {
  const code=e.code;
  if (e.type==="keyup"){scene?.key(code,false);return}
  if (e.ctrlKey||e.altKey||e.metaKey||e.isComposing||e.defaultPrevented||help.value.open) return;
  if(e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
  if(e.target instanceof HTMLButtonElement && code==="Space")return;
  if (code==="Escape"&&theatre.value){e.preventDefault();if (!e.repeat) wide();return}
  if (code==="ArrowLeft"||code==="ArrowRight"){e.preventDefault();if(!e.repeat) jump(code==="ArrowLeft"?-1:1);return}
  if(code==="KeyV") {e.preventDefault();if(!e.repeat)wide();return}
  if(!scene||!ready.value)return;
  if(code==="Space"){e.preventDefault();if(!e.repeat)pause();return}
  if(code==="KeyR"){e.preventDefault();if(!e.repeat)replay();return}
  if(!holding.value&&["KeyW","KeyA","KeyS","KeyD"].includes(code)){
    if (!manual.value){manual.value=true;sample.manual=true}
    scene.key(code,true);
  }
  if(e.repeat)return;
  if(code==="KeyE"||code==="KeyQ"){e.preventDefault();ability(code.slice(3))}
  if(code.startsWith("Shift") && scene.steering()) ability("dash");
}
function close(){
  cancelReplay();scene?.dispose();scene=undefined;
  window.removeEventListener("keydown",key);window.removeEventListener("keyup",key)
}
onMounted(()=>{initialize();window.addEventListener("keydown",key);window.addEventListener("keyup",key)});
onBeforeUnmount(close);
</script>
<style>
:root { color-scheme:dark; --linen:#fff1ce; --gold:#ebc380; --mint:#9be0ce; --muted:#91aeb5; --sep:#3d555b; --bg:#08151e;
 --title:"STKaiti","KaiTi","Palatino Linotype",Georgia,serif; --text:"Microsoft YaHei UI","PingFang SC","Noto Sans CJK SC",sans-serif; }
*{ box-sizing:border-box; scrollbar-color:#426369 transparent; scrollbar-width:thin }
body{margin:0;background:#06121a; color:#e8f2f0; font:14px/1.5 var(--text); font-variant-numeric:tabular-nums }
button,input{color:inherit;font:inherit;border:none;background:none;margin:0}
button{display:inline-flex;align-items:center;justify-content:center;gap:7px;cursor:pointer;padding:7px 12px;min-height:32px;transition:background .16s,color .16s, border-color .16s}
button:hover:not(:disabled){color:var(--linen); background:#a2e1d50e}
button:disabled{opacity:.68;cursor:default}
button:focus-visible,canvas:focus-visible,input:focus-visible{outline:2px solid var(--mint);outline-offset:-2px}
input{padding:0;min-width:0}
button svg:not(.gift-seal), label svg{width:17px;height:17px;fill:none;stroke:currentColor;stroke-linejoin:round;stroke-linecap:round;stroke-width:1.7;flex:none}
.atlas{height:100dvh;min-height:555px;overflow:hidden;display:flex;flex-direction:column;max-width:2000px;margin:auto;
 --gutter:clamp(17px,2.6vw,47px);--gap:clamp(18px,2.4vw,42px);padding:0 var(--gutter) clamp(12px,2.2vh,32px);
 background:radial-gradient(ellipse at 22% 0,#13394196,transparent 47%),radial-gradient(ellipse at 75% 100%,#162b365b,transparent 60%),#07151e}
.mast,.tools,.brand,.head-name,.search,.sections,.heading,.arrows,.status,.score,.actions,nav,.key-row,.build,.gifts>div,.icons,.row-title{display:flex;align-items:center}
.mast{flex:none;gap:22px;color:var(--gold);min-height:clamp(62px,8vh,92px);border-bottom:1px solid #e1c48554}
.brand{gap:10px}.brand svg{width:48px;height:48px}
.brand div{font:700 25px/1 var(--title);letter-spacing:.2em;color:var(--linen)}
.brand span{display:block;font:700 10px/1.1 Georgia;letter-spacing:.21em;color:var(--gold);margin-top:6px}
.head-name{display:flex;gap:15px;line-height:1;padding-left:24px;border-left:1px solid var(--sep);font:700 21px var(--title);color:var(--linen);letter-spacing:.12em}
.head-name small{color:var(--muted);font:500 12px var(--text);letter-spacing:.07em}
.tools{margin-left:auto;gap:10px}.tools button{font-size:14px;color:var(--linen);border:1px solid #8b9f984b;border-radius:6px}
main{display:grid;grid-template-columns:clamp(238px,21vw,329px) minmax(0,1fr);gap:var(--gap);min-height:0;flex:1}
aside{min-height:0;display:grid;grid-template-rows:auto 1fr auto;padding-right:var(--gap);margin-right:calc(var(--gap)*-.28);border-right:1px solid #6581844f}
aside header{padding-block:clamp(15px,2.4vh,32px) 10px}
.search{height:38px;padding-inline:10px;gap:9px;background:#030b1466; color:#b3c8cc; border:1px solid #88adaa59;border-radius:6px}
.search input{flex:1;line-height:36px;outline:none;color:white}
.search input::placeholder{color:#90a7af}.search:focus-within{border-color:var(--mint)}
.search span{font:italic 15px Georgia}
.sections{margin-top:12px;display:grid;grid-template-columns:repeat(4,1fr);gap:2px 1px;}
.sections button{padding:3px 8px;font-size:13px;color:#b7c9cd;min-height:29px;white-space:nowrap}
.sections button[aria-pressed=true]{color:var(--gold);background:linear-gradient(0deg,#dcbe7722,transparent);box-shadow:inset 0 -1px #ddb162}
.catalog{min-height:0;overflow-y:auto;overscroll-behavior:contain}
.entry{position:relative;width:100%;gap:12px;padding:12px 9px;border-bottom:1px solid #6c8a8933;justify-content:flex-start;text-align:left}
.entry img,.entry .gift-seal{width:clamp(30px,4.4vh,43px);height:auto;filter:drop-shadow(0 0 5px #6996d252)}
.entry .num {color:#97b3b1;font:italic 14px Georgia}.item-name{font:700 17px/1.23 var(--title);color:#d7e5e6}
.entry small{display:block;font:12px/1.35 var(--text);margin-top:3px;color:var(--muted)}
.entry[aria-pressed=true]{background:linear-gradient(90deg,#4f8e883e,#3063631b);box-shadow:inset 2px 0 var(--color)}
.entry[aria-pressed=true] .item-name,.entry[aria-pressed=true] .num,.entry i{color:var(--color)}
.entry i{margin-left:auto;font-style:normal}
aside footer{color:#afc5c7;border-top:1px solid var(--sep);padding-top:13px;font-size:13px}
aside footer span{float:right;color:#92a9ae}footer b{color:var(--mint)}
.empty{text-align:center;padding-block:3em;color:var(--muted)}.empty button{display:block;margin:auto;color:var(--gold)}
.stage{display:grid;grid-template-rows:auto minmax(220px,1fr) auto auto auto;min-height:0;min-width:0;align-content:start}
.heading{gap:16px;padding:clamp(10px,2vh,26px) 0;min-height:66px}
h1{margin:0;font:700 clamp(30px,3.05vw,52px)/1.1 var(--title);color:var(--linen);letter-spacing:.075em}
.sequence{color:var(--ink);font:italic 400 clamp(24px,2.3vw,38px) Georgia;display:flex;gap:16px;align-items:center}
.sequence i{height:1px;width:clamp(18px,2.1vw,38px);display:block;background:currentColor;position:relative}
.sequence i::after{content:"";position:absolute;right:0;top:-2px;width:5px;height:5px;background:currentColor;transform:rotate(45deg)}
.role{display:flex;align-items:baseline;gap:10px;color:var(--ink);border-left:1px solid var(--sep);padding-left:16px}
.role small{color:var(--muted);font-size:12px}
.arrows{margin-left:auto;gap:9px}.arrows button{padding:0 0 4px;color:var(--gold);font:26px/1 Georgia;width:36px;height:34px;border:1px solid #78918c63;border-radius:8px 2px}
.viewport{position:relative;min-height:0;background:#102e36;isolation:isolate;overflow:hidden;
 border:1px solid #ccaf72b8;border-radius:17px 5px;box-shadow:0 10px 30px #020c133d}
.viewport::after{content:"";position:absolute;inset:0;pointer-events:none;box-shadow:inset 0 0 44px #0009,inset 0 0 0 4px #11201c5a,inset 0 0 0 5px #ffdb9f40;}
canvas{display:block;outline:none;position:absolute;inset:0;width:100%;height:100%;cursor:crosshair;touch-action:none}
.score,.status,.legend,.actions,.clock{position:absolute;z-index:1}
.score,.status,.legend,.clock{pointer-events:none}
.status{top:17px;left:16px;background:linear-gradient(100deg,#03131bf5,#06111ca8);padding:5px 13px 6px 10px;gap:7px;
  border-left:2px solid currentColor;color:var(--ink);font-size:14px;text-shadow:0 1px 3px #000;transition:background .22s}
.status span{font-size:17px}.status.lit{background:#0c2933ed;box-shadow:0 0 15px #86cebb52}.status.muted{color:#d6c7be}
.score{right:14px;top:15px;gap:18px;background:#05111bcc;padding:6px 13px;border-radius:3px 9px}
.score span{color:#c3d4d4;font-size:12px;margin-right:6px}.score strong{font:700 18px var(--title);color:var(--linen)}
.legend{display:flex;gap:14px;bottom:18px;left:19px;text-shadow:1px 1px 4px #000,0 0 6px #000;color:#c6e6e0;font-size:13px}
.legend span+span{border-left:1px solid #abc8c778;padding-left:14px}
.actions{bottom:17px;right:16px;gap:6px}
.actions button{background:#021520e8;border:1px solid #c2a970ac;border-radius:5px;padding:5px 10px 5px 6px;color:#f6e9bf;min-width:72px;font-size:13px}
.actions kbd{background:#b6becc25;border:1px solid #c4bd9e73;border-radius:3px;padding-inline:4px;font:600 13px/1.4 Georgia}
.actions button:hover:not(:disabled){background:#1c3b40}
.clock{left:7px;right:6px;bottom:5px;opacity:.85}.clock i{display:block;height:2px;background:var(--ink);box-shadow:0 0 4px var(--ink)}
.shade{position:absolute;inset:0;display:grid;place-content:center;background:#061520bc;text-align:center;z-index:4;color:var(--linen);font:21px var(--title)}
nav{padding-block:7px;border-bottom:1px solid var(--sep);gap:.55em}nav button{font-size:14px;color:#c9dfdf}
nav button[aria-pressed=true]{color:var(--ink)}
#wide{margin-left:auto}#pause{padding-left:0}#drive{color:var(--gold)}
.key-row{min-height:0;gap:18px;justify-content:space-between;margin:clamp(13px,1.85vh,26px) 0}
article p{margin:4px 0;font-size:15px}
.row-title{color:var(--ink);gap:8px;font-size:15px;letter-spacing:.018em}
.look{color:#abc5c7;font-size:13px}.look i{font:16px/1 Georgia;color:var(--gold);margin-right:.5em}
.compare{flex:none;color:#122028;background:linear-gradient(125deg,#ffdda3,#eabe70);border:1px solid #f8e6b7;box-shadow:inset 0 0 0 2px #3b2b1560;
  border-radius:8px 2px;font-weight:700;padding:11px 18px}
.compare:hover:not(:disabled){background:#ffe8ae;color:#0b1e25}.compare[aria-pressed=true]{background:#92dfc8;border-color:#dcfff5}
.build{gap:22px;align-items:start;border-top:1px solid #61878448;padding-top:14px}
.wand{padding-right:20px;min-width:118px;border-right:1px solid #68888559}
.build small{display:block;font-size:13px;color:#cedee2;margin-bottom:6px}.build small span{color:var(--muted)}
.icons,.gifts>div{gap:7px;flex-wrap:wrap}.icons{flex-wrap:nowrap}.icons img{width:36px;display:block}
.icons>div{position:relative}.icons sub{position:absolute;bottom:-1px;right:-3px;font:12px Georgia;color:#ffd38c;background:#03111cbd;line-height:1.1;padding:1px 3px}
.gifts button{border-radius:6px;background:#16303998;padding:4px 10px 4px 6px;border:1px solid #59857c99;color:#e1efe7;font:14px var(--text)}
.gifts button[aria-pressed=false]{opacity:.68;text-decoration:line-through;filter:grayscale(.88)}
.gifts button svg{width:26px;height:26px}.gifts button:hover{border-color:var(--mint)}
.foot{font-size:14px;margin:auto;color:#aac9c8;padding-top:8px}
dialog{width:min(570px,92vw);color:#daece8;background:#102632;padding:clamp(16px,3vw,33px);border:1px solid #d7b872aa;border-radius:16px 4px;max-height:86dvh;overflow:auto}
dialog::backdrop{background:#010814db}dialog div{display:flex;justify-content:space-between}
dialog h2{margin:0;color:var(--linen);font:700 25px var(--title)}
dialog button{font-size:26px;line-height:1;padding:.1em .32em;color:var(--gold)}
dialog dl{display:grid;grid-template-columns:auto 1fr;gap:10px 19px;padding-block:14px;border-block:1px solid #89bdb344}
dialog dt{color:var(--gold);font-weight:700}dd{margin:0}dialog pre{font-size:11px;white-space:pre-wrap;overflow-wrap:anywhere}summary{cursor:pointer;color:var(--gold)}
.theatre .mast,.theatre aside,.theatre .key-row,.theatre .build{display:none}.theatre main{height:100%;display:grid;grid-template-columns:100%;grid-template-rows:100%}
.theatre .stage{grid-template-rows:auto minmax(200px,1fr) auto auto}
.score .count-crit strong{color:#ffdc85}.score .counter strong{color:#ffa585}
@media(max-width:1050px) and (min-width:861px),(max-width:602px) { .score .count-casts{display:none} }
@media(max-width:380px) { .score>div:last-child{display:none} }
@media(max-width:1210px),(max-height:755px){
 .atlas{--gutter:18px;--gap:20px}.mast{min-height:56px}.brand svg{width:42px;height:42px}
 .heading{min-height:53px;padding-block:9px}h1{font-size:30px}nav{padding-block:4px}
 .key-row{margin:10px 0}.key-row p,.row-title{font-size:14px}.build{gap:15px;padding-top:9px}
 .wand{padding-right:14px}.icons img{width:32px}.entry{gap:9px;padding-block:9px}.entry .num{font-size:13px}.item-name{font-size:16px}
 .gifts button{font-size:13px;padding:3px 7px}.gifts button svg{width:22px;height:22px}
 .gifts>div{gap:5px}.sections button{font-size:12px}
}
@media(min-width:861px) and (max-height:645px){
 .atlas{height:auto;min-height:100dvh;overflow:auto}
 main{min-height:0}.stage{grid-template-rows:auto minmax(275px,1fr) auto auto auto}.theatre .stage{min-height:95dvh}
 aside{height:calc(100dvh - 76px);min-height:480px}article p{margin-block:2px}.compare{padding:8px 12px}
}
@media(max-width:860px) {
 .atlas{height:auto;min-height:100dvh;overflow:visible;padding:0 clamp(10px,2.5vw,18px) 18px}
 .mast{gap:9px}.head-name{font-size:16px;padding-left:12px;letter-spacing:.04em}.head-name small,.brand span{display:none}.brand svg{width:32px;height:32px}.brand div{font-size:19px}
 .tools{gap:6px}.tools button{padding:3px 8px;font-size:12px}.tools svg{display:none}
 main{display:flex;flex-direction:column;justify-content:start;gap:3px}
 aside{display:block;border:none;margin:0;padding:0;min-width:0}
 aside header{padding:9px 0 4px;display:flex;align-items:center;gap:7px}
 .search{width:29%;min-width:170px;font-size:13px;height:32px}.search input{line-height:26px}
 .sections{display:flex;flex:1;margin:0;gap:1px;overflow-x:auto}.sections button{padding-inline:7px}
 .catalog{display:flex;overflow-x:auto;overflow-y:hidden;max-width:100%;gap:3px;scrollbar-width:thin}
 .entry{flex:0 0 auto;width:auto;padding:6px 11px;gap:7px;min-height:43px}
 .entry .num,.entry small,footer{display:none}.entry img,.entry .gift-seal{width:23px}.entry .item-name{font-size:15px}
 .stage{grid-template-rows:auto minmax(265px,50vh) auto auto auto}
 .heading{gap:12px}.role{display:grid;gap:1px;font-size:13px;padding-left:12px}.role small{line-height:1.1}
 .sequence{gap:10px}.sequence i{width:12px}.arrows{gap:6px}
 .build{flex-wrap:wrap;gap:10px}.wand{border:none}.stage .viewport{border-radius:9px 2px}
 .status{top:8px;left:8px;font-size:12px;padding:4px 7px;gap:4px}.score{top:9px;right:8px;gap:9px;padding:5px 8px}.score strong{font-size:14px}
 .legend{bottom:14px;left:10px;font-size:12px}.actions{bottom:12px;right:10px;gap:4px}.actions button{padding:3px 6px;min-width:auto;font-size:12px}
 .theatre .stage{min-height:95dvh}
}
@media(max-width:560px){
 .mast .brand{gap:3px}.brand div{letter-spacing:0}.brand svg{width:24px}.head-name{font-size:15px;padding-left:9px}
 .tools{gap:2px}.tools button{font-size:11.5px;padding:3px 6px}
 aside header{display:grid;grid-template-columns:1fr;gap:3px}.search{width:100%}.sections{justify-content:space-between}
 .heading{gap:9px}.heading h1{font-size:25px;white-space:nowrap}.sequence{display:none}.role{padding-left:9px;line-height:1.2}.arrows button{height:29px;width:30px}
 .stage{grid-template-rows:auto clamp(250px,77vw,350px) auto auto auto}
 .score{gap:6px;top:10px;right:7px;padding:4px}.score span{margin-right:3px;font-size:10px}.score strong{font-size:12px}
 .legend{display:none}.actions button{font-size:11px;gap:3px;min-height:26px}
 nav{gap:1px;justify-content:space-between}nav button{padding:4px 5px;font-size:12px}nav button svg{display:none}
 #wide{margin-left:0}
 .key-row{flex-wrap:wrap;gap:11px}.row-title{font-size:13px}.key-row p{font-size:14px}.look{font-size:12.5px}.compare{width:100%}
 .build{flex-direction:column}.build small{margin-bottom:4px}.gifts>div{gap:6px}
 .theatre .stage{grid-template-rows:auto minmax(280px,64dvh) auto auto}
}
@media(prefers-reduced-motion:reduce){*{transition:none!important}}
</style>
