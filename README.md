# LIBERTY OS · 个人规划与记账系统（第一阶段）

LIBERTY OS 第一阶段围绕**纯粹微信小程序 C 端记账体验**与 **Web 后台管理治理工作台**构建，所有账务计算逻辑与接口契约通过 Monorepo 内的 `@liberty/shared` 同源复用。

---

## 一、仓库结构

```text
liberty/
├── packages/
│   └── shared/              # 5大预算桶、安全周期摊销、防重校准纯函数与 Zod 契约
├── apps/
│   ├── api/                 # Hono 统一后端服务（CloudRun 容器 + 本地 PGlite 双模）
│   ├── miniprogram/         # 微信小程序端（AppID: wxadb53ec0d8e81759）
│   └── admin/               # Next.js 15 Web 管理后台（静态导出托管）
├── cloudbase/
│   └── migrations/          # CloudBase PostgreSQL 迁移脚本（RLS 开启 + 网关 RPC）
├── docs/                    # 产品需求文档、技术方案与一期实施计划
└── prototype/               # 双端可交互视觉原型
```

---

## 二、CloudBase 生产环境资源与访问地址

- **CloudBase 环境 ID**：`liberty-d7gdoydpg92d5d766`（国内站 · 上海地域 `ap-shanghai`）
- **PostgreSQL 数据库实例**：`postgres-5g70a5j8`（`SHARED` 模式，已落库 29 张 RLS 保护表与 `service_role` 专用网关 RPC `public.liberty_backend_exec`）
- **后端云托管服务（CloudRun `liberty-api`）**：
  - 基础地址：`https://liberty-api-356629-10-1317601323.sh.run.tcloudbase.com`
  - 小程序健康检查：`https://liberty-api-356629-10-1317601323.sh.run.tcloudbase.com/api/v1/health`
  - 小程序字典引导：`https://liberty-api-356629-10-1317601323.sh.run.tcloudbase.com/api/v1/config/bootstrap`
  - 管理端接口前缀：`https://liberty-api-356629-10-1317601323.sh.run.tcloudbase.com/api/admin/v1/*`
- **Web 后台管理系统（CloudBase 应用 `liberty-web`）**：
  - 访问地址：`https://liberty-web-liberty-d7gdoydpg92d5d766.webapps.tcloudbase.com/`
- **微信小程序端**：
  - AppID：`wxadb53ec0d8e81759`
  - 通信方式：`wx.cloud.callContainer`（服务名 `liberty-api`，零公网暴露内网调用）

> 说明：CloudBase 默认测试域名（`*.webapps.tcloudbase.com`）首次浏览器打开会展示平台默认测试域名提示页，绑定已备案自定义域名后自动移除。

### 语音存储、转写与智能记账

- 松开录音后，小程序上传 MP3 到私有语音桶并请求转写。存储暂不可用时，会通过已登录的语音接口直接提交录音。
- 服务端设置 `ZHIPU_ASR_MODEL=glm-asr-2512` 和 `ZHIPU_API_KEY` 后优先使用智谱转写。腾讯云备用识别使用 `TENCENT_SECRET_ID` 和 `TENCENT_SECRET_KEY`，需要一句话识别权限。未设置智谱语音模型时使用腾讯云。
- 转写完成后，小程序先显示原话，再自动按当前分类拆出收支和金额。用户核对草稿后确认入账。
- 二期月度复盘使用智谱 `glm-4-plus`。

---

## 三、核心安全与合规边界

1. **C 端唯一入口为微信小程序**：纯微信原生身份登录，**无手机号强制绑定、无短信验证码、零微信支付与零资金划扣**（仅支持从微信「文件传输助手」会话选择解压后的 `.csv` / `.xlsx` 离线账单文件导入）。
2. **B 端内置固定单管理员**：管理后台从服务端环境变量（`ADMIN_USERNAME` + `ADMIN_PASSWORD_HASH`）常量时间校验内置管理员，不提供多管理员注册或 RBAC 角色表，连续输错 5 次锁定 15 分钟。
3. **隐私隔离与只增审计**：管理端全量掩码 OpenID，零私密账单备注与零明文余额展示；全部敏感写操作强制校验 `reason` 并写入 PostgreSQL 触发器保护的只增不可删改 `admin_audit_logs`。

---

## 四、本地开发与验证命令

```bash
# 安装依赖
pnpm install

# 运行共享纯函数单测 + API 全链路集成测试（C-01 ~ C-08）
pnpm test

# 全仓严格 TypeScript 类型检查
pnpm typecheck

# 全仓构建
pnpm build

# 生成管理员密码 scrypt 哈希
pnpm --filter @liberty/api admin:hash-password "<强口令>"
```
