# Spellweft account-api 接口文档

所有接口返回 `application/json; charset=utf-8`，并带 `Cache-Control: no-store`。

- 基础地址：`http://127.0.0.1:8787`（部署后为 `https://api.<你的域名>`）
- 请求体必须是 `application/json`，否则 `415 unsupported_media_type`
- 时间字段为 ISO 8601（UTC）字符串；`revision` 为从 1 开始的整数

---

## 1. 身份与凭证模型

| 凭证 | 形态 | 说明 |
| --- | --- | --- |
| 会话 | Cookie `sw_sid`（HttpOnly） | 注册/恢复时下发，有效期 `SESSION_TTL_DAYS`（默认 30 天）。前端无需也不能用 JS 读取 |
| CSRF | Cookie `sw_csrf`（JS 可读）+ 请求头 `X-CSRF-Token` | 写请求必须把 Cookie 里的值原样放进请求头 |
| 恢复码 | 32 位 Crockford Base32，展示为 4×8（如 `C7PRN4C1-GXKAEWTJ-9DZ0QRXF-YVE342DQ`） | 只在注册/恢复响应中出现一次；服务端仅存 scrypt 校验值 |

**昵称永远不是登录凭证。** 任何接口都不会因为你知道某个昵称就返回该账号的数据。

---

## 2. 错误格式

```json
{ "error": "nickname_taken", "message": "昵称已被占用，请换一个昵称" }
```

带补充信息时多一个 `details`：

```json
{ "error": "revision_conflict", "message": "存档 revision 冲突，请先拉取最新存档",
  "details": { "currentRevision": 2 } }
```

| HTTP | `error` | 场景 |
| --- | --- | --- |
| 400 | `invalid_nickname` | 昵称类型/长度/字符集不合法 |
| 400 | `malformed_json` / `empty_body` / `invalid_body` | 请求体不是合法 JSON 或不是对象 |
| 400 | `invalid_revision` / `invalid_formatVersion` | revision 或 formatVersion 不是 >= 1 的整数 |
| 401 | `unauthenticated` | 缺少/过期/伪造的会话 Cookie |
| 401 | `invalid_recovery_code` | 昵称不存在或恢复码错误（不区分，避免枚举） |
| 403 | `csrf_token_invalid` | 写请求的 `X-CSRF-Token` 缺失或与 Cookie 不一致 |
| 403 | `origin_not_allowed` | 写请求的 `Origin` 不在 `CORS_ORIGINS` 白名单 |
| 404 | `run_not_found` | 当前账号没有存档 |
| 404 | `not_found` | 接口不存在 |
| 405 | `method_not_allowed` | 路径存在但方法不对（响应带 `Allow` 头） |
| 409 | `nickname_taken` | 昵称已被占用（含规范化后重复） |
| 409 | `revision_conflict` | 存档 revision 冲突，`details.currentRevision` 为服务端当前值 |
| 413 | `payload_too_large` | 请求体或 payload 超过上限 |
| 415 | `unsupported_media_type` | Content-Type 不是 application/json |
| 429 | `rate_limited` | 触发限流，响应带 `Retry-After`（秒）与 `details.retryAfterSeconds` |
| 500 | `internal_error` | 未预期异常（不泄漏内部细节） |

---

## 3. 注册 `POST /api/auth/register`

昵称唯一，注册即登录。**不需要密码。**

请求：

```json
{ "nickname": "九黎" }
```

昵称规则：

- `NFKC` 规范化 → 连续空白折叠为单个空格 → 去首尾空白
- 长度 2–16 个 Unicode 码点（按码点而非 UTF-16 单元计数）
- 允许 `\\p{L}`（字母，含中日韩）、`\\p{N}`（数字）、空格、`_`、`-`、`.`、`·`
- 唯一性比较键为规范化后再 `toLowerCase()`：`Merlin` 与 `merlin`、`Ｍerlin`（全角）视为同名

成功 `201`：

```json
{
  "accountId": "acc_2f1c9f0e-6a3b-4a1e-8f55-1c9f0e6a3b4a",
  "nickname": "九黎",
  "recoveryCode": "C7PRN4C1-GXKAEWTJ-9DZ0QRXF-YVE342DQ",
  "csrfToken": "VQsbF_CprIjl_3FaV7u9sl-Jf21pkxlg"
}
```

响应头：

```text
Set-Cookie: sw_sid=<token>; Path=/; Max-Age=2591999; HttpOnly; Secure; SameSite=Lax
Set-Cookie: sw_csrf=<token>; Path=/; Max-Age=2592000; Secure; SameSite=Lax
```

- `accountId` 不可变，是所有存档归属的依据。
- **`recoveryCode` 只返回这一次**，前端必须提示玩家立刻抄写保存。

失败：

| 状态 | error | 说明 |
| --- | --- | --- |
| 400 | `invalid_nickname` | 昵称不合法（空/过长/非法字符） |
| 409 | `nickname_taken` | 昵称已被占用；**不会下发任何 Cookie** |
| 429 | `rate_limited` | 同一 IP 注册过于频繁 |

```powershell
curl.exe -i -X POST http://127.0.0.1:8787/api/auth/register `
  -H "Content-Type: application/json" `
  -d "{\"nickname\":\"九黎\"}"
```

---

## 4. 当前账号 `GET /api/auth/me`

鉴权：会话 Cookie。

成功 `200`：

```json
{
  "accountId": "acc_2f1c9f0e-6a3b-4a1e-8f55-1c9f0e6a3b4a",
  "nickname": "九黎",
  "createdAt": "2026-10-28T04:22:11.000Z",
  "sessionExpiresAt": "2026-11-27T04:22:11.000Z",
  "csrfToken": "VQsbF_CprIjl_3FaV7u9sl-Jf21pkxlg"
}
```

若请求里还没有 CSRF Cookie，本接口会顺带下发。失败：`401 unauthenticated`。

---

## 5. 注销 `POST /api/auth/logout`

鉴权：会话 Cookie + `X-CSRF-Token`（有会话时必需）。删除服务端会话并清除两个 Cookie。

成功 `200`：`{ "ok": true }`。重复注销同样返回 `200`（幂等）。

---

## 6. 恢复账号 `POST /api/auth/recover`

用「昵称 + 恢复码」换一个新的会话。

请求：

```json
{ "nickname": "九黎", "recoveryCode": "C7PRN4C1-GXKAEWTJ-9DZ0QRXF-YVE342DQ" }
```

恢复码输入宽容：大小写、分隔符（`-`/空格）都会被忽略，`I`/`L` 视为 `1`，`O` 视为 `0`。

成功 `200`：

```json
{
  "accountId": "acc_2f1c9f0e-6a3b-4a1e-8f55-1c9f0e6a3b4a",
  "nickname": "九黎",
  "recoveryCode": "9HZQ4V2M-K7XD1PNE-3RCW8TYB-5GAFJ6UN",
  "csrfToken": "..."
}
```

副作用（重要）：

1. **恢复码立即轮换**，旧码作废，新码同样只返回一次。
2. **该账号所有旧会话被撤销**（其它设备需重新恢复）。

失败：

| 状态 | error | 说明 |
| --- | --- | --- |
| 401 | `invalid_recovery_code` | 昵称不存在或恢复码错误（恒定耗时、无差异化提示） |
| 429 | `rate_limited` | 超出每 IP / 每昵称的尝试次数 |

限流默认：每 IP 每 15 分钟 10 次，每昵称每 15 分钟 5 次（可通过环境变量调整）。

---

## 7. 读取当前存档 `GET /api/runs/current`

鉴权：会话 Cookie。归属由会话决定，不接受任何 `accountId` 参数。

成功 `200`：

```json
{
  "revision": 3,
  "formatVersion": 1,
  "payload": { "hp": 80, "world": { "seed": "seed-1" } },
  "updatedAt": "2026-10-28T04:30:00.000Z"
}
```

- `payload` 是完全不透明的 JSON：服务端只做大小限制与指纹计算，不解析 World Core 语义，原样存原样取。
- 无存档：`404 run_not_found`。
- 未登录/会话过期：`401 unauthenticated`。

---

## 8. 写入当前存档 `PUT /api/runs/current`

鉴权：会话 Cookie + `X-CSRF-Token`。

请求：

```json
{ "revision": 4, "formatVersion": 1, "payload": { "hp": 70 } }
```

语义：

| 服务端当前 revision | 请求 revision | 结果 |
| --- | --- | --- |
| 无存档 | `1` | `200`，创建 |
| 无存档 | `> 1` | `409`，`details.currentRevision = 0` |
| N | `N + 1` | `200`，更新为 `N + 1` |
| N | `N`（内容与指纹完全一致） | `200` + `replayed: true`，不产生新 revision |
| N | `<= N` 或 `> N + 1`（其它情况） | `409`，`details.currentRevision = N` |

成功 `200`：

```json
{
  "revision": 4,
  "formatVersion": 1,
  "payload": { "hp": 70 },
  "updatedAt": "2026-10-28T04:31:00.000Z",
  "replayed": false
}
```

大小限制：payload 序列化后不得超过 `MAX_RUN_BYTES`（默认 1 MiB），整个请求体不得超过 `MAX_REQUEST_BYTES`（默认 1 MiB + 64 KiB），超限 `413 payload_too_large`。

```powershell
curl.exe -X PUT http://127.0.0.1:8787/api/runs/current `
  -H "Content-Type: application/json" `
  -H "Cookie: sw_sid=<token>; sw_csrf=<csrfCookie>" `
  -H "X-CSRF-Token: <csrfCookie>" `
  -d "{\"revision\":1,\"formatVersion\":1,\"payload\":{\"hp\":100}}"
```

---

## 9. 删除当前存档 `DELETE /api/runs/current`

鉴权：会话 Cookie + `X-CSRF-Token`。

- 成功：`204 No Content`（无响应体）。
- **幂等**：没有存档时同样返回 `204`。
- 删除后客户端可以从 `revision = 1` 重新开始写入。

---

## 10. 健康检查 `GET /api/health`

```json
{ "status": "ok", "service": "account-api" }
```

---

## 11. CORS 与预检

- 允许的 Origin 取自 `CORS_ORIGINS`（精确匹配 `scheme://host:port`），响应回显该 Origin 并带 `Access-Control-Allow-Credentials: true`。
- 预检 `OPTIONS` 返回 `204`，允许方法 `GET,POST,PUT,PATCH,DELETE,OPTIONS`，允许头 `Content-Type,X-CSRF-Token`。
- 非白名单 Origin 的**写请求**一律 `403 origin_not_allowed`（浏览器跨站请求必带 `Origin`；无 Origin 的非浏览器客户端不受此限制）。
- 前端 fetch 必须设置 `credentials: 'include'`，否则 Cookie 不会带上。


---

## 12. Profile（局外永久成长）

详细数据协议、字段上限、schemaVersion 演进规则与 Progression Core 对接契约见 [`profile-protocol.md`](./profile-protocol.md)。

> 与 `/api/runs/current` 严格区分：那是**一次冒险的进行中存档**（不透明 payload，可删除）；
> `/api/profile` 是**跨冒险累积的永久成长**（结构化、可校验、永不删除），两者表与 revision 完全独立。

### 12.1 读取 `GET /api/profile`

鉴权：会话 Cookie。归属由会话决定，不接受任何 `accountId` 参数。

新账号没有记录时返回默认档（`revision: 0`、`persisted: false`），而不是 404。

```json
{
  "schemaVersion": 1,
  "revision": 3,
  "persisted": true,
  "updatedAt": "2026-10-28T14:10:00.000Z",
  "profile": {
    "talents": { "talent.might": { "rank": 3 } },
    "characters": { "witch": { "skillTree": { "node.fire": 2 }, "unlockedAt": 1700000000000 } },
    "unlockedCharacters": ["knight", "witch"],
    "unlockedSpells": ["frost", "spark"],
    "resources": { "essence": 4, "gold": 120 },
    "research": { "level": 2, "points": 300, "projects": { "proj.arcane": 40 }, "activeProject": "proj.arcane" }
  },
  "csrfToken": "..."
}
```

### 12.2 全量写入 `PUT /api/profile`

鉴权：会话 Cookie + `X-CSRF-Token`。

```json
{ "schemaVersion": 1, "revision": 4, "profile": { /* 完整 ProfileData */ } }
```

成功 `200`，响应体同 12.1，另带 `replayed`。

| 状态 | error | 说明 |
| --- | --- | --- |
| 400 | `invalid_profile` | 结构/类型/范围/未知域/原型污染键非法，`details.path` 指出位置 |
| 400 | `unsupported_profile_schema` | `schemaVersion` 与服务端不符 |
| 400 | `invalid_revision` | `revision` 不是 >= 1 的整数 |
| 409 | `revision_conflict` | `details.currentRevision` 为服务端当前版本 |
| 413 | `payload_too_large` | Profile 序列化大小超过 `MAX_PROFILE_BYTES` |

### 12.3 局部写入 `PATCH /api/profile`

鉴权同上。只提交变化域，服务端在当前 Profile 上合并：

```json
{ "schemaVersion": 1, "revision": 4, "patch": { "resources": { "gold": 250 }, "research": { "points": 60 } } }
```

合并语义：`talents`/`characters`/`resources` 按顶层 key 覆盖；`unlockedCharacters`/`unlockedSpells` 取并集（只增不减）；`research` 按子字段覆盖。`patch` 不能为空对象。

`revision` 规则、幂等重放与冲突处理与 `PUT` 完全一致：相同 `revision` + 相同结果 → `200` + `replayed: true`；其它不匹配 → `409`，绝不静默覆盖。

### 12.4 ⚠️ 当前的权威性限制

`PUT/PATCH /api/profile` 目前是**客户端权威**写入：服务端只保证结构合法、归属正确、并发一致，
**不能阻止被改造的客户端写入任意（合法范围内的）成长数值**。真正的防作弊需要 Progression Core 的服务端权威结算（待集成），
详见 [`profile-protocol.md` 第 6、7 节](./profile-protocol.md)。

---

## 13. 冒险结算声明 `/api/runs/settlements`

### 13.1 提交 `POST /api/runs/settlements`

鉴权：会话 Cookie + `X-CSRF-Token`。

```json
{
  "runId": "run_01HQ7Z3M4K5N6P7Q8R9S0T",
  "claim": {
    "result": "victory",
    "durationSeconds": 420,
    "claimedRewards": { "resources": { "gold": 250 }, "spells": ["spark"], "characters": ["witch"], "talentXp": 30, "researchPoints": 12 }
  }
}
```

成功 `202 Accepted`：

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

- `runId` 唯一（数据库主键）：重复提交相同内容 → `replayed: true`；相同 `runId` 不同内容 → `409 run_id_conflict`。
- **`applied` 恒为 `false`：本接口只记录声明，不发放任何奖励**，也不改变 Profile。原因见 12.4 与 `profile-protocol.md`。

| 状态 | error | 说明 |
| --- | --- | --- |
| 400 | `invalid_run_id` | runId 缺失或格式非法（8–80 位字母数字/`-`/`_`） |
| 400 | `invalid_settlement` | claim 结构非法（`result`、`durationSeconds`、`claimedRewards` 字段与取值范围） |
| 409 | `run_id_conflict` | 该 runId 已提交过不同内容（不透露归属） |

### 13.2 列表 `GET /api/runs/settlements?limit=20`

鉴权：会话 Cookie。只返回**自己**的结算记录（按时间倒序，`limit` 上限 100）。

```json
{
  "authority": "server-reward-verification-pending",
  "trust": "unverified-client-claim",
  "settlements": [
    { "runId": "run_...", "status": "pending_verification", "result": "victory",
      "claimedRewards": { "resources": { "gold": 250 }, "spells": ["spark"], "characters": ["witch"], "talentXp": 30, "researchPoints": 12 },
      "recordedAt": "2026-10-28T14:10:00.000Z", "applied": false }
  ]
}
```
