import { randomUUID } from 'node:crypto';
import { zValidator } from '@hono/zod-validator';
import { MiniProgramLoginRequestSchema } from '@liberty/shared';
import { Hono } from 'hono';
import { type AppVariables, getMpJwtSecret } from '../../middleware/auth';
import { signJwt } from '../../utils/crypto';

export const mpAuthBootstrapRoutes = new Hono<{ Variables: AppVariables }>();

mpAuthBootstrapRoutes.get('/health', (c) =>
  c.json({
    ok: true,
    service: 'liberty-api',
    version: '1.4.0',
    stage: 'stage-3',
    surface: 'miniprogram',
    dbDriver: c.get('db').driver,
  })
);

mpAuthBootstrapRoutes.post('/auth/wechat-login', zValidator('json', MiniProgramLoginRequestSchema), async (c) => {
  const body = c.req.valid('json');
  const injectedOpenid = c.req.header('X-WX-OPENID')?.trim();
  const wxSource = c.req.header('X-WX-SOURCE')?.trim();
  const isProd = process.env.NODE_ENV === 'production';

  // 生产环境下仅信任带微信云托管内部来源标识 X-WX-SOURCE 的注入头，公网直连必须走 jscode2session
  let openid = !isProd ? injectedOpenid || '' : wxSource && injectedOpenid ? injectedOpenid : '';

  if (!openid && body.devOpenid && !isProd) {
    openid = body.devOpenid.trim();
  }

  if (!openid && body.code) {
    const appId = process.env.WECHAT_MINIAPP_APP_ID?.trim();
    const secret = process.env.WECHAT_MINIAPP_APP_SECRET?.trim();
    if (appId && secret && isProd) {
      const url = `https://api.weixin.qq.com/sns/jscode2session?appid=${encodeURIComponent(appId)}&secret=${encodeURIComponent(secret)}&js_code=${encodeURIComponent(body.code)}&grant_type=authorization_code`;
      const wxRes = await fetch(url);
      const wxJson = (await wxRes.json()) as { openid?: string; errcode?: number; errmsg?: string };
      if (!wxJson.openid) {
        return c.json({ error: 'WECHAT_AUTH_FAILED', message: wxJson.errmsg || '微信登录凭证校验失败' }, 401);
      }
      openid = wxJson.openid;
    } else if (!isProd) {
      openid = `wx_dev_${body.code}`;
    } else if (injectedOpenid && !secret) {
      openid = injectedOpenid;
    }
  }

  if (!openid) {
    return c.json({ error: 'MISSING_WECHAT_IDENTITY', message: '未获取到微信登录身份标识' }, 400);
  }

  const db = c.get('db');
  const candidateUserId = `u_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
  await db.exec(
    `INSERT INTO public.master_users (id, wechat_openid, status, token_version)
     VALUES ($1, $2, 'active', 1)
     ON CONFLICT (wechat_openid) DO NOTHING`,
    [candidateUserId, openid]
  );

  const users = await db.query<{ id: string; status: string; token_version: number }>(
    'SELECT id, status, token_version FROM public.master_users WHERE wechat_openid = $1',
    [openid]
  );
  const user = users[0];
  if (!user) {
    return c.json({ error: 'USER_INIT_FAILED', message: '主账号初始化失败' }, 500);
  }
  if (user.status !== 'active') {
    return c.json({ error: 'ACCOUNT_FROZEN', message: '该账号已被冻结，暂无法登录' }, 403);
  }

  const candidateLedgerId = `ldg_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
  await db.transaction(async (tx) => {
    await tx.exec(`INSERT INTO public.user_profiles (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING`, [
      user.id,
    ]);
    await tx.exec(
      `INSERT INTO public.ledgers (id, owner_user_id, type, name)
       VALUES ($1, $2, 'personal_default', '个人默认账本')
       ON CONFLICT (owner_user_id) WHERE type = 'personal_default' DO NOTHING`,
      [candidateLedgerId, user.id]
    );
  });

  const ledgers = await db.query<{ id: string; version: number }>(
    "SELECT id, version FROM public.ledgers WHERE owner_user_id = $1 AND type = 'personal_default'",
    [user.id]
  );
  const ledger = ledgers[0]!;

  const accessToken = signJwt(
    { sub: user.id, aud: 'miniprogram', tv: Number(user.token_version) },
    getMpJwtSecret(),
    2 * 3600
  );

  return c.json({
    accessToken,
    user: { id: user.id },
    ledger: { id: ledger.id, version: Number(ledger.version) },
  });
});

mpAuthBootstrapRoutes.get('/config/bootstrap', async (c) => {
  const db = c.get('db');
  const [paramsRows, bucketRows, catRows, annRows] = await Promise.all([
    db.query<Record<string, unknown>>('SELECT * FROM public.system_params WHERE id = $1', ['global']),
    db.query<Record<string, unknown>>('SELECT * FROM public.budget_bucket_dicts ORDER BY sort_order ASC'),
    db.query<Record<string, unknown>>(
      'SELECT * FROM public.category_dicts WHERE is_active = TRUE ORDER BY sort_order ASC'
    ),
    db.query<Record<string, unknown>>(
      "SELECT id, title, announcement_type, position FROM public.system_announcements WHERE status = 'active' ORDER BY created_at DESC LIMIT 3"
    ),
  ]);

  const sys = paramsRows[0] ?? { config_version: 'v1.0' };
  return c.json({
    configVersion: sys.config_version,
    buckets: bucketRows,
    categories: catRows,
    systemParams: sys,
    announcements: annRows,
  });
});
