# 目标树日历并集引擎与双人家庭隐私协作设计

> 关联源码：[packages/shared/src/calculators/goals.ts](../../packages/shared/src/calculators/goals.ts)、[packages/shared/src/calculators/family.ts](../../packages/shared/src/calculators/family.ts)、[apps/api/src/routes/mp/goals.routes.ts](../../apps/api/src/routes/mp/goals.routes.ts)、[apps/api/src/routes/mp/family.routes.ts](../../apps/api/src/routes/mp/family.routes.ts)。

## 1. 四层目标树与双轨独立进度模型（2026-12-04）

### 1.1 层级与时间区间硬校验（`validateGoalHierarchyAndBounds`）
- 层级顺序：`five_year` → `annual` → `quarterly` → `monthly`。
- 季度目标必须挂载在已保存的 `annual` 目标下；月度目标必须挂载在 `quarterly`（或 `annual`）目标下，且 `startDate` 与 `endDate` **必须落在同一自然月**（`YYYY-MM` 前缀一致）。
- 任何子目标的 `[startDate, endDate]` 必须严格包含于父目标 `[startDate, endDate]` 之内。

### 1.2 轨道一：月度目标日历与自然日并集去重（`computeGoalTreeWithCalendar`）
- **三态持久化（`public.goal_daily_marks`）**：
  - `status = 'achieved'`（✓ 已达成，计入分子）；
  - `status = 'missed'`（× 未达成，不计分子，但 UI 独立显示 `×`）；
  - 无表记录 = `unmarked`（未标记，不计分子）。
  - 日期写边界（`validateGoalCalendarMarkDate`）：仅允许修改目标 `[startDate, endDate]` 内且 `<= today` 的日期，未来日期硬拦截。
- **UTC 纯净日期枚举**：`enumerateIsoDates` 全部使用 `Date.UTC` 步进，杜绝跨时区或夏令时产生一天偏移。
- **上级节点并集去重公式**：
  设某季度或年度目标 $G$ 的所有非归档下属月度目标集合为 $M(G)$：
  $$\text{PlannedDays}(G) = \left| \bigcup_{m \in M(G)} \text{Dates}(m.\text{startDate}, m.\text{endDate}) \right|$$
  $$\text{AchievedDays}(G) = \left| \bigcup_{m \in M(G)} \{ d \in \text{Planned}(m) \mid \text{mark}(m, d) = \text{'achieved'} \} \right|$$
  - 当 $\text{PlannedDays}(G) = 0$ 时，状态为 `pending_monthly_breakdown`，展示 `「待拆解月度目标」`（`progressPercent = null`）。
  - 当 $\text{PlannedDays}(G) > 0$ 时，$\text{progressPercent} = \text{round}(\text{AchievedDays} / \text{PlannedDays} \times 100)$。同日多个月度目标同时打勾只计 1 天，彻底杜绝子目标算术平均失真。
  - 原 `goal_actions` 表仅作历史数据保留，彻底退出日常操作与进度计算。

### 1.3 轨道二：可选金额量化开关（`quantify_by_amount`）
- 新目标默认 `quantify_by_amount = false`，无需填写金额即可保存；开启时强制校验 `metric_type !== 'qualitative_milestone'` 且 `target_cents > 0`。
- 开启后独立输出 `amountProgress`（账本实绩、目标金额、完成率），切换开关绝不清除 `goal_daily_marks` 日历记录：
  - `total_savings_stock`：已确认纳入储蓄账户余额总和（本人账户互转净变化为 `0`）；
  - `period_net_savings`：周期内对外净收支（剔除本人互转与校准差额；个人口径计入已确认家庭内部转账净分摊，家庭口径内部转账相抵为 `0`）；
  - `income_target`：按源流水唯一 `id` 去重统计有效收入，带 `bonus_period` 的季度奖/年终奖按奖金归属期归入对应季度与年度目标。

## 2. 双人家庭共同空间状态机与隐私架构

```mermaid
stateDiagram-v2
    [*] --> Invited: A 创建空间并生成 24h 邀请码
    Invited --> Active: B 校验无其他活跃家庭并加入 (effective_month 锁定当月)
    Active --> Archived: A 或 B 主动退出家庭 (未决转账与改账单自动 voided_on_exit)
    Archived --> Active: 原两人再次组家 (匹配 pair_fingerprint 自动恢复历史只读账单，不重计)
```

### 2.1 四大协作与隐私不变量
1. **双人上限与单活跃家庭索引**：数据库部分唯一索引 `uniq_family_members_one_active_per_user` 保证任意时刻每人最多属于 1 个活跃家庭，且每户最多 2 名成员。
2. **组家当月预算生效与房租替代（`computeFamilyMonthlyOverview`）**：
   - `targetMonth < effective_month` 时不回溯合并组家前历史；
   - `targetMonth >= effective_month` 时，若 `joint_rent_budget_cents` 为 `null`，置 `rentPendingConfirm = true` 并返回 `null` 预算花销；确认后用一份 `joint_rent_budget_cents` 替代双方各自的个人房租预算基线。
3. **内部转账双侧盲签（`family_internal_transfers`）**：
   - 发起方仅绑定本人 `from_account_id`，状态为 `pending_confirm`（此时双方余额均不变）；
   - 收款方选定本人 `to_account_id` 确认后转为 `confirmed`，同事务生成对应收支影响但过滤双方的账户名称/卡号字段，且收款不计入收款方个人年度收入目标。
4. **共同记录双向审批与退出归档（`family_change_requests`）**：
   - 修改或删除任何共同账单或已确认内部转账，必须由一方发起 `pending` 申请（`uniq_family_pending_change_target` 防并发重复申请），仅另一方伴侣有权审批执行（`requested_by !== currentUserId`）。
   - 任一方退出时，空间转为 `archived`（历史记录双方只读可见，未决单统一转为 `voided_on_exit`）；同一对伴侣重聚时通过字典序 `buildPairFingerprint(userA, userB)` 定位原空间恢复，绝不产生幽灵副本。
