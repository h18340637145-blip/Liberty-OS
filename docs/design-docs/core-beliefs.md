# Core Beliefs — LIBERTY OS 核心工程信念与公理

> **“当 Agent 产出错误代码或偏离业务时，问题不在于提示词不够礼貌，而在于 Harness 缺少清晰边界与机械反压。”**
> 本文定义本仓库一切技术决策的第一性原则，优先级高于局部编码便利。

## 公理 1：仓库即唯一事实源（Repository as the Single System of Record）
- 任何口头约定、隐含口径、历史踩坑结论与待补缺口，只要未写入本仓库 Markdown 或测试断言，对下一个会话的 Agent 而言就等于**不存在**。
- 根级 [AGENTS.md](../../AGENTS.md) 永远保持在 120 行以内只做导航地图；具体细节下沉到 `docs/` 专题文件，避免上下文污染（Context Rot）。

## 公理 2：胖纯函数内核，薄状态外壳（Fat Pure Core, Thin Stateful Shell）
- 凡是可给定输入推导输出的业务规则——预算配比、保障桶年滚存、安全周期摊销、月底补录、垫付结算、原付款删除影响、目标日历自然日并集、家庭月度房租替代、AI 7 天门控——**必须写成 `@liberty/shared` 中的零副作用纯函数**。
- Hono 路由只负责鉴权、读写事务编排与 DTO 转换；小程序与后台页面只负责渲染与交互回滚。

## 公理 3：精确整数与显式未知态（Exact Integers & Explicit Unknowns）
- **拒绝浮点货币**：金额一律用整型分（`_cents`），比例一律用整型基点（`_bp`）。
- **拒绝把“未知”伪装成 `0`**：
  - 未建立期初的账户标记 `pending_initial = true`，单列计数，不按 `0` 混入储蓄或安全周期；
  - 家庭未设置共同房租时返回 `rentPendingConfirm = true`、预计花销 `null`，绝不按房租 `¥0` 算出虚假结余；
  - 年度/季度目标尚未拆解月度子目标时返回 `pending_monthly_breakdown`（「待拆解月度目标」），绝不与“已拆解但 0 天打勾（`0%`）”混为一谈。

## 公理 4：云端原生体验，零厂商锁定架构（Cloud-Native UX, Zero Vendor Lock-In）
- 生产环境充分利用微信云托管内网免鉴权调用与 CloudBase 托管设施降低运维负担；但代码架构必须保证**随时可在 10 分钟内通过 `docker-compose.yml` + 标准 PostgreSQL 15 + HTTPS 域名完整迁出**：
  - 数据库层通过 `DbAdapter` 同时支持 `postgres_tcp`、`cloudbase_gateway` 与本地内存 `pglite`；
  - 小程序层通过 `MP_ENV_CONFIG` 支持一键切至标准 `https`；
  - 管理后台采用纯静态导出（`output: 'export'`），不绑定特定 Serverless SSR 平台。

## 公理 5：隐私内生与受门控的人机协同 AI（Privacy by Construction & Gated AI）
- 伴侣隐私隔离与管理员脱敏必须在**查询与序列化边界**完成，绝不依赖前端隐藏字段。
- AI 只做两件事：**降低录入阻力**（语音转草稿卡）与**基于充分事实做结构化整理**（满 7 个实记自然日后的月度复盘）。事实不足时硬阻断，外发前必脱敏，落库生效前必经人类确认。

## 公理 6：用机械门禁替代口头叮嘱（Mechanical Backpressure Over Wishes）
- 每一条重要规则都应转化为自动失败的传感器：
  - 审计不可删改 → PostgreSQL `BEFORE UPDATE OR DELETE` 触发器直接抛错；
  - 垫付不超本金 → 数据库 `CHECK (reimbursed_cents + converted_expense_cents <= amount_cents)` + 共享纯函数双保险；
  - 文档不腐化、分层不越界 → `pnpm harness:check` 自动拦截死链、Schema 漂移与违规跨包引用。
