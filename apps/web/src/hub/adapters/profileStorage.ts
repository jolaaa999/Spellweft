import type { CommitSaveInput, CommitSaveResult, SavePointer, SaveStorageAdapter } from "@spellweft/save-core";

/**
 * 档案按完整快照写入。除了事务内检查，还要保证这个页面的候选值
 * 确实基于自己最近加载或提交的版本，不能借用另一标签更新后的指针。
 * 每个大厅适配器只绑定一个槽位，读、写调用均走同一条队列。
 */
export class ProfileStorage implements SaveStorageAdapter {
  private loadedRevision: number | null = null;
  private readHead: SavePointer | null = null;
  constructor(private readonly storage: SaveStorageAdapter) {}
  get kind() { return this.storage.kind; }

  async readPointer(runId: string) {
    const head = await this.storage.readPointer(runId);
    this.readHead = head;
    return head;
  }
  /** 仅在加载完成或确认是空槽时调用。失败不推进基线。 */
  acceptLoad() {
    this.loadedRevision = this.readHead?.currentRevision ?? null;
  }
  async commitSave(input: CommitSaveInput): Promise<CommitSaveResult> {
    const conflict = "另一窗口已更新档案。请刷新后再试，本次更改未写入。";
    if (input.expectedRevision !== this.loadedRevision) {
      return { ok: false, reason: "revision-conflict", actualRevision: input.expectedRevision, message: conflict };
    }
    const result = await this.storage.commitSave(input);
    if (result.ok) this.loadedRevision = input.pointer.currentRevision;
    else if (result.reason === "revision-conflict") return { ...result, message: conflict };
    return result;
  }
  readRecord(key: string) { return this.storage.readRecord(key); }
  listPointers() { return this.storage.listPointers(); }
  readActiveRunId() { return this.storage.readActiveRunId(); }
  writeActiveRunId(id: string | null) { return this.storage.writeActiveRunId(id); }
  deleteRun(runId: string) { return this.storage.deleteRun(runId); }
  pruneRecords(keys?: readonly string[]) { return this.storage.pruneRecords(keys); }
}
