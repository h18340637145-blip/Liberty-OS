import { createHmac } from 'node:crypto';
import { getCookie } from 'hono/cookie';
import type { Context, Next } from 'hono';
import type { DbAdapter } from '../db/client';
import { verifyJwt } from '../utils/crypto';

export interface MpAuthContext {
  userId: string;
  ledgerId: string;
  openid: string;
}

export interface AppVariables {
  db: DbAdapter;
  mpUser?: MpAuthContext;
  adminActor?: string;
}

export function getMpJwtSecret(): string {
  return process.env.JWT_SECRET?.trim() || 'liberty-dev-secret-change-in-production-32chars';
}

export function getAdminJwtSecret(): string {
  const explicit = process.env.ADMIN_JWT_SECRET?.trim();
  if (explicit) return explicit;
  const baseMpSecret = process.env.JWT_SECRET?.trim();
  if (baseMpSecret) {
    return createHmac('sha256', baseMpSecret).update('liberty-os-admin-jwt-domain-v1').digest('hex');
  }
  return 'liberty-admin-dev-secret-change-in-production-32chars';
}

export const ADMIN_COOKIE_NAME = 'liberty_admin_session';

export async function requireMpAuth(c: Context<{ Variables: AppVariables }>, next: Next): Promise<Response | void> {
  const authHeader = c.req.header('Authorization') ?? '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!token) {
    return c.json({ error: 'UNAUTHORIZED', message: '请先使用微信登录小程序' }, 401);
  }

  const claims = verifyJwt(token, getMpJwtSecret(), 'miniprogram');
  if (!claims) {
    return c.json({ error: 'INVALID_TOKEN', message: '登录凭证无效或已过期' }, 401);
  }

  const db = c.get('db');
  const users = await db.query<{
    id: string;
    wechat_openid: string;
    status: string;
    token_version: number;
  }>('SELECT id, wechat_openid, status, token_version FROM public.master_users WHERE id = $1', [claims.sub]);

  const user = users[0];
  if (!user || user.status !== 'active' || user.token_version !== claims.tv) {
    return c.json({ error: 'ACCOUNT_FROZEN_OR_REVOKED', message: '当前账号已被冻结或登录态已失效' }, 401);
  }

  const ledgers = await db.query<{ id: string }>(
    "SELECT id FROM public.ledgers WHERE owner_user_id = $1 AND type = 'personal_default'",
    [user.id]
  );
  const ledger = ledgers[0];
  if (!ledger) {
    return c.json({ error: 'LEDGER_MISSING', message: '未找到默认个人账本' }, 500);
  }

  c.set('mpUser', {
    userId: user.id,
    ledgerId: ledger.id,
    openid: user.wechat_openid,
  });
  await next();
}

export async function requireAdminAuth(c: Context<{ Variables: AppVariables }>, next: Next): Promise<Response | void> {
  const cookieToken = getCookie(c, ADMIN_COOKIE_NAME);
  const authHeader = c.req.header('Authorization') ?? '';
  const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const token = cookieToken || bearerToken;

  if (!token) {
    return c.json({ error: 'ADMIN_UNAUTHORIZED', message: '请先登录内置管理员后台' }, 401);
  }

  const claims = verifyJwt(token, getAdminJwtSecret(), 'admin');
  if (!claims) {
    return c.json({ error: 'ADMIN_FORBIDDEN', message: '管理会话无效或无权访问' }, 401);
  }

  const configuredAdmin = process.env.ADMIN_USERNAME?.trim() || 'admin';
  if (claims.sub !== configuredAdmin) {
    return c.json({ error: 'ADMIN_MISMATCH', message: '管理员身份已变更，请重新登录' }, 401);
  }

  c.set('adminActor', claims.sub);
  await next();
}
