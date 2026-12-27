import { afterEach, expect, it, vi } from "vitest";
import { createRenderer, createSSRApp, h, nextTick, ssrContextKey, type Ref } from "vue";
import { renderToString } from "vue/server-renderer";
import { hub } from "../src/hub/state/hubStore";
import SpellCourt from "../src/hub/trial/SpellCourt.vue";
import ResultOverlay from "../src/ui/ResultOverlay.vue";
import { hud } from "../src/ui/hud";

vi.mock("../src/hub/state/hubStore", async () => {
  const { reactive } = await import("vue");
  return { hub: reactive({ lastSettlement: null, session: { finalized: false }, closing: true, closeError: "" }) };
});
afterEach(() => { vi.unstubAllGlobals(); });

it("关闭内层对练框后再聚焦，下一拍打开别的面板时不把焦点夺回来", async () => {
  type Court = {
    picking: Ref<boolean>;
    editing: Ref<boolean>;
    surface: Ref<{ focus(): void }>;
    dialog: Ref<{ open: boolean }>;
    closeHunts(): void;
  };
  const component = SpellCourt as unknown as { setup(props: object, context: object): Court };
  let court!: Court;
  await renderToString(createSSRApp({ setup() {
    court = component.setup({ session: { slots: ["spell.icicle"] }, quality: "low" }, { expose() {} });
    return () => null;
  } }));
  const focus = vi.fn();
  court.dialog.value = { open: true };
  court.surface.value = { focus };
  court.picking.value = true;
  court.closeHunts();
  expect(focus).not.toHaveBeenCalled();
  await nextTick();
  expect(focus).toHaveBeenCalledOnce();
  court.picking.value = true;
  court.closeHunts();
  court.editing.value = true;
  await nextTick();
  expect(focus).toHaveBeenCalledOnce();
});

it("保存中聚焦结算容器，失败和重试成功后均在按钮解除禁用的同一拍交还焦点", async () => {
  // 用 Vue 的实际更新队列检查焦点时序。固定标签以外的绘制不参与此用例。
  let focused = "";
  class Control {
    parent: Control | null = null;
    disabled = false;
    classes = "";
    focus() { if (!this.disabled) focused = this.classes; }
  }
  const make = () => new Control();
  const host = createRenderer<Control, Control>({
    createElement: make, createText: make, createComment: make,
    insertStaticContent(_html, parent) {
      const node = make();
      node.parent = parent;
      return [node, node];
    },
    insert(child, parent) { child.parent = parent; },
    remove(child) { child.parent = null; },
    setElementText() {}, setText() {},
    parentNode: node => node.parent,
    nextSibling: () => null,
    patchProp(node, key, _prev, value) {
      if (key === "disabled") node.disabled = !!value;
      if (key === "class") node.classes = String(value);
    },
  });
  vi.stubGlobal("document", new EventTarget());
  vi.stubGlobal("window", { clearTimeout() {} });
  const previous = hud.phase;
  hud.phase = "playing";
  // Vitest 通过 SSR 模板加载 SFC。保留真实 setup、模板引用与 watcher，
  // 只在内存宿主绘制本例需要的可操作控件。
  type ResultBindings = {
    overlayEl: Ref<Control | null>; primaryBtn: Ref<Control | null>; secondaryBtn: Ref<Control | null>;
    isOpen: Ref<boolean>; busy: Ref<boolean>;
  };
  const view = ResultOverlay as unknown as { setup(props: object, ctx: object): ResultBindings };
  const app = host.createApp({ setup() {
    const state = view.setup({}, { expose() {} });
    return () => state.isOpen.value ? h("div", { class: "overlay", ref: state.overlayEl }, [
      h("button", { class: "btn primary", ref: state.primaryBtn, disabled: state.busy.value }),
      h("button", { class: "btn secondary", ref: state.secondaryBtn,
        disabled: state.busy.value || !hub.session.finalized }),
    ]) : null;
  } });
  app.provide(ssrContextKey, { modules: new Set<string>() });
  app.mount(make());
  try {
    hud.phase = "gameover";
    await nextTick();
    expect(focused).toBe("overlay");
    hub.closing = false;
    hub.closeError = "保存失败";
    await nextTick();
    expect(focused).toBe("btn primary");
    hub.closeError = "";
    hub.closing = true;
    await nextTick();
    expect(focused).toBe("overlay");
    hub.session.finalized = true;
    hub.closing = false;
    await nextTick();
    expect(focused).toBe("btn primary");
    for (const key of ["Enter", " "]) {
      const hold = Object.assign(new Event("keydown", { cancelable: true }), { key, repeat: true });
      document.dispatchEvent(hold);
      expect(hold.defaultPrevented).toBe(true);
      const separate = Object.assign(new Event("keydown", { cancelable: true }), { key, repeat: false });
      document.dispatchEvent(separate);
      expect(separate.defaultPrevented).toBe(false);
    }
    const arrow = Object.assign(new Event("keydown", { cancelable:true }), { key:"ArrowDown", repeat:true });
    document.dispatchEvent(arrow);
    expect(arrow.defaultPrevented).toBe(false);
  } finally {
    app.unmount();
    hud.phase = previous;
  }
});
