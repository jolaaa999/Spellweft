import { afterEach, describe, expect, it, vi } from "vitest";
import { createSSRApp } from "vue";
import { renderToString } from "vue/server-renderer";
import { allocateTalent, createTalentState, TALENT_TREE } from "@spellweft/progression-core";
import { growthRows, savedTick, saveTimeLabel } from "../src/hub/components/hallSummary";
import { CHARACTERS, createInitialProfile } from "../src/hub/data/content";
import { closeModal, nav, openModal } from "../src/hub/state/navigation";
import { hub } from "../src/hub/state/hubStore";
import GameModal from "../src/hub/components/GameModal.vue";
import HubShell from "../src/hub/components/HubShell.vue";
import LoginView from "../src/hub/views/LoginView.vue";
import SettingsView from "../src/hub/views/SettingsView.vue";

vi.mock("../src/hub/state/hubStore", async () => {
  const { createInitialProfile } = await import("../src/hub/data/content");
  return {
    hub: {
      phase: "menu", profile: createInitialProfile("试墨人", null, "local"),
      account: { status: "offline" }, save: { state: "idle" },
      loginBusy: false, loginError: "", profileFault: null,
    },
    flash: vi.fn(), updateSettings: vi.fn(), requestLogout: vi.fn(),
    refreshAccountStatus: vi.fn(), loginWithNickname: vi.fn(), retryProfile: vi.fn(),
  };
});

describe("大厅展示与持久化状态", () => {
  it("同一角色的天赋进度数已点等级，可用点数则扣除真实费用", () => {
    const profile = createInitialProfile("试墨人", null, "local");
    let talents = createTalentState(3);
    for (const id of ["talent.magic.well", "talent.magic.edge"]) {
      const outcome = allocateTalent(talents, TALENT_TREE, id);
      if (!outcome.ok) throw new Error(outcome.reason);
      talents = outcome.state;
    }
    profile.meta.talents = talents;
    const row = growthRows(profile).find(item => item.path === "/talents");
    expect(row).toMatchObject({
      current: 2, points: "0 点", total: TALENT_TREE.nodes.reduce((n, node) => n + node.maxRank, 0),
    });
  });

  it.each(CHARACTERS)("切换到 $name 后技能入口和节点总数同步更新", character => {
    const profile = createInitialProfile("试墨人", null, "local");
    profile.selectedCharacterId = character.id;
    expect(growthRows(profile).find(row => row.icon === "skills")).toMatchObject({
      label: character.name, path: "/characters/" + character.id + "/skills", total: character.tree.nodes.length,
    });
  });

  it("续玩时间优先读取结构化值，保留零时刻并兼容旧摘要", () => {
    expect(savedTick({ tick: 0, info: "存档 · Tick 42" })).toBe(0);
    expect(savedTick({ tick: 618, info: "已记录" })).toBe(618);
    expect(savedTick({ info: "存档 · Tick 735 · 等级 6" })).toBe(735);
    expect(savedTick({ info: "暂无冒险" })).toBeUndefined();
    expect(savedTick({ tick: -1, info: "异常" })).toBeUndefined();
    expect(savedTick({ info: "Tick 23.5" })).toBeUndefined();
  });

  it("写入和失败的时间戳不会冒充成功记录", () => {
    const status = { at: 1700000000000, message: "" };
    expect(saveTimeLabel({ ...status, state: "saving" })).toBe("保存中");
    expect(saveTimeLabel({ ...status, state: "error" })).toBe("保存失败");
    expect(saveTimeLabel({ ...status, state: "saved" })).toBe(new Date(status.at).toLocaleTimeString("zh-CN"));
  });
});

describe("大厅控件与读屏信息", () => {
  afterEach(() => {
    nav.path = "/menu";
    closeModal();
    hub.loginError = "";
  });

  it("建档只提供一个原生提交按钮并将失败原因关联到昵称", async () => {
    hub.loginError = "这个昵称已经被其他织者占用";
    const html = await renderToString(createSSRApp(LoginView));
    expect(html.match(/<button[^>]*type="submit"/g)).toHaveLength(1);
    expect(html).toMatch(/<input[^>]*aria-invalid="true"[^>]*aria-describedby="nickname-error"/);
    expect(html).toMatch(/id="nickname-error"[^>]*role="alert"/);
    expect(html).toContain("以本地档案进入");
  });

  it("不同页面可复用相同模式名，齿轮独立于档案按钮", async () => {
    for (const [path, title] of [["/workshop/spells", "魔法工坊 · 永久法术"], ["/grimoire/spells", "法术图鉴 · 投射物"]]) {
      nav.path = path;
      const html = await renderToString(createSSRApp(HubShell));
      expect(html).toContain(title);
      expect(html).toMatch(/<button[^>]*class="profile-chip"[\s\S]*?<\/button>\s*<button[^>]*class="profile-gear"/);
    }
  });

  it("未保存时如实显示状态，画面各组分别呈现唯一且正确的选中值", async () => {
    function checkGroup(html: string, label: string, expected: string) {
      const group = html.split('role="group" aria-label="' + label + '"');
      expect(group, label).toHaveLength(2);
      const markup = group[1].split("</div>")[0];
      const items = [...markup.matchAll(/<button\b[^>]*aria-pressed="(true|false)"[^>]*>\s*([^<]+?)\s*<\/button>/g)];
      expect(items, label).toHaveLength(3);
      expect(items.filter(row => row[1] === "true").map(row => row[2].trim()), label).toEqual([expected]);
    }
    const html = await renderToString(createSSRApp(SettingsView));
    expect(html).toContain("尚未保存");
    expect(html).not.toContain("已自动保存");
    checkGroup(html, "画质", "高");
    checkGroup(html, "界面缩放", "100%");
    checkGroup(html, "法术表现", "绚丽");
    checkGroup(html, "引路萤火", "自动");
    const profile = hub.profile!;
    const before = profile.settings;
    try {
      profile.settings = { ...before, quality: "low", uiScale: 1.1, spellFlair: "soft", guideMode: "tracked" };
      const changed = await renderToString(createSSRApp(SettingsView));
      checkGroup(changed, "画质", "低");
      checkGroup(changed, "界面缩放", "110%");
      checkGroup(changed, "法术表现", "柔和");
      checkGroup(changed, "引路萤火", "仅追踪");
    } finally {
      profile.settings = before;
    }
  });

  it("危险操作有命名对话框，取消排列在确认之前", async () => {
    openModal({ kind: "confirm", title: "退出档案", message: "确认退出？",
      confirmLabel: "确认退出", tone: "danger", onConfirm: vi.fn() });
    const html = await renderToString(createSSRApp(GameModal));
    expect(html).toMatch(/<dialog[^>]*aria-modal="true"[^>]*aria-labelledby="hub-modal-title"/);
    expect(html).toContain('id="hub-modal-message"');
    expect(html).toMatch(/>取消<[\s\S]*>确认退出</);
  });
});
