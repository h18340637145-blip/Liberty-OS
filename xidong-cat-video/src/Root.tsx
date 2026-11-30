import React from "react";
import { Composition, Still } from "remotion";
import timings from "./data/timings.json";
import { VIDEO_CONFIG } from "./data/script";
import { CatSittingVideo } from "./CatSittingVideo";
import { XiaohongshuCover } from "./scenes/XiaohongshuCover";

export const RemotionRoot: React.FC = () => {
  return (
    <>
      <Composition
        id="CatSittingVoiced"
        component={CatSittingVideo}
        durationInFrames={timings.totalFrames}
        fps={timings.fps}
        width={VIDEO_CONFIG.width}
        height={VIDEO_CONFIG.height}
        defaultProps={{ mode: "voiced" as const }}
      />

      <Composition
        id="CatSittingBgmOnly"
        component={CatSittingVideo}
        durationInFrames={timings.totalFrames}
        fps={timings.fps}
        width={VIDEO_CONFIG.width}
        height={VIDEO_CONFIG.height}
        defaultProps={{ mode: "bgm" as const }}
      />

      <Still
        id="XiaohongshuCover"
        component={XiaohongshuCover}
        width={1242}
        height={1660}
      />
    </>
  );
};
