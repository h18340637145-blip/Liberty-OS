import { Hono } from 'hono';
import { type AppVariables, requireMpAuth } from '../middleware/auth';
import { mpAccountRoutes } from './mp/accounts.routes';
import { mpAiReviewRoutes } from './mp/ai-reviews.routes';
import { mpAuthBootstrapRoutes } from './mp/auth-bootstrap.routes';
import { mpCareerRoutes } from './mp/career.routes';
import { mpConsoleRoutes } from './mp/console.routes';
import { mpFamilyRoutes } from './mp/family.routes';
import { mpGoalRoutes } from './mp/goals.routes';
import { mpImportRoutes } from './mp/imports.routes';
import { mpNotificationRoutes } from './mp/notifications.routes';
import { mpProfileBudgetRoutes } from './mp/profile-budget.routes';
import { mpTimeHealthRoutes } from './mp/time-health.routes';
import { mpTransactionRoutes } from './mp/transactions.routes';
import { mpVoiceAiRoutes } from './mp/voice-ai.routes';

/**
 * 小程序 C 端模块化路由总入口 (`/api/v1`)
 * 一期已按领域解耦为 7 个高内聚子路由；
 * 二期（目标树 `goals`、双人家庭空间 `family`、AI 复盘 `ai-reviews`）
 * 与三期（项目工时 `projects`、168h 时间健康 `time-health`、预警通知 `notifications`）
 * 可直接新增独立 `*.routes.ts` 在下方零侵入挂载。
 */
export const mpRoutes = new Hono<{ Variables: AppVariables }>();

mpRoutes.use('/*', async (c, next) => {
  if (
    c.req.path.endsWith('/health') ||
    c.req.path.endsWith('/auth/wechat-login') ||
    c.req.path.endsWith('/config/bootstrap') ||
    c.req.path.endsWith('/notifications/cron-scan') ||
    ((process.env.NODE_ENV !== 'production' || Boolean(process.env.ALLOW_IN_MEMORY_VOICE_STORAGE)) &&
      c.req.path.includes('/voice/local-object/'))
  ) {
    return next();
  }
  return requireMpAuth(c, next);
});

mpRoutes.route('/', mpAuthBootstrapRoutes);
mpRoutes.route('/', mpConsoleRoutes);
mpRoutes.route('/', mpProfileBudgetRoutes);
mpRoutes.route('/', mpAccountRoutes);
mpRoutes.route('/', mpTransactionRoutes);
mpRoutes.route('/', mpImportRoutes);
mpRoutes.route('/', mpVoiceAiRoutes);
mpRoutes.route('/', mpGoalRoutes);
mpRoutes.route('/', mpFamilyRoutes);
mpRoutes.route('/', mpAiReviewRoutes);
mpRoutes.route('/', mpCareerRoutes);
mpRoutes.route('/', mpTimeHealthRoutes);
mpRoutes.route('/', mpNotificationRoutes);
