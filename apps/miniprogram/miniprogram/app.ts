import { syncBootstrapConfig } from './services/api';

interface LibertyAppGlobalData {
  envId: string;
  configVersion: string;
}

App<{ globalData: LibertyAppGlobalData }>({
  globalData: {
    envId: 'liberty-d7gdoydpg92d5d766',
    configVersion: 'v1.0',
  },
  onLaunch() {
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
