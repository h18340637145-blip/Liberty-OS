import React from "react";
import { AbsoluteFill, Audio, staticFile } from "remotion";
import { linearTiming, TransitionSeries } from "@remotion/transitions";
import { fade } from "@remotion/transitions/fade";
import timings from "./data/timings.json";
import { Scene1Hook } from "./scenes/Scene1Hook";
import { Scene2About } from "./scenes/Scene2About";
import { Scene3Pricing } from "./scenes/Scene3Pricing";
import { Scene4Filming } from "./scenes/Scene4Filming";
import { Scene5Details } from "./scenes/Scene5Details";
import { Scene6CTA } from "./scenes/Scene6CTA";

export type CatSittingVideoProps = {
  mode: "voiced" | "bgm";
};

export const CatSittingVideo: React.FC<CatSittingVideoProps> = ({ mode }) => {
  const scenes = timings.scenes;
  const transition = linearTiming({
    durationInFrames: timings.transitionFrames,
  });

  const audioTrack =
    mode === "voiced"
      ? "audio/master_voiced.mp3"
      : "audio/master_bgm_only.mp3";

  const s1 = scenes[0];
  const s2 = scenes[1];
  const s3 = scenes[2];
  const s4 = scenes[3];
  const s5 = scenes[4];
  const s6 = scenes[5];

  return (
    <AbsoluteFill style={{ backgroundColor: "#FFF8EE" }}>
      <Audio src={staticFile(audioTrack)} />

      <TransitionSeries>
        <TransitionSeries.Sequence durationInFrames={s1.durationFrames}>
          <Scene1Hook
            durationFrames={s1.durationFrames}
            subtitles={s1.subtitles}
            leadInSec={s1.leadInSec}
          />
        </TransitionSeries.Sequence>

        <TransitionSeries.Transition
          presentation={fade()}
          timing={transition}
        />

        <TransitionSeries.Sequence durationInFrames={s2.durationFrames}>
          <Scene2About
            durationFrames={s2.durationFrames}
            subtitles={s2.subtitles}
            leadInSec={s2.leadInSec}
          />
        </TransitionSeries.Sequence>

        <TransitionSeries.Transition
          presentation={fade()}
          timing={transition}
        />

        <TransitionSeries.Sequence durationInFrames={s3.durationFrames}>
          <Scene3Pricing
            durationFrames={s3.durationFrames}
            subtitles={s3.subtitles}
            leadInSec={s3.leadInSec}
          />
        </TransitionSeries.Sequence>

        <TransitionSeries.Transition
          presentation={fade()}
          timing={transition}
        />

        <TransitionSeries.Sequence durationInFrames={s4.durationFrames}>
          <Scene4Filming
            durationFrames={s4.durationFrames}
            subtitles={s4.subtitles}
            leadInSec={s4.leadInSec}
          />
        </TransitionSeries.Sequence>

        <TransitionSeries.Transition
          presentation={fade()}
          timing={transition}
        />

        <TransitionSeries.Sequence durationInFrames={s5.durationFrames}>
          <Scene5Details
            durationFrames={s5.durationFrames}
            subtitles={s5.subtitles}
            leadInSec={s5.leadInSec}
          />
        </TransitionSeries.Sequence>

        <TransitionSeries.Transition
          presentation={fade()}
          timing={transition}
        />

        <TransitionSeries.Sequence durationInFrames={s6.durationFrames}>
          <Scene6CTA
            durationFrames={s6.durationFrames}
            subtitles={s6.subtitles}
            leadInSec={s6.leadInSec}
          />
        </TransitionSeries.Sequence>
      </TransitionSeries>
    </AbsoluteFill>
  );
};
