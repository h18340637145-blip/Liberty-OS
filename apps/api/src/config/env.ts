export interface RuntimeCapabilities {
  nodeEnv: string;
  wechatMiniappAppId: string;
  dbDriver: 'postgres_tcp' | 'cloudbase_gateway' | 'pglite';
  storageDriver: 'cloudbase_storage' | 'local_storage';
  asrPrimaryModel: string | null;
  asrFallbackModel: string | null;
  activeAsrSummary: string;
  fastLlmDefault: string;
  proLlmDefault: string;
  allowedCorsOrigins: string[];
}

export function resolveAllowedCorsOrigins(): string[] {
  const configured = (process.env.WEB_PUBLIC_URL ?? '')
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);

  const envId = process.env.CLOUDBASE_ENV_ID?.trim();
  const dynamicCloudBaseOrigins = envId
    ? [`https://liberty-web-${envId}.webapps.tcloudbase.com`]
    : [];

  return Array.from(
    new Set([
      ...configured,
      ...dynamicCloudBaseOrigins,
      'http://localhost:3000',
    ])
  );
}

export function getRuntimeCapabilities(activeDbDriver?: RuntimeCapabilities['dbDriver']): RuntimeCapabilities {
  const forcePglite = process.env.LIBERTY_FORCE_PGLITE === '1';
  const hasDatabaseUrl = Boolean(process.env.DATABASE_URL?.trim());
  const envId = process.env.CLOUDBASE_ENV_ID?.trim();
  const cbKey = process.env.CLOUDBASE_API_KEY?.trim();
  const forceLocalStorage = process.env.LIBERTY_FORCE_LOCAL_STORAGE === '1';

  const dbDriver: RuntimeCapabilities['dbDriver'] =
    activeDbDriver ??
    (forcePglite
      ? 'pglite'
      : hasDatabaseUrl
        ? 'postgres_tcp'
        : envId && cbKey && process.env.NODE_ENV === 'production'
          ? 'cloudbase_gateway'
          : 'pglite');

  const storageDriver: RuntimeCapabilities['storageDriver'] =
    !forceLocalStorage && envId && cbKey ? 'cloudbase_storage' : 'local_storage';

  const zhipuAsr =
    process.env.ZHIPU_API_KEY?.trim() && process.env.ZHIPU_ASR_MODEL?.trim()
      ? process.env.ZHIPU_ASR_MODEL.trim()
      : null;
  const tencentAsr =
    process.env.TENCENT_SECRET_ID?.trim() && process.env.TENCENT_SECRET_KEY?.trim()
      ? 'tencent-asr-16k_zh'
      : null;

  const activeAsrSummary =
    zhipuAsr && tencentAsr
      ? `${zhipuAsr}（主） / ${tencentAsr}（备）`
      : zhipuAsr
        ? `${zhipuAsr}（智谱语音识别）`
        : tencentAsr
          ? `${tencentAsr}（腾讯云一句话识别）`
          : '未配置外部 ASR（手填模式）';

  return {
    nodeEnv: process.env.NODE_ENV?.trim() || 'development',
    wechatMiniappAppId: process.env.WECHAT_MINIAPP_APP_ID?.trim() || '未配置（开发模拟模式）',
    dbDriver,
    storageDriver,
    asrPrimaryModel: zhipuAsr ?? tencentAsr,
    asrFallbackModel: zhipuAsr ? tencentAsr : null,
    activeAsrSummary,
    fastLlmDefault: process.env.ZHIPU_FAST_MODEL?.trim() || 'glm-4-flash',
    proLlmDefault: process.env.ZHIPU_PRO_MODEL?.trim() || 'glm-4-plus',
    allowedCorsOrigins: resolveAllowedCorsOrigins(),
  };
}
