/** 读档失败和空槽必须有不同的返回语义。只展示能行动的信息，不向界面泄露键名或底层异常。 */
const guidance = {
  read: ["暂时读不到档案", "请允许浏览器保存网站数据，关闭其他咒织窗口后重试。已有记录会保留。"],
  invalid: ["档案未能完整恢复", "已停止写入。请保留当前浏览器中的网站数据，检查游戏版本后重试。"],
  version: ["档案需要对应的游戏版本", "这个版本无法读取现有进度。请保留网站数据，使用保存时的游戏版本打开。"],
  write: ["档案未能保存", "请检查设备空间，并允许浏览器保存网站数据。保存成功后才能进入大厅。"],
  owner: ["档案归属不同", "这个位置已有其他织者的记录。请回到保存时使用的账号，原档案会保留。"],
} as const;

export class ProfileAccessError extends Error {
  constructor(readonly reason: keyof typeof guidance) {
    super(guidance[reason][0]);
  }
}

export function describeProfileAccess(error: unknown) {
  const [title, detail] = guidance[error instanceof ProfileAccessError ? error.reason : "read"];
  return { title, detail };
}
