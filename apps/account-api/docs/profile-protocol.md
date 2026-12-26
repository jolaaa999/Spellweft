# Profile 数据协议（Account-0.2）

本文档定义 **局外永久成长数据（Profile）** 的线上协议，以及它与「当前冒险存档（Run）」的边界、
与未来 Progression Core 的对接契约。实现见 `src/profile/schema.ts`、`src/profile/service.ts`、`src/runs/settlement.ts`。

> 版本：`PROFILE_SCHEMA_VERSION = 1`。任何字段增删或语义变化都必须提升该版本号并补迁移。

---

## 1. Profile 与 Run 的边界（必须先分清）

| 维度 | 当前冒险存档 `runs` | 局外永久成长 `profiles` |
| --- | --- | --- |
| 语义 | 一次冒险的进行中快照 | 跨冒险累积的永久成长 |
| 内容 | `payload` 完全不透明，服务端不理解 World Core | 结构化，服务端逐字段校验 |
| 生命周期 | 可删除、可覆盖，单局有效 | 永不删除（只随账号级联删除） |
| 接口 | `/api/runs/current` | `/api/profile` |
| 大小上限 | `MAX_RUN_BYTES`，默认 1 MiB（保留，等待 Save Core 分块协议） | `MAX_PROFILE_BYTES`，默认 256 KiB |
| 并发 | `revision` 乐观并发 | `revision` 乐观并发（独立计数，互不影响） |

两者是**两张表、两套 revision、两个接口**。删除存档不会影响 Profile，写 Profile 也不会推进存档 revision。

---

## 2. 数据结构（schemaVersion = 1）

```ts
interface ProfileData {
  /** 1. 全局天赋进度 */
  talents: Record<string, { rank: number }>;
  /** 2. 各角色独立技能树 */
  characters: Record<string, { skillTree: Record<string, number>; unlockedAt: number | null }>;
  /** 3. 已解锁角色（永久，只增不减） */
  unlockedCharacters: string[];
  /** 4. 永久法术解锁集合（永久，只增不减） */
  unlockedSpells: string[];
  /** 5. 局外资源仓库 */
  resources: Record<string, number>;
  /** 6. 魔法研究进度 */
  research: { level: number; points: number; projects: Record<string, number>; activeProject: string | null };
}
```

空档（新账号）示例：

```json
{
  "talents": {},
  "characters": {},
  "unlockedCharacters": [],
  "unlockedSpells": [],
  "resources": {},
  "research": { "level": 0, "points": 0, "projects": {}, "activeProject": null }
}
```

### 2.1 标识符规则

所有 key（天赋 ID、角色 ID、技能节点 ID、法术 ID、资源 ID、研究项目 ID）必须匹配：

```regex
^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$
```

`__proto__`、`constructor`、`prototype` 一律拒绝（防原型污染）。

### 2.2 取值范围与数量上限

| 字段 | 约束 |
| --- | --- |
| `talents[*].rank` | 整数 0 – 100000 |
| `talents` 条目数 | ≤ 256 |
| `characters` 条目数 | ≤ 64 |
| `characters[*].skillTree` 节点数 | ≤ 128 / 角色，等级 0 – 100000 |
| `characters[*].unlockedAt` | 非负整数毫秒时间戳或 `null` |
| `unlockedCharacters` | ≤ 64 项，去重排序 |
| `unlockedSpells` | ≤ 1024 项，去重排序 |
| `resources` 条目数 | ≤ 64，数量整数 0 – 1e12 |
| `research.level` | 整数 0 – 1000 |
| `research.points` | 整数 0 – 1e12 |
| `research.projects` 条目数 | ≤ 128，进度 0 – 1e12 |
| 整个 Profile 序列化大小 | ≤ `MAX_PROFILE_BYTES`（默认 256 KiB），超限 413 |

### 2.3 规范化

写入前服务端会规范化并落库：

- 数组去重 + 排序（`unlockedCharacters` / `unlockedSpells`）；
- 对象键排序（用于稳定指纹）。

因此同一份语义数据无论客户端键序如何，落库形态与指纹一致——幂等重放判定依赖这一点。

---

## 3. revision 并发语义

`revision` 是**服务端维护的单调计数**，客户端提交的是「我要写入的目标版本」：

| 服务端当前 | 请求 revision | 结果 |
| --- | --- | --- |
| 无记录（0） | 1 | 200，创建 |
| 无记录（0） | ≠ 1 | 409 `revision_conflict`，`details.currentRevision = 0` |
| N | N + 1 | 200，写入 N + 1 |
| N | N（内容指纹与库内一致） | 200 + `replayed: true`，不改状态 |
| N | 其它 | 409 `revision_conflict`，`details.currentRevision = N` |

写入在 `BEGIN IMMEDIATE` 事务内执行，UPDATE 带 `WHERE revision = ?` 条件，
**旧 revision 不可能覆盖新 revision，冲突也不会被静默吞掉**。

---

## 4. 写入接口语义

### 4.1 `PUT /api/profile`（全量）

```json
{ "schemaVersion": 1, "revision": 2, "profile": { /* 完整 ProfileData */ } }
```

- 未提交的域按默认值补齐（等价于「清空该域」），因此 PUT 只适合「我有完整权威快照」的场景。

### 4.2 `PATCH /api/profile`（局部）

```json
{ "schemaVersion": 1, "revision": 2, "patch": { "resources": { "gold": 250 }, "research": { "points": 60 } } }
```

合并语义（固定约定，不要自行解释）：

| 域 | 语义 |
| --- | --- |
| `talents` / `characters` / `resources` | **按顶层 key 覆盖**；未提及的 key 保持原值 |
| `unlockedCharacters` / `unlockedSpells` | **并集**（永久解锁只增不减） |
| `research` | 按子字段覆盖；未提交的子字段保持原值 |

`patch` 不能为空对象。合并结果会再做一次完整校验（例如累加后越界会 400）。

---

## 5. schemaVersion 演进规则

1. 服务端只接受 `schemaVersion === PROFILE_SCHEMA_VERSION` 的写入；其它值返回 `400 unsupported_profile_schema`（带 `supported` / `received`）。
2. 提升版本时必须同时：升级 `PROFILE_SCHEMA_VERSION`、在 `src/profile/migrations`（或 schema 模块内）提供 `vN → vN+1` 的纯函数迁移、给 `profiles.schema_version` 存量行补迁移脚本。
3. 读接口返回 `schemaVersion`，客户端据此选择解析分支。
4. 旧的 `MIN_SUPPORTED_SCHEMA_VERSION` 用于拒绝过旧数据（当前 = 1）。

---

## 6. 冒险结算声明协议（`POST /api/runs/settlements`）

### 6.1 请求

```json
{
  "runId": "run_01HQ7Z3M4K5N6P7Q8R9S0T",
  "claim": {
    "result": "victory",
    "durationSeconds": 420,
    "claimedRewards": {
      "resources": { "gold": 250 },
      "spells": ["spark"],
      "characters": ["witch"],
      "talentXp": 30,
      "researchPoints": 12
    }
  }
}
```

- `runId`：客户端为**每一次冒险**生成的唯一 ID（建议 UUID / ULID），8–80 位字母数字（允许 `-` `_`）。
- 幂等约束：`run_id` 是数据库主键（全局唯一）。同一 runId 重复提交**相同内容** → `replayed: true`，不产生第二条记录；**不同内容** → `409 run_id_conflict`。

### 6.2 响应（202 Accepted）

```json
{
  "runId": "run_01HQ7Z3M4K5N6P7Q8R9S0T",
  "status": "pending_verification",
  "trust": "unverified-client-claim",
  "authority": "server-reward-verification-pending",
  "applied": false,
  "profileRevision": 3,
  "recordedAt": "2026-10-28T14:10:00.000Z",
  "replayed": false
}
```

### 6.3 ⚠️ 能力边界（不得对外宣称完整防作弊）

**当前服务端没有可信奖励验证能力。** 它无法重放冒险、也无法获得 World Core 的权威结果，因此：

- 结算声明只**记录**，`applied` 恒为 `false`，`authority` 恒为 `server-reward-verification-pending`；
- **不会**根据声明增减 Profile 里的资源、天赋、解锁；
- 同理，`PUT/PATCH /api/profile` 目前是**客户端权威**写入：服务端只保证结构合法、并发一致、归属正确，
  **不能阻止**被改造的客户端写入任意（合法范围内的）资源数量。

这是明确的**待集成权威结算问题**（见第 7 节）。在 Progression Core 提供权威结算前，任何「已具备完整防作弊能力」的说法都不成立。

已具备的安全属性（这些可以说）：归属隔离（只能读写自己的数据）、结构校验、并发一致性、runId 幂等去重、请求大小上限、限流与 CSRF/CORS 防护。

---

## 7. 与 Progression Core 对接契约（未来实现）

### 7.1 权威数据流

```text
客户端 --(冒险事件流/输入日志)--> Progression Core（服务端权威模拟）
                                      |
                                      |  权威结算结果
                                      v
                          account-api（校验签名/共享密钥，事务内写 Store）
                                      |
                                      +--> run_settlements: pending → applied
                                      +--> profiles: revision + 1（唯一写入口）
                                      v
       客户端 <-- GET /api/profile（只读自己的成长快照）--
```

### 7.2 需要 Progression Core 提供的接口（建议形态）

`POST {PROGRESSION_CORE_URL}/internal/settlements/verify`

```json
{
  "runId": "run_01HQ7Z3M4K5N6P7Q8R9S0T",
  "accountId": "acc_...",
  "claim": { "result": "victory", "durationSeconds": 420, "claimedRewards": { "resources": { "gold": 250 } } },
  "replayDigest": "<World Core 冒险摘要，客户端不可伪造>",
  "submittedAt": "2026-10-28T14:10:00.000Z"
}
```

响应（权威判定）：

```json
{
  "runId": "run_01HQ7Z3M4K5N6P7Q8R9S0T",
  "verdict": "approved",
  "grantedRewards": { "resources": { "gold": 180 }, "spells": ["spark"], "talentXp": 30 },
  "profilePatch": { "resources": { "gold": 180 }, "research": { "points": 12 } },
  "signature": "<HMAC-SHA256(sharedSecret, canonicalJson)>"
}
```

### 7.3 接入时必须保持的不变量

1. **唯一写入口**：接入后 `PUT/PATCH /api/profile` 必须降级为只读或内部接口（客户端不得再直接改成长数据）。
2. **幂等**：`run_settlements.run_id` 仍是主键；`applied_at`、`applied_profile_revision` 字段已预留在表里，用于标记已发奖及其对应 Profile 版本。
3. **事务**：`pending → applied` 与 `profiles.revision + 1` 必须在同一事务内完成，否则会出现「标记已发但数据没写」或反之。
4. **单调**：Profile `revision` 单调递增；`schemaVersion` 单调不减；永久解锁集合只增不减。
5. **审计**：`claim_json`（客户端声明）与 `grantedRewards`（权威授予）分别留存，差异即作弊线索。

---

## 8. 数据库

迁移 2（`profile_and_run_settlements`）：

```sql
CREATE TABLE profiles (
  account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  schema_version INTEGER NOT NULL,
  revision INTEGER NOT NULL,
  data TEXT NOT NULL,          -- 规范化后的 ProfileData JSON
  data_sha256 TEXT NOT NULL,   -- 内容指纹，用于幂等重放判定
  updated_at INTEGER NOT NULL
);

CREATE TABLE run_settlements (
  run_id TEXT PRIMARY KEY,     -- 唯一 runId：重复提交的物理防线
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  status TEXT NOT NULL,        -- pending_verification | applied | rejected
  trust TEXT NOT NULL,         -- unverified-client-claim | progression-core-authority
  claim_json TEXT NOT NULL,    -- 客户端声明（原样留存）
  request_sha256 TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  applied_at INTEGER,
  applied_profile_revision INTEGER
);
```

---

## 9. 保留事项

- **云存档 1 MiB 上限保留**：`MAX_RUN_BYTES` 默认仍为 1 MiB，本版本不扩展。大型世界快照等 Save Core 的分块上传协议（`/api/runs/current/chunks` + `/complete`）落地后，再单独调整该上限与表结构。
- **限流为进程内内存**：多实例部署需替换为共享存储（见 README 8.4）。