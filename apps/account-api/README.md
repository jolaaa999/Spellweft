# @spellweft/account-api

Spellweft 的独立账号与云端存档后端：**昵称即账号名，一次注册即登录**，不需要邮箱、手机号和密码。

- 运行时依赖：**零**（只用 `node:http` / `node:sqlite` / `node:crypto`）
- 数据库：SQLite 单文件（WAL）
- 会话：高强度随机 token + HttpOnly Cookie
- 云端存档：`revision` 乐观并发 + 事务写入
- 局外永久成长 Profile（Account-0.2）：天赋 / 各角色技能树 / 已解锁角色 / 永久法术 / 局外资源 / 研究进度，服务端结构校验 + `revision` 乐观并发
- 冒险结算：唯一 `runId` 幂等去重，**只记录不发放**（权威结算待集成，见第 6.8 节）
- 测试：`node:test` 自动化测试 42 个用例

---

## 1. 技术选型说明

| 决策 | 选择 | 原因 |
| --- | --- | --- |
| 数据库 | `node:sqlite`（Node 内置） | 小规模部署只需单文件库；内置模块**不需要 native 编译**，Windows 上不必安装 MSVC / node-gyp 工具链，也就没有 `better-sqlite3` 预编译二进制缺失的风险 |
| HTTP 框架 | `node:http` + 自写极简路由 | 本服务只有 8 个固定路径路由，引入 Express/Fastify 只会增加依赖面与安全维护成本 |
| 测试 | `node:test` + `node:assert` | 与运行时同一套标准库，CI 不需要额外安装 |
| 密码学 | `node:crypto` | 会话 token 用 `randomBytes`，恢复码用 `scrypt` + 随机盐，比较用 `timingSafeEqual` |

**关于 Node 版本兼容性（实测环境 Node v22.17.0）**

- `node:sqlite` 在 Node 22 里**无需 `--experimental-sqlite` flag** 即可 `import` 使用（本仓库已实测）。
- 它仍会打印一行 `ExperimentalWarning: SQLite is an experimental feature`。功能可用、API 稳定，只是被标记为实验特性。想消掉这行告警：`pnpm start:quiet`（等价于 `node --disable-warning=ExperimentalWarning dist/src/server.js`）；或升级到 Node 24+（该模块在该版本转正）。
- `package.json` 声明了 `"engines": { "node": ">=22.13.0" }`。低于该版本时请改用 `better-sqlite3` 适配层：只需替换 `src/db/database.ts` 里的 `openDatabase`，`DatabaseSync` 的 `exec/prepare/run/get/all` 接口几乎一致。

---

## 2. 快速开始

```powershell
# 1) 安装依赖（只有 typescript / @types/node 两个 devDependencies）
pnpm install --filter @spellweft/account-api

# 2) 编译
cd apps\account-api
pnpm build

# 3) 启动（默认 127.0.0.1:8787，数据库 ./var/account.db）
pnpm start
```

冒烟验证：

```powershell
curl.exe http://127.0.0.1:8787/api/health
```

```json
{ "status": "ok", "service": "account-api" }
```

环境变量（PowerShell）：

```powershell
$env:DATABASE_PATH = "./var/account.db"
$env:PORT = "8787"
$env:CORS_ORIGINS = "http://localhost:5173"
pnpm start
```

对应 bash：`DATABASE_PATH=./var/account.db PORT=8787 pnpm start`

脚本一览：

| 命令 | 作用 |
| --- | --- |
| `pnpm build` | `tsc` 编译到 `dist/` |
| `pnpm start` | 运行编译产物 `dist/src/server.js` |
| `pnpm start:quiet` | 同上，屏蔽 node:sqlite 实验特性告警 |
| `pnpm dev` | `node --watch` 运行（改代码需重新 build） |
| `pnpm db:migrate` | 单独执行迁移（服务启动时也会自动执行） |
| `pnpm typecheck` | 仅类型检查 |
| `pnpm test` | 跑 `node --test "dist/test/**/*.test.js"`（需先 `pnpm build`） |

---

## 3. 环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | 监听地址，容器内通常设 `0.0.0.0` |
| `PORT` | `8787` | 监听端口 |
| `NODE_ENV` | `development` | `production` 时自动启用 Secure Cookie |
| `DATABASE_PATH` | `./var/account.db` | SQLite 文件路径，目录自动创建 |
| `SESSION_TTL_DAYS` | `30` | 会话有效期（天），同时决定 Cookie `Max-Age` |
| `SESSION_COOKIE_NAME` | `sw_sid` | 会话 Cookie 名（HttpOnly） |
| `CSRF_COOKIE_NAME` | `sw_csrf` | CSRF 双提交 Cookie 名（JS 可读） |
| `COOKIE_SECURE` | `NODE_ENV===production` | 是否加 `Secure`（HTTPS） |
| `COOKIE_SAME_SITE` | `Lax` | `Lax` / `Strict` / `None`；`None` 必须与 `Secure` 同开，否则启动即报错 |
| `COOKIE_DOMAIN` | 空 | 跨子域共享会话时设置 |
| `CORS_ORIGINS` | `http://localhost:5173,http://127.0.0.1:5173` | 前端 Origin 白名单（精确匹配），用于 CORS 与写请求来源校验 |
| `MAX_RUN_BYTES` | `1048576`（1 MiB） | 单个存档 payload 上限 |
| `MAX_REQUEST_BYTES` | `MAX_RUN_BYTES + 64 KiB` | 整个 HTTP 请求体上限 |
| `MAX_PROFILE_BYTES` | `262144`（256 KiB） | Profile（永久成长）数据大小上限 |
| `TRUST_PROXY` | `false` | 反向代理后用 `X-Forwarded-For` 取客户端 IP（影响限流） |
| `RATE_LIMIT_WINDOW_MS` | `900000`（15 分钟） | 限流窗口 |
| `RECOVERY_ATTEMPTS_PER_IP` | `10` | 恢复接口每 IP 每窗口次数 |
| `RECOVERY_ATTEMPTS_PER_NICKNAME` | `5` | 恢复接口每昵称每窗口次数 |
| `REGISTER_ATTEMPTS_PER_IP` | `20` | 注册接口每 IP 每窗口次数 |

完整示例见 [`.env.example`](./.env.example)。服务**不读取** `.env` 文件，请通过 shell / 容器 / 进程管理器注入。

---

## 4. 数据库与迁移

启动时自动迁移（`migrate()`），也可用 `pnpm db:migrate` 单独执行。迁移记录写入 `schema_migrations` 表，只追加不修改。

```sql
-- 迁移 1：账号 / 会话 / 当前冒险存档
accounts(id TEXT PK, nickname, nickname_key UNIQUE, recovery_hash, created_at)
sessions(token_hash TEXT PK, account_id FK, created_at, expires_at)
runs(account_id TEXT PK FK, revision, format_version, payload, payload_sha256, updated_at)

-- 迁移 2（Account-0.2）：局外永久成长 + 冒险结算声明
profiles(account_id TEXT PK FK, schema_version, revision, data, data_sha256, updated_at)
run_settlements(run_id TEXT PK, account_id FK, status, trust, claim_json, request_sha256,
                created_at, applied_at, applied_profile_revision)
```

要点：

- `nickname_key` 上的 **UNIQUE 约束**是「昵称唯一」的最终防线，并发注册只会有一个成功。
- `sessions.token_hash` 存的是会话 token 的 SHA-256，**库泄露不等于会话泄露**。
- `accounts.recovery_hash` 存的是恢复码的 `scrypt` 校验值，恢复码明文只出现在注册/恢复响应里一次。
- 无 pnpm 时的迁移命令：`node dist/src/scripts/migrate.js`。
- `profiles.data` 是**经过服务端校验与规范化（键排序）** 的 JSON；`run_settlements.run_id` 是主键，是「重复提交」的物理防线。

---

## 5. 接口

完整接口文档（请求/响应示例、错误码表、curl 示例）见 [`docs/api.md`](./docs/api.md)，Profile 数据协议与 Progression Core 对接契约见 [`docs/profile-protocol.md`](./docs/profile-protocol.md)。

| 方法 | 路径 | 鉴权 | CSRF | 说明 |
| --- | --- | --- | --- | --- |
| POST | `/api/auth/register` | — | 来源校验 | 昵称注册，返回一次性恢复码 + 会话 Cookie |
| GET | `/api/auth/me` | Cookie | — | 当前账号信息 |
| POST | `/api/auth/logout` | Cookie | 需要 | 注销并清除 Cookie |
| POST | `/api/auth/recover` | — | 来源校验 | 昵称 + 恢复码恢复账号（轮换恢复码、撤销旧会话） |
| GET | `/api/runs/current` | Cookie | — | 读取当前存档 |
| PUT | `/api/runs/current` | Cookie | 需要 | 写入/更新存档（乐观并发） |
| DELETE | `/api/runs/current` | Cookie | 需要 | 删除存档（幂等） |
| GET | `/api/profile` | Cookie | — | 读取局外永久成长（新账号返回默认档 `revision: 0`） |
| PUT | `/api/profile` | Cookie | 需要 | 全量写 Profile（乐观并发） |
| PATCH | `/api/profile` | Cookie | 需要 | 局部写 Profile（map 覆盖 / 集合并集 / research 子字段合并） |
| POST | `/api/runs/settlements` | Cookie | 需要 | 提交冒险结算声明（`runId` 幂等，`applied` 恒为 `false`） |
| GET | `/api/runs/settlements` | Cookie | — | 只读列出自己的结算声明 |
| GET | `/api/health` | — | — | 健康检查 |

---

## 6. 安全设计

### 6.1 昵称不是密码

- 注册后**唯一**的登录凭证是随机会话 token（Cookie）或「昵称 + 恢复码」。
- 用一个已被占用的昵称注册 → `409`，**不会下发任何 Cookie**，因此无法借同名「进入」别人的账号。
- 恢复接口要求恢复码（160 bit 熵），昵称只是定位符。

### 6.2 会话

- token：32 字节 `crypto.randomBytes` → base64url（256 bit 熵）。
- Cookie：`HttpOnly` + `SameSite=Lax`（跨站部署可配 `None` + `Secure`）+ `Secure`（生产）；`Path=/`；有效期与 `SESSION_TTL_DAYS` 一致。
- 服务端只存 `sha256(token)`；注销即删行；恢复账号时清除该账号全部会话。
- 每小时清理过期会话。

### 6.3 CSRF / CORS

- 三层防护：`SameSite` Cookie + **Origin 白名单校验**（非安全方法且携带 Origin 时必须命中 `CORS_ORIGINS`）+ **双提交 CSRF token**（Cookie `sw_csrf` 必须与请求头 `X-CSRF-Token` 一致，恒定时间比较）。
- CORS 只精确回显白名单 Origin 并允许携带凭证，不使用 `*`。
- 所有响应带 `Cache-Control: no-store`、`X-Content-Type-Options: nosniff`、`X-Frame-Options: DENY`、`Referrer-Policy: no-referrer`。

### 6.4 存档归属与并发

- 存档归属**只**从会话推导，请求体里的 `accountId` 被完全忽略（有对应测试）。
- `revision` 必须等于「当前值 + 1」，首次写入必须是 `1`；落后或跳跃都返回 `409` 并带 `currentRevision`。
- 写入在 `BEGIN IMMEDIATE` 事务内完成，UPDATE 带 `WHERE revision = ?` 条件，物理上不可能用旧版本覆盖新版本。
- 完全相同的重复请求返回 `200` + `replayed: true`，网络重试不会把客户端卡在 409 上。

### 6.5 恢复码暴力猜测

- 恢复码 160 bit 熵（20 字节，Crockford Base32 展示为 4×8 位），格式错误与内容错误都返回 `401`，且失败路径耗时一致（昵称不存在时也跑一次等价 scrypt）。
- 双重限流：每 IP + 每昵称各一个窗口桶，超限返回 `429` 与 `Retry-After`。
- 恢复成功即轮换恢复码并撤销全部旧会话。

### 6.6 上传与请求大小

- 请求体边读边计字节，超 `MAX_REQUEST_BYTES` 立即断开（413）；单 payload 超 `MAX_RUN_BYTES` 同样 413。
- 只接受 `application/json`（否则 415）。

### 6.7 重复请求

写接口全部幂等：`PUT /api/runs/current`（revision + 内容指纹相同即视为重放）、`DELETE /api/runs/current`（恒 204）、`POST /api/auth/logout`（恒 200）、`POST /api/runs/settlements`（同一 runId 相同内容即重放）。

### 6.8 Profile（永久成长）与存档的区别 + 防作弊现状

- **两套数据、两个接口、两个 revision**：`/api/runs/current` 是一次冒险的进行中快照（不透明 payload、可删除；1 MiB 上限保留）；`/api/profile` 是跨冒险累积的永久成长（结构化可校验、永不删除；256 KiB 上限）。删除存档不影响 Profile，反之亦然（有测试覆盖）。
- **归属**：两者都只认 Session，请求体里的 `accountId` 一律忽略。
- **并发**：Profile 写入同样在 `BEGIN IMMEDIATE` 事务中执行，UPDATE 带 `WHERE revision = ?`，冲突返回 409 + `currentRevision`，**不静默覆盖**。
- ⚠️ **防作弊现状（不要夸大）**：本服务**没有**可信的服务端奖励验证能力。`POST /api/runs/settlements` 只把客户端声明落库（`status=pending_verification`、`trust=unverified-client-claim`、`applied=false`），**不会**据此增减资源；`PUT/PATCH /api/profile` 当前也是客户端权威写入，服务端只保证结构合法与并发一致。
  已具备的是：归属隔离、结构校验、并发一致性、runId 幂等去重、CSRF/CORS、大小与频率限制。
  **权威结算（Progression Core 服务端验证 → 事务内写入 Profile）为待集成项**，契约见 [`docs/profile-protocol.md`](./docs/profile-protocol.md) 第 7 节。

---

## 7. 测试

```powershell
pnpm build; pnpm test
```

42 个用例（`node:test`，走真实 HTTP + 临时 SQLite 文件，不做 mock）：

- `test/auth.test.ts`：注册成功 / 重复昵称 409（含规范化、大小写、全角）/ 昵称长度与字符集 / 无 Cookie 401 / 伪造 token 401 / 仅凭昵称不能登录 / 注销失效 / 恢复码恢复（轮换 + 撤销旧会话）/ 错误恢复码 / 恢复限流 429 / 并发注册只成功一个 / 畸形请求
- `test/runs.test.ts`：无会话 401 / 读写流程 / 旧 revision 不能覆盖 / 重复请求幂等 / 越权读写（含伪造 accountId）/ 删除幂等 / 超大存档 413 / CSRF 与 Origin 拦截 / 并发写只有一个成功 / 参数校验
- `test/persistence.test.ts`：重启后会话与存档仍在、迁移幂等、库内无明文 token / 无明文恢复码
- `test/profile.test.ts`：未登录 401 / 新账号默认档 / 全量写与数组规范化 / revision 规则（首次必须 1、旧值与跳跃 409）/ 幂等重放 / PATCH 合并语义（map 覆盖、集合并集、research 子字段）/ 跨账号隔离（含伪造 accountId）/ 结构校验（未知域、原型污染、越界、schemaVersion）/ 超限 413 / 并发只成功一个 / CSRF 拦截 / 跨重启持久化且与存档互不影响
- `test/settlement.test.ts`：未登录 401 / 只记录不发放（Profile 不变）/ 同 runId 幂等 / 同 runId 不同内容 409 / 跨账号隔离与 runId 复用拦截 / 参数校验 / 列表 limit

---

## 8. 部署

### 8.1 单机（systemd 风格示例，Windows 用 NSSM 同理）

```ini
[Service]
WorkingDirectory=/srv/spellweft/apps/account-api
Environment=NODE_ENV=production
Environment=HOST=127.0.0.1
Environment=PORT=8787
Environment=DATABASE_PATH=/var/lib/spellweft/account.db
Environment=CORS_ORIGINS=https://spellweft.example.com
Environment=TRUST_PROXY=true
ExecStart=/usr/bin/node dist/src/server.js
Restart=always
```

Windows 服务（NSSM）：

```powershell
nssm install spellweft-account-api "D:\node\node.exe" "dist\src\server.js"
nssm set spellweft-account-api AppDirectory "E:\srv\spellweft\apps\account-api"
nssm set spellweft-account-api AppEnvironmentExtra NODE_ENV=production HOST=127.0.0.1 PORT=8787 DATABASE_PATH=E:\srv\spellweft\data\account.db CORS_ORIGINS=https://spellweft.example.com TRUST_PROXY=true
nssm start spellweft-account-api
```

### 8.2 反向代理（Nginx 示例）

```nginx
location /api/ {
    proxy_pass http://127.0.0.1:8787;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
}
```

- 必须启用 HTTPS，生产环境才会带 `Secure` Cookie（也可用 `COOKIE_SECURE` 强制）。
- `TRUST_PROXY=true` 才能拿到真实客户端 IP，否则限流会把所有请求算到代理 IP 上。
- 前端与 API 属于**不同注册域**（真正跨站）时，需要 `COOKIE_SAME_SITE=None` + `COOKIE_SECURE=true` + 精确的 `CORS_ORIGINS`；同一注册域下的不同端口/子域算同站，用默认 `Lax` 即可。

### 8.3 备份与运维

- 备份：停服后复制 `.db` 文件，或在线执行 `sqlite3 account.db ".backup backup.db"`（WAL 模式下**不要**只复制 `.db` 而忽略 `-wal`）。
- 健康检查：`GET /api/health`。
- 日志：stdout/stderr，建议由部署平台收集；5xx 会打印堆栈。
- 升级：`pnpm build` → 重启（启动时自动迁移）。

### 8.4 多实例注意

- 速率限制与会话清理使用**进程内内存**。多实例部署时需要用 Redis 等共享存储替换 `src/http/rateLimit.ts`（保持 `hit(key)` 接口即可），或把实例数固定为 1。
- SQLite 在 WAL 下可承受单机多进程读写，但不要放在 NFS 等网络文件系统上。

---

## 9. 已知限制 / 后续扩展

1. **权威结算（最重要）**：Profile 写入与结算声明目前都是客户端权威，无法阻止改造客户端的合法范围作弊。接入 Progression Core 后必须把 `PUT/PATCH /api/profile` 降级为内部/只读，并让 `pending → applied` 与 `profiles.revision + 1` 同事务完成。
2. **大存档**：第一版整体上传（默认 1 MiB 上限，Account-0.2 **保留不变**）。大型世界存档应改为 `POST /api/runs/current/chunks` + `/complete` 分块上传，表结构增加 `run_chunks(run_id, chunk_index, bytes, sha256)`，现在的 runs 表只保留清单与最终 revision。
3. **共享限流存储**：见 8.4。
4. **会话续期**：当前是绝对过期（默认 30 天）。需要滑动续期时可加入 `last_seen_at` 与「临近过期才续」逻辑。
5. **账号生命周期**：改昵称、删除账号（GDPR）、多设备会话管理尚未实现；删除账号时级联清理 `sessions`、`runs`、`profiles`、`run_settlements`（外键均已是 `ON DELETE CASCADE`）。
6. **Web 接入**：本轮只交付后端，`apps/web` 尚未调用这些接口（见下节）。

---

## 10. 整合说明（workspace 变更）

本次改动**只**新增 `apps/account-api/**`，没有修改 `apps/web/**`、`packages/**` 或任何已有游戏入口。

合并到主分支时需要注意两点：

1. **`pnpm-lock.yaml` 有新条目**：新包的 devDependencies（`typescript`、`@types/node`）让根锁文件多了一个 importer 和 3 个包链接。合并后请在仓库根执行一次 `pnpm install`，避免 `--frozen-lockfile` 失败。
2. **workspace 配置无需改动**：`pnpm-workspace.yaml` 已包含 `apps/*`，新包自动纳入；根 `package.json` 的 `test` / `typecheck` 用 `pnpm -r`，会自动带上 `@spellweft/account-api`。

前端接入示例（不在本轮范围，仅说明协议用法）：

```ts
// 首次进入：让玩家输入昵称
const res = await fetch(API_BASE + '/api/auth/register', {
  method: 'POST',
  credentials: 'include',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ nickname }),
});
if (res.status === 409) {
  // 提示玩家：该昵称已被占用，请换一个
} else if (res.status === 201) {
  const { accountId, recoveryCode, csrfToken } = await res.json();
  // recoveryCode 只出现这一次：必须当场提示玩家抄写保存
}

// 之后的写请求带上 CSRF 头
await fetch(API_BASE + '/api/runs/current', {
  method: 'PUT',
  credentials: 'include',
  headers: { 'content-type': 'application/json', 'x-csrf-token': csrfToken },
  body: JSON.stringify({ revision, formatVersion, payload }),
});
```
