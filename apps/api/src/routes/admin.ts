import { Hono } from 'hono';
import { type AppVariables, requireAdminAuth } from '../middleware/auth';
import { adminAiGovernanceRoutes } from './admin/ai-governance.routes';
import { adminAuditRoutes } from './admin/audit.routes';
import { adminAuthOverviewRoutes } from './admin/auth-overview.routes';
import { adminConfigsRoutes } from './admin/configs.routes';
import { adminJobsAnnouncementsRoutes } from './admin/jobs-announcements.routes';
import { adminReconcileImportsRoutes } from './admin/reconcile-imports.routes';
import { adminUsersRoutes } from './admin/users.routes';

/**
 * Web 后台管理系统路由总入口 (`/api/admin/v1`)
 * 对应 PRD §11–§17 全部 7 大治理模块，所有高危变更统一走 `db.transaction` 同事务写入不可篡改审计表。
 */
export const adminRoutes = new Hono<{ Variables: AppVariables }>();

adminRoutes.use('/*', async (c, next) => {
  if (c.req.path.endsWith('/auth/login')) return next();
  return requireAdminAuth(c, next);
});

adminRoutes.route('/', adminAuthOverviewRoutes);
adminRoutes.route('/', adminUsersRoutes);
adminRoutes.route('/', adminReconcileImportsRoutes);
adminRoutes.route('/', adminConfigsRoutes);
adminRoutes.route('/', adminAiGovernanceRoutes);
adminRoutes.route('/', adminJobsAnnouncementsRoutes);
adminRoutes.route('/', adminAuditRoutes);
