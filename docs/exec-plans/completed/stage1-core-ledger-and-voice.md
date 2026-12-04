# 已完成计划归档：一期核心记账、语音拆卡与治理后台

- **状态**：Completed（代码落地并通过自动化门禁）
- **历史对照**：[docs/plan1.md](../../plan1.md)
- **关联规格**：[new-user-onboarding.md](../../product-specs/new-user-onboarding.md)、[console-and-safety-runway.md](../../product-specs/console-and-safety-runway.md)、[admin-governance-console.md](../../product-specs/admin-governance-console.md)

## 1. 目标与非目标

- **目标**：打通微信小程序纯 `OpenID` 登录、5 大桶 × 10 细分类预算与记账、基准快照余额校准、双模式月底补录、离线账单导入导出、智谱/腾讯主备语音拆卡以及 Next.js 15 Web 管理后台 7 大治理模块。
- **非目标**：不接入微信支付或手机号绑定；不设多管理员 RBAC。

## 2. 已交付任务清单

- [x] 建立 `pnpm` + `Turborepo` 工作区及 `@liberty/shared` → `miniprogram/shared` 自动同步脚本。
- [x] 实现三驱动可移植 `DbAdapter`（`pg.Pool` / CloudBase 网关批量事务 RPC / `PGlite`）与迁移 `20261130000100`～`20261202000100`。
- [x] 完成 `C-01`～`C-10` 全部核心计算与 API 路由（含防删改 `admin_audit_logs` 触发器与 `sanitizeTextForAi` 脱敏）。
- [x] 交付小程序一阶段页面（控制台、财务、个人计划、登录、共用语音抽屉）及管理后台静态导出构建。

## 3. 关键决策记录

1. **采用「基准快照 + 基准后净额」而非直接增减账户余额列**：彻底解决了用户先记日常流水、月底再校准银行卡余额时的账实覆盖冲突。
2. **引入 `liberty_backend_batch_exec` 存储过程**：解决了 CloudBase 无状态 HTTP 网关无法跨请求保持事务连接的问题，确保业务写与审计留痕同事务提交。

## 4. 验证证据

- `packages/shared/tests/calculators.test.ts`：7 项核心预算与账本纯函数测试通过。
- `apps/api/tests/stage1-api.test.ts`：11 项基于 PGlite 的端到端 API 回归测试通过（覆盖 `C-01`～`C-10`）。
- 遗留细粒度 UI 与真机复验项已移交 [active/stage2-gap-closure-and-acceptance.md](../active/stage2-gap-closure-and-acceptance.md) 与 [tech-debt-tracker.md](../tech-debt-tracker.md) 持续跟踪。
