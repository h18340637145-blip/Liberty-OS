# 账务、预算大桶、工作垫付与原付款删除引擎设计

> 关联源码：[packages/shared/src/calculators/budget.ts](../../packages/shared/src/calculators/budget.ts)、[packages/shared/src/calculators/ledger.ts](../../packages/shared/src/calculators/ledger.ts)、[apps/api/src/routes/mp/transactions.routes.ts](../../apps/api/src/routes/mp/transactions.routes.ts)。

## 1. 预算控制层与记账分类层解耦模型

系统将预算考核周期与日常消费标签解耦为两层：

| 预算桶代码 (`bucket_code`) | 名称 | 默认基点 (`ratio_bp`) | 考核周期 (`cycle`) | 归属的 10 个标准支出分类 (`category_code`) |
| --- | --- | --- | --- | --- |
| `essential` | 基础必要生活 | `3600` (36.0%) | `monthly` | `housing`（居住）、`dining`（餐饮，新建普通支出默认项）、`transport`（交通） |
| `flexible` | 弹性生活与出行 | `1700` (17.0%) | `monthly` | `lifestyle`（生活与娱乐，含独立「游戏」子预算）、`travel`（旅行）、`homecoming`（回家探亲） |
| `protection` | 保障与防风险 | `400` (4.0%) | **`annual_rollover`** | `insurance`（保险：本人/长辈）、`medical`（医疗：药品/门诊检查/治疗） |
| `growth` | 成长与个人事业 | `350` (3.5%) | `monthly` | `startup`（个人创业）、`learning`（个人提升） |
| `savings` | 储蓄目标 | `3950` (39.5%) | `target_only` | 无支出细分类（计划储蓄额，不计入支出预算） |

- **超支判定函数 `isBucketOverspent`**：`protection` 严格对比 `yearCumulativeSpentCents > yearRolloverBudgetCents`（`monthlyAmountCents * 12`），其余三个支出桶对比当月预算额。
- **工资生效月历史隔离 `resolveEffectiveSalaryCents`**：查找 `effective_month <= targetMonth` 中最近一条税后月薪；修改未来工资绝不篡改已发生历史月份的预算分母。

## 2. 账户余额「基准快照 + 基准后净现金流」派生公式

为彻底消除“边记历史补账、边校准当前卡余额”引发的账实错乱，系统不维护可变余额累加器，而是由 `computeAccountCurrentBalanceCents` 实时计算：

$$\text{CurrentBalance} = \text{baseline\_balance\_cents} + \sum_{t.\text{occurred\_at} > \text{baseline\_at}} \Delta(t)$$

- `pending_initial = true` 的账户允许正常记账，但在 `computeTotalSavingsCents` 与 `computeRunway` 中自动剔除并计入 `pendingInitialCount`。
- 校准操作（`POST /accounts/:id/calibrate`）写入 `account_calibrations` 并将账户 `baseline_balance_cents` 与 `baseline_at` 推进至当前时刻，同时清除校准月及以前月份的 `monthly_lump_sums.needs_calibration` 提示标记。

## 3. 月底双模式补录与事后手记冲减闭环

1. **双模式计算（`computeMonthEndSupplement`）**：
   - `mode = 'full'`（全额模式）：输入当月实际总支出 $T$，若 $T < \text{itemized}$ 抛 `LUMP_SUM_BELOW_ITEMIZED` 拦截；否则得出补录余款 $R = T - \text{itemized}$。
   - `mode = 'diff'`（差额模式）：直接输入未逐笔记账差额 $R \ge 0$，月报总支出为 $\text{itemized} + R$。
   - **铁律**：补录余款 $R$ 仅计入月报与总支出统计，**绝不扣减任何资金账户余额**。
2. **手记冲减与逆向恢复**：
   - 当月存在 $R > 0$ 时补记一笔普通支出，若用户选择「已包含在月底补录里」，调用 `deductFromLumpSumResidual` 扣减 `monthly_lump_sums.residual_cents`，并在该笔 `transactions.deducted_lump_sum_cents` 上记录冲减额。
   - 若日后删除该笔流水，系统依据 `deducted_lump_sum_cents` 自动等额回补当月补录余款。

## 4. 工作垫付 4 专类与结算不变量（2026-12-04）

- **4 项专用垫付分类（`WorkAdvanceCategoryCode`）**：`adv_transport`（交通）、`adv_dining`（餐饮）、`adv_supplies`（用品）、`adv_labor`（用工），存于 `transactions.advance_category_code`，`tx_kind = 'advance_out'`。
- **现金流与预算解耦**：
  1. **垫付发生时**：`direction = 'expense'`，立即扣减付款账户余额（真实垫出了现金），但 `computeBucketNetExpenseCents` 对未转消费的 `advance_out` 计个人消费预算为 `0`；
  2. **报销回款时（`action = 'reimburse'`）**：生成 `tx_kind = 'reimbursement_in'`、`direction = 'income'` 流水增加收款账户余额，累加原单 `reimbursed_cents`（不计入个人工资收入目标）；
  3. **差额转本人消费时（`action = 'convert_remainder_to_expense'`）**：要求必选普通支出分类，将剩余未报销额累加至原单 `converted_expense_cents` 并更新对应月预算桶已用额，**不新增支出流水、不二次扣减资金账户余额**；
  4. **本金硬上限**：数据库约束与 `computeAdvanceSettlementUpdate` 双重保证 `reimbursed_cents + converted_expense_cents <= amount_cents`。

## 5. 原付款删除规则（替代旧跨月退款入口，2026-12-04）

独立跨月退款录入入口已下线。全额退款统一在原付款发生月执行删除，由 `evaluateOriginalPaymentDeletionImpact` 严格核定四重边界：
1. **防历史退款双重冲减**：查询是否存在 `linked_tx_id = target.id AND tx_kind = 'refund'` 的历史记录；若存在，返回 `blocked = true`（`HISTORICAL_REFUND_ALREADY_APPLIED`）硬阻断删除。
2. **原月预算回退、退款月零污染**：删除后仅减少原 `budget_month` 的逐笔支出与 `monthly_budgets.cached_spent_cents`，不在当前月份产生任何新增收入。
3. **校准基准时点保护**：
   - 若 `occurred_at > account.baseline_at`：删除后账户动态派生余额自动恢复该笔金额（`restored_after_baseline`）；
   - 若 `occurred_at <= account.baseline_at`：该笔交易已被后续人工校准余额吸收，保留已确认校准基准不变（`retained_calibration_baseline`），在预览弹窗明确告知用户按实际卡余额核对。
4. **共同账单保护**：`scope = 'family'` 的共同账单禁止单方直接删除，必须走家庭双向改删审批流。
