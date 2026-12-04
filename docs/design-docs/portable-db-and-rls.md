# 可移植三模数据库适配器与 RLS 安全设计

> 关联源码：[apps/api/src/db/client.ts](../../apps/api/src/db/client.ts)、[cloudbase/migrations/](../../cloudbase/migrations/)、[docs/generated/db-schema.md](../generated/db-schema.md)。

## 1. 设计背景与核心挑战

LIBERTY OS 现网运行在腾讯云开发 CloudBase PostgreSQL（`SHARED` 实例模式），同时需要满足两个刚性工程诉求：
1. **本地开发与 CI 零外部依赖**：Agent 或开发者在断网或无云凭据环境下执行 `pnpm test`，必须在 3 秒内跑完真实 PostgreSQL 语法与触发器回归。
2. **无状态 HTTP 网关下的跨表事务原子性**：CloudBase 网关模式通过无状态 HTTP RPC 访问数据库，单次请求无法像长连接 TCP 那样分多次发送 `BEGIN` → `INSERT` → `UPDATE` → `COMMIT`。
3. **零云厂商锁定**：随时可切回标准 `DATABASE_URL` 自建 PostgreSQL 连接池。

## 2. 三驱动统一 `DbAdapter` 架构

`createDbAdapterFromEnv()` 按以下确定性优先级初始化底层驱动，向上暴露完全一致的 `query`、`exec`、`transaction`、`close` 接口：

| 驱动标识 (`DbDriverKind`) | 触发条件 | 底层引擎 | `db.transaction` 实现机制 |
| --- | --- | --- | --- |
| `pglite` | `LIBERTY_FORCE_PGLITE=1` 或未配置远端凭据 / Vitest 测试注入 | `@electric-sql/pglite`（WASM 内嵌 PG） | 进程内 `txChain` 串行队列锁 + 原生 `BEGIN / COMMIT / ROLLBACK`，启动时自动按序执行 `cloudbase/migrations/*.sql` |
| `postgres_tcp` | 配置了非空 `DATABASE_URL` | `pg.Pool`（标准 TCP 连接池） | 从连接池借出独立 `PoolClient` 执行原生 `BEGIN / COMMIT / ROLLBACK` |
| `cloudbase_gateway` | 配置了 `CLOUDBASE_ENV_ID` + `CLOUDBASE_API_KEY` | CloudBase PostgREST HTTP RPC | 单语句调 `liberty_backend_exec`；事务块内若所有语句无需中间读取返回值，队列化打包一次性调用 `liberty_backend_batch_exec(statements jsonb)` 在单个 PL/pgSQL 函数调用内原子执行 |

### 2.1 `cloudbase_gateway` 事务编写注意事项
- 在 `cloudbase_gateway` 模式下，若事务闭包内部需要先 `query` 某条刚写入的数据再做分支判断，请优先在**进入 `db.transaction` 前完成只读前置校验查询**（如读取原流水、账户基准、历史退款关联），而在 `db.transaction` 闭包内集中放置确定性的 `INSERT / UPDATE / DELETE` 写操作序列，确保网关可将其合并为单次原子批处理提交。
- `interpolateSql(sql, params)` 会严格校验参数索引、拒绝 `NaN`/`Infinity`、对字符串单引号双写转义并将对象序列化为 `'...'::jsonb`；所有业务 SQL **必须**使用 `$1, $2...` 占位符传参，严禁手写模板字符串拼接用户输入。

## 3. 全表 RLS 与网关存储过程安全模型

1. **49 张表 100% 开启 RLS**：
   - 迁移 1（`20261130000100`）、迁移 5（`20261202000100`）与迁移 7（`20261204000100`）对全部业务表与治理表执行 `ENABLE ROW LEVEL SECURITY`，并撤销 `PUBLIC`、`anon`、`authenticated` 的全部表权限。
   - 由于 PGlite 与纯净自建 PostgreSQL 默认不存在 `anon`/`authenticated`/`service_role` 角色，所有授权块必须包裹在 `DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '...') THEN ... END IF; END $$;` 中。
2. **网关函数防越权与防 DDL**：
   - `public.liberty_backend_exec` 与 `public.liberty_backend_batch_exec` 均校验 `current_user = 'service_role'` 与 JWT Claim `role = 'service_role'`，并通过正则 `^\s*(SELECT|INSERT|UPDATE|DELETE|WITH)\s+` 拒绝一切运行时 `DROP`、`ALTER`、`TRUNCATE`、`GRANT` 语句。
3. **修改数据库结构的标准工作流**：
   1. 在 `cloudbase/migrations/` 新增以 `YYYYMMDDHHMMSS_<snake_case>.sql` 命名的幂等迁移脚本（含新表 RLS 授权块）；
   2. 运行 `pnpm docs:gen-schema` 更新 `docs/generated/db-schema.md`；
   3. 运行 `pnpm test` 验证 PGlite 全量自动迁移通过；
   4. 远端发布时执行 `pnpm db:migrate`。
