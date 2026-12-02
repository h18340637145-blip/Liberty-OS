/**
 * 小程序端运行环境与后端网关可移植配置中心
 * 迁移至其他云环境、自建 HTTPS 域名或新小程序主体时，仅需修改此文件。
 */
export type MpApiTransportMode = 'auto' | 'cloudrun' | 'https' | 'local';

export interface MiniProgramEnvConfig {
  /**
   * 通信传输模式：
   * - 'auto'：优先使用微信云托管 callContainer，失败自动回退 httpsApiBaseUrl / localDevApiBase
   * - 'cloudrun'：强制使用微信云托管容器调用
   * - 'https'：标准公网 HTTPS 域名直连（适用于任意云厂商 / Docker 自建部署，无需微信云托管）
   * - 'local'：本地开发服务器直连
   */
  transportMode: MpApiTransportMode;
  cloudbaseEnvId: string;
  cloudrunServiceName: string;
  httpsApiBaseUrl: string;
  localDevApiBase: string;
}

export const MP_ENV_CONFIG: MiniProgramEnvConfig = {
  transportMode: 'auto',
  cloudbaseEnvId: 'liberty-d7gdoydpg92d5d766',
  cloudrunServiceName: 'liberty-api',
  httpsApiBaseUrl: 'https://liberty-api-356629-10-1317601323.sh.run.tcloudbase.com',
  localDevApiBase: 'http://localhost:3001',
};
