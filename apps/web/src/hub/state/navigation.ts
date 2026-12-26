/**
 * 遗迹大厅的导航层。
 *
 * 使用 hash 路由（不引入 vue-router）：
 * - 二级页面统一有「父级」定义，goBack() 永远回到所属功能首页；
 * - Esc 的优先级由 GameShell 统一处理：弹窗 → 返回上一级；
 * - 浏览器返回不会销毁游戏引擎：游戏视图常驻，仅暂停模拟与渲染。
 */
import { reactive } from "vue";
import { resolvePage } from "./routes";

export type ModalKind = "confirm" | "info" | "recovery";

export interface ConfirmModal {
  kind: "confirm";
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel?: string;
  tone?: "default" | "danger";
  onConfirm: () => void;
}

export interface InfoModal {
  kind: "info";
  title: string;
  message: string;
}

export interface RecoveryModal {
  kind: "recovery";
  title: string;
  message: string;
  code: string;
}

export type ModalState = ConfirmModal | InfoModal | RecoveryModal;

export const nav = reactive<{ path: string; modal: ModalState | null }>({
  path: "/menu",
  modal: null,
});

export function normalizePath(input:string):string { return resolvePage(input).path; }

function readHash(): string {
  return normalizePath(window.location.hash.replace(/^#/,""));
}

type DepartureGuard=(proceed:()=>void)=>void;
let departure:DepartureGuard|undefined;
let sequence=0;

/** 准备页拥有自己的草稿状态。路由只知道何时申请离开，页面卸载时解绑。 */
export function registerDepartureGuard(guard:DepartureGuard):()=>void {
  departure=guard;
  return ()=>{if(departure===guard){departure=undefined;sequence++;}};
}

function requestPath(next:string,source:"view"|"history"):void {
  const from=nav.path;
  if(next===from)return;
  const ticket=++sequence;
  const protectedPage=from==="/adventure/prepare"&&
    (source==="history"||(next!=="/game"&&next!=="/login"));
  const guard=protectedPage?departure:undefined;
  let restored=false;
  const proceed=()=>{
    // 旧弹窗回调、重复按键和组件卸载都不能再改变当前位置。
    if(ticket!==sequence||nav.path!==from)return;
    sequence++;
    if(source==="history"&&restored) {
      // 为等待确认暂时加回了草稿页。先标记已确认的目标，避免同步历史
      // 宿主或路由观察者在返回事件中第二次触发当前草稿的离开守卫。
      nav.path=next;
      window.history.back();
      return;
    }
    if(source==="view"&&window.location.hash!=="#"+next){
      window.history.pushState(null,"","#"+next);
    }
    nav.path=next;
  };
  if(!guard){proceed();return;}
  guard(proceed);
  if(source==="history" && nav.path===from && ticket===sequence){
    // 保持当前页面与地址一致。取消后再按一次浏览器返回仍会触发同样的保护。
    window.history.pushState(null,"","#"+from);
    restored=true;
  }
}

export function initNavigation():()=>void {
  nav.path=readHash();
  const sync=()=>requestPath(readHash(),"history");
  window.addEventListener("hashchange",sync);
  window.addEventListener("popstate",sync);
  return ()=>{
    window.removeEventListener("hashchange",sync);
    window.removeEventListener("popstate",sync);
    sequence++;
  };
}

export function navigateTo(path:string):void {requestPath(normalizePath(path),"view");}
export function parentOf(path:string):string {return resolvePage(path).parent;}

export function goBack(): void {
  navigateTo(parentOf(nav.path));
}

export function openModal(modal: ModalState): void {
  nav.modal = modal;
}

export function closeModal(): void {
  nav.modal = null;
}

export function confirmAction(
  title: string,
  message: string,
  confirmLabel: string,
  onConfirm: () => void,
  tone: "default" | "danger" = "default",
): void {
  openModal({ kind: "confirm", title, message, confirmLabel, onConfirm, tone });
}

/** Esc 的统一入口；返回 true 表示已处理，避免同一按键触发两次返回 */
export function handleEscape(): boolean {
  if (nav.modal) {
    closeModal();
    return true;
  }
  if (nav.path === "/menu" || nav.path === "/login" || nav.path === "/game") return false;
  goBack();
  return true;
}

/** 角色的技能树直达路由：底部快捷入口与左侧主菜单共用这一条 */
export function characterSkillsPath(characterId: string): string {
  return "/characters/" + characterId + "/skills";
}
