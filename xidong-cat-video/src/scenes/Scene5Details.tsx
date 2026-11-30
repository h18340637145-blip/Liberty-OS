import React from "react";
import { AbsoluteFill } from "remotion";
import { COPY, FONTS, PALETTE, VIDEO_CONFIG } from "../data/script";
import {
  CheckCircleIcon,
  EyebrowPill,
  GlassCard,
  KenBurnsBackdrop,
  PawIcon,
  PopIn,
  SubtitleItem,
  SubtitleRibbon,
  WarmParticles,
} from "../components/SharedEffects";

export const Scene5Details: React.FC<{
  durationFrames: number;
  subtitles: SubtitleItem[];
  leadInSec: number;
}> = ({ durationFrames, subtitles, leadInSec }) => {
  const data = COPY.scene5;

  return (
    <AbsoluteFill>
      <KenBurnsBackdrop
        src={data.image}
        durationFrames={durationFrames}
        zoomFrom={1.06}
        zoomTo={1.0}
        panYFrom={-8}
        panYTo={6}
        topScrimOpacity={0.45}
        bottomScrimOpacity={0.56}
      />
      <WarmParticles count={14} seed={59} />

      {/* Clean sunlit cream upper wall — zero overlap with bowls, litter box, and shoe covers below */}
      <div
        style={{
          position: "absolute",
          top: VIDEO_CONFIG.safeZone.top - 10,
          left: VIDEO_CONFIG.safeZone.left,
          right: VIDEO_CONFIG.safeZone.right,
          display: "flex",
          flexDirection: "column",
          gap: 18,
        }}
      >
        <PopIn delayFrames={4} offsetY={-16}>
          <EyebrowPill
            text={data.eyebrow}
            bg={PALETTE.pineGreen}
            icon={<PawIcon size={22} color="#FFE5BA" />}
          />
        </PopIn>

        <PopIn delayFrames={10} offsetY={16}>
          <div
            style={{
              fontFamily: FONTS.display,
              fontSize: 58,
              fontWeight: 800,
              color: PALETTE.ink,
              letterSpacing: 1.5,
              textShadow: "0 3px 14px rgba(255, 248, 238, 0.95)",
            }}
          >
            {data.title}
          </div>
        </PopIn>

        <PopIn delayFrames={16} offsetY={22}>
          <GlassCard
            style={{
              padding: "28px 30px",
              display: "flex",
              flexDirection: "column",
              gap: 24,
              backgroundColor: "rgba(255, 251, 244, 0.93)",
            }}
          >
            {data.checklist.map((item, idx) => (
              <PopIn key={item.title} delayFrames={22 + idx * 18} offsetY={16}>
                <div style={{ display: "flex", alignItems: "flex-start", gap: 18 }}>
                  <div style={{ marginTop: 4, flexShrink: 0 }}>
                    <CheckCircleIcon
                      size={38}
                      color={idx === 1 ? PALETTE.terracotta : PALETTE.pineGreen}
                    />
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                    <div
                      style={{
                        fontFamily: FONTS.body,
                        fontSize: 33,
                        fontWeight: 800,
                        color: PALETTE.ink,
                      }}
                    >
                      {item.title}
                    </div>
                    <div
                      style={{
                        fontFamily: FONTS.body,
                        fontSize: 26,
                        fontWeight: 500,
                        color: PALETTE.inkMuted,
                        lineHeight: 1.4,
                      }}
                    >
                      {item.desc}
                    </div>
                  </div>
                </div>
              </PopIn>
            ))}
          </GlassCard>
        </PopIn>
      </div>

      <SubtitleRibbon subtitles={subtitles} leadInSec={leadInSec} />
    </AbsoluteFill>
  );
};
