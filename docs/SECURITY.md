# SECURITY.md — 安全模型、隐私隔离与审计合规红线

> LIBERTY OS 承载个人与伴侣高度私密的薪资、储蓄、债务风险与生活愿景数据。任何代码变更若触碰以下安全与隐私红线，一律视为阻断级缺陷（P0 Blocker）。

## 1. 认证与会话分域架构（Dual-Domain Auth）

C 端小程序与 B 端管理后台实行**密钥隔离、受众（`aud`）隔离、中间件隔离**（见 [auth.ts](../apps/api/src/middleware/auth.ts)）：

| 维度 | 微信小程序 C 端 (`/api/v1/*`) | Web 管理后台 B 端 (`/api/admin/v1/*`) |
| --- | --- | --- |
| 身份来源 | 微信原生 `wx.login` → `jscode2session` 或受信云托管内网头提取 `OpenID` | 服务端环境变量固定单管理员 `ADMIN_USERNAME` + `ADMIN_PASSWORD_HASH`（`scrypt` 常量时间比对） |
| 签名密钥与 `aud` | `JWT_SECRET` · `aud = 'miniprogram'` | 独立 `ADMIN_JWT_SECRET`（未显式配置时经 HMAC-SHA256 域分离派生）· `aud = 'admin'` |
| 会话有效期 | 访问令牌默认 `2 小时` | 固定会话有效期默认 `30 分钟`（`ADMIN_SESSION_IDLE_MINUTES`） |
| 吊销与防爆破 | 每次请求实时查库比对 `master_users.status === 'active'` 且 `token_version === claims.tv`；后台冻结账号立即递增 `token_version` 秒级踢下线 | `admin_login_attempts` 连续失败 `5 次` 锁定 `15 分钟`；审计表记录登录来源 IP |
| 传输形态 | `Authorization: Bearer <mp_jwt>` | `HttpOnly; SameSite=Strict`（生产带 `Secure`）Cookie + `sessionStorage` Bearer + 严格白名单 CORS（`resolveAllowedCorsOrigins`） |

### 1.1 公网入口防身份伪造边界
- 在非受信公网 HTTPS 直连模式下，**严禁无条件信任客户端伪造的 `x-wx-openid` 等请求头**；生产环境仅在确认流量来自微信云托管内网网关或完成服务端 `WECHAT_MINIAPP_APP_SECRET` 换票后方可签发 C 端 JWT。
- `ALLOW_IN_MEMORY_VOICE_STORAGE` 及模拟微信登录标识仅限开发与自动化测试环境启用，生产环境严禁开启。

## 2. 数据库零直连与 RLS 纵深防御

1. **全表开启 RLS 与最小权限锁死**：
   - 全部 **50 张 `public.*` 表**均执行 `ALTER TABLE ... ENABLE ROW LEVEL SECURITY`，并显式 `REVOKE ALL FROM PUBLIC, anon, authenticated`。
   - 前端（小程序与静态后台）**绝对禁止**持有任何数据库直连凭据或 CloudBase 客户端直查表权限；100% 数据读写必须流经 `apps/api` 服务端鉴权路由。
2. **网关存储过程二次角色校验**：
   - `public.liberty_backend_exec` 与 `public.liberty_backend_batch_exec` 在数据库内部二次校验 `current_user = 'service_role'` 且 `request.jwt.claims->>'role' = 'service_role'`，并用正则硬性拦截一切非 `SELECT | INSERT | UPDATE | DELETE | WITH` 语句，阻断运行时 DDL 注入。

## 3. 个人与伴侣隐私硬隔离边界

1. **伴侣私人资产绝对黑盒**：
   - 双人家庭空间内，伴侣仅可见：共同认可的汇总指标、共同账单、本人参与的内部转账（仅含姓名、金额、日期、状态）及主动勾选 `is_shared = true` 的愿望/共识。
   - **严禁泄露字段**：任何 `/api/v1/family/*` 或 `/api/v1/ai/reviews/*` 响应与日志中，严禁返回伴侣私人 `accounts` 的名称、卡号、单卡余额、待补期初明细或 `scope = 'personal'` 私人流水；即使伴侣关闭或仅开启汇总授权，AI 提示词与返回依据也严禁通过差额反推伴侣私人消费。
2. **管理端最小可见性与强制留痕**：
   - Web 后台用户列表默认通过 `maskOpenid` 掩码展示微信 `OpenID`（如 `oX9a1***8f2c`），且**不展示用户私密记账备注、不明文罗列私人单卡敏感明细**。
   - 管理员查看完整 `OpenID`（`/users/:id/unmask`）、冻结/解冻用户、导出平台月度桶级聚合 CSV，必须提交非空 `reason` 并同事务写入不可篡改审计表。
   - **越权禁令**：管理员在后台仅可诊断家庭空间状态，**严禁代替伴侣任一方批准或驳回业务改删账申请**。
3. **外发大模型 PII 强制脱敏（[sanitize.ts](../apps/api/src/utils/sanitize.ts)）**：
   - 一切消费说明、语音转写文本、备忘录粘贴文本快记或复盘上下文在发往智谱 API 前，必须先调用 `sanitizeTextForAi` 剥离 13–19 位银行卡号（`[已脱敏卡号]`）、中国大陆手机号（`[已脱敏手机号]`）与含数字长订单号（`[已脱敏单号]`），并将脱敏命中次数记入 `ai_usage_logs.sanitized_hits`。

## 4. 只增不可篡改审计（Immutable Audit Log）

- `public.admin_audit_logs` 同时施加**双重防篡改锁**：
  1. 权限层：`REVOKE UPDATE, DELETE, TRUNCATE ON TABLE public.admin_audit_logs FROM service_role;`
  2. 触发器层：`trg_prevent_admin_audit_mutation` 在任何环境（含本地 `PGlite` 与自建 `postgres` 超级用户）拦截 `BEFORE UPDATE OR DELETE`，直接抛出 `ADMIN_AUDIT_LOGS_IMMUTABLE`。
- 任何迁移脚本或业务代码严禁删除、禁用或绕过该触发器。

## 5. 密钥与环境文件卫生规范

- 敏感凭据（`JWT_SECRET`、`ADMIN_JWT_SECRET`、`ADMIN_PASSWORD_HASH`、`CLOUDBASE_API_KEY`、`WECHAT_MINIAPP_APP_SECRET`、`ZHIPU_API_KEY`、`TENCENT_SECRET_KEY`）仅通过运行环境变量注入。
- 本地 `.env`、`.env.production.local`、`.admin-credentials.local` 已被 `.gitignore` 排除：**AI Agent 严禁将这些文件中的真实密钥复制到代码、测试断言、提交说明或任何文档中**。
- 全局异常处理器（[app.ts](../apps/api/src/app.ts) `app.onError`）严禁回显 `process.env` 或 `x-cloudbase-context` 内部上下文头。
