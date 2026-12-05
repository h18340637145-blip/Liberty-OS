import { registerPrivacyListener } from './services/privacy';
import { MP_ENV_CONFIG } from './config/env';
import { syncBootstrapConfig } from './services/api';

interface LibertyAppGlobalData {
  envId: string;
  configVersion: string;
}

App<{ globalData: LibertyAppGlobalData }>({
  globalData: {
    envId: MP_ENV_CONFIG.cloudbaseEnvId,
    configVersion: 'v1.0',
  },
  onLaunch() {
    registerPrivacyListener();
    const wxWithCloud = wx as unknown as {
      cloud?: {
        init: (options: { env: string; traceUser?: boolean }) => void;
      };
    };
    if (wxWithCloud.cloud && typeof wxWithCloud.cloud.init === 'function') {
      wxWithCloud.cloud.init({
        env: this.globalData.envId,
        traceUser: true,
      });
    }
    void syncBootstrapConfig().then((boot) => {
      if (boot?.configVersion) {
        this.globalData.configVersion = boot.configVersion;
      }
    });
  },
});
