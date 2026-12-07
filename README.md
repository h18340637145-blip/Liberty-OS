# LIBERTY OS · 个人及伴侣家庭人生规划与现金流管理系统

> **LIBERTY · Design Your Life, Own Your Time.**（规划人生 · 管理资源 · 建立安全感 · 获得自由）
>
> **面向 AI Coding Agent 与开发者的首要入口**：请先阅读 [AGENTS.md](./AGENTS.md) 与 [ARCHITECTURE.md](./ARCHITECTURE.md)。本仓库采用严格的 **Harness Engineering** 渐进式知识库架构管理全部产品规格、设计决策、执行计划与机械校验门禁。

---

## 一、仓库结构（Agent-First Monorepo）

```text
liberty/
├── AGENTS.md                # AI Agent 启动导航地图（<=120 行硬上限）
├── ARCHITECTURE.md          # 全局系统拓扑、包分层单向依赖与领域映射
├── packages/
│   └── shared/              # 5大预算桶、安全周期、垫付/原付款删除、目标日历、家庭分摊、7天门控纯函数与 Zod 契约
├── apps/
│   ├── api/                 # Hono 统一后端服务（PG 连接池 / CloudBase 网关批量事务 RPC / 本地 PGlite 三模）
│   ├── miniprogram/         # 原生微信小程序端（AppID: wxadb53ec0d8e81759，5 底栏 + 8 二级页 + 10 模块共用语音抽屉与文本快记）
│   └── admin/               # Next.js 15 Web 治理后台（静态导出 out/，7 大治理模块）
├── cloudbase/
│   └── migrations/          # 9 份版本化 PostgreSQL 迁移脚本（50 张 RLS 保护表 + 网关事务 RPC + 防篡改审计触发器）
├── scripts/                 # Schema 自动生成器与 Harness 机械门禁脚本
├── docs/                    # 结构化 Harness 知识库（design-docs / product-specs / exec-plans / generated / references）
└── prototype/               # 早期双端视觉参考原型（只读归档）
```

---

## 二、CloudBase 生产环境资源与可移植架构

- **CloudBase 环境 ID**：`liberty-d7gdoydpg92d5d766`（国内站 · 上海地域 `ap-shanghai`）
- **PostgreSQL 数据库实例**：`postgres-5g70a5j8`（`SHARED` 模式，已应用 9 份迁移、共 **50 张 RLS 保护表**，仅开放 `service_role` 调用 `liberty_backend_exec` 与 `liberty_backend_batch_exec`）
- **后端云托管服务（CloudRun `liberty-api`）**：
  - 基础地址：`https://liberty-api-356629-10-1317601323.sh.run.tcloudbase.com`
  - 小程序健康检查：`/api/v1/health` ｜ 字典引导：`/api/v1/config/bootstrap`
  - 管理端接口前缀：`/api/admin/v1/*`
- **Web 后台管理系统（CloudBase 静态托管 `liberty-web`）**：
  - 访问地址：`https://liberty-web-liberty-d7gdoydpg92d5d766.webapps.tcloudbase.com/`
- **微信小程序端**：
  - AppID：`wxadb53ec0d8e81759`（支持 `auto` / `cloudrun` / `https` / `local` 四种可移植网关模式）
- **自建零厂商锁定部署**：根目录提供 `docker-compose.yml` 与 `pnpm db:migrate`，配置标准 `DATABASE_URL` 即可一键迁往任意标准服务器。

---

## 三、核心安全与业务红线

1. **C 端纯粹记账边界**：纯微信原生 `OpenID` 登录，**无手机号强制绑定、无短信验证码、零微信支付与零真实资金划扣**。
2. **B 端分域单管理员与只增审计**：内置管理员采用独立 `ADMIN_JWT_SECRET` 与常量时间 `scrypt` 校验（连续失败 5 次锁定 15 分钟）；管理端全量掩码 `OpenID`，所有高危写操作强制填写 `reason` 并同事务写入触发器防删改的 `admin_audit_logs`。
3. **AI 防幻觉与隐私隔离**：外发智谱模型（`glm-asr-2512` 转写、`glm-4-flash` 全站 10 模块语音/文本快记拆卡、`glm-4-plus` 月度复盘）前强制脱敏卡号/手机号/长单号；月度复盘执行 **7 个实记自然日硬门控**，且严禁读取或推算伴侣未授权的私人消费明细。

---

## 四、本地开发与 Harness 门禁命令

```bash
# 安装依赖
pnpm install

# 编译共享包并同步至小程序 miniprogram/shared
pnpm --filter @liberty/shared build

# 从 SQL 迁移重新生成 docs/generated/db-schema.md
pnpm docs:gen-schema

# 运行 Harness 机械门禁（目录结构、AGENTS.md 行数、死链、Schema 零漂移、分层依赖边界）
pnpm harness:check

# 运行共享纯函数单测 + API 全链路 PGlite 集成测试（一期至三期全部核心算例）
pnpm test

# 全仓严格 TypeScript 类型检查与生产构建
pnpm typecheck
pnpm build
```
