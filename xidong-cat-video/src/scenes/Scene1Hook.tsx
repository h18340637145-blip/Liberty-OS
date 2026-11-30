import React from "react";
import { AbsoluteFill, interpolate, useCurrentFrame } from "remotion";
import { COPY, FONTS, PALETTE, VIDEO_CONFIG } from "../data/script";
import {
  EyebrowPill,
  GlassCard,
  KenBurnsBackdrop,
  PawIcon,
  PopIn,
  SubtitleItem,
  SubtitleRibbon,
  WarmParticles,
} from "../components/SharedEffects";

export const Scene1Hook: React.FC<{
  durationFrames: number;
  subtitles: SubtitleItem[];
  leadInSec: number;
}> = ({ durationFrames, subtitles, leadInSec }) => {
  const frame = useCurrentFrame();
  const data = COPY.scene1;
  const gentleFloat = Math.sin(frame * 0.06) * 4;

  const badgeGlow = interpolate(
    Math.sin(frame * 0.09),
    [-1, 1],
    [0.14, 0.28]
  );

  return (
    <AbsoluteFill>
      <KenBurnsBackdrop
        src={data.image}
        durationFrames={durationFrames}
        zoomFrom={1.0}
        zoomTo={1.08}
        panYFrom={0}
        panYTo={-18}
        topScrimOpacity={0.62}
        bottomScrimOpacity={0.55}
      />
      <WarmParticles count={20} seed={11} />

      {/* Hero Title Block — cleanly sits in upper cream window zone above the two cats */}
      <div
        style={{
          position: "absolute",
          top: VIDEO_CONFIG.safeZone.top + 10,
          left: VIDEO_CONFIG.safeZone.left,
          right: VIDEO_CONFIG.safeZone.right,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          textAlign: "center",
          gap: 22,
        }}
      >
        <PopIn delayFrames={4} offsetY={-18}>
          <EyebrowPill
            text={data.badge}
            bg={PALETTE.pineGreen}
            icon={<PawIcon size={24} color="#FFE5BA" />}
          />
        </PopIn>

        <PopIn delayFrames={12} offsetY={22}>
          <div
            style={{
              fontFamily: FONTS.display,
              fontSize: 84,
              fontWeight: 800,
              lineHeight: 1.15,
              color: PALETTE.ink,
              letterSpacing: 3,
              textShadow:
                "0 4px 18px rgba(255, 248, 238, 0.95), 0 2px 0 rgba(255, 255, 255, 0.85)",
            }}
          >
            {data.title}
          </div>
        </PopIn>

        <PopIn delayFrames={22} offsetY={22}>
          <GlassCard
            style={{
              padding: "24px 36px",
              transform: `translateY(${gentleFloat}px)`,
              boxShadow: `0 16px 38px rgba(214, 110, 58, ${badgeGlow}), inset 0 1px 0 rgba(255,255,255,0.9)`,
            }}
            accentBorder="rgba(214, 110, 58, 0.42)"
          >
            <div
              style={{
                fontFamily: FONTS.body,
                fontSize: 36,
                fontWeight: 700,
                color: PALETTE.terracottaDark,
                lineHeight: 1.4,
                letterSpacing: 1,
              }}
            >
              {data.subtitle}
            </div>
            <div
              style={{
                marginTop: 10,
                fontFamily: FONTS.handwritten,
                fontSize: 32,
                fontWeight: 600,
                color: PALETTE.inkMuted,
                letterSpacing: 1.5,
              }}
            >
              {data.tagline}
            </div>
          </GlassCard>
        </PopIn>
      </div>

      <SubtitleRibbon subtitles={subtitles} leadInSec={leadInSec} />
    </AbsoluteFill>
  );
};
