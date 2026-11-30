import React from "react";
import { AbsoluteFill, interpolate, useCurrentFrame } from "remotion";
import { COPY, FONTS, PALETTE, VIDEO_CONFIG } from "../data/script";
import {
  EyebrowPill,
  GlassCard,
  HeartIcon,
  KenBurnsBackdrop,
  MailIcon,
  PopIn,
  SubtitleItem,
  SubtitleRibbon,
  WarmParticles,
} from "../components/SharedEffects";

export const Scene6CTA: React.FC<{
  durationFrames: number;
  subtitles: SubtitleItem[];
  leadInSec: number;
}> = ({ durationFrames, subtitles, leadInSec }) => {
  const frame = useCurrentFrame();
  const data = COPY.scene6;

  // Gentle warm heartbeat pulse on the DM button
  const ctaScale = interpolate(
    Math.sin(frame * 0.11),
    [-1, 1],
    [0.985, 1.025]
  );

  return (
    <AbsoluteFill>
      <KenBurnsBackdrop
        src={data.image}
        durationFrames={durationFrames}
        zoomFrom={1.0}
        zoomTo={1.07}
        panYFrom={0}
        panYTo={-14}
        topScrimOpacity={0.55}
        bottomScrimOpacity={0.58}
      />
      <WarmParticles count={24} seed={73} />

      {/* Upper fairy-lit bokeh sky — frames the two peacefully sleeping cats below */}
      <div
        style={{
          position: "absolute",
          top: VIDEO_CONFIG.safeZone.top + 4,
          left: VIDEO_CONFIG.safeZone.left,
          right: VIDEO_CONFIG.safeZone.right,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          textAlign: "center",
          gap: 22,
        }}
      >
        <PopIn delayFrames={4} offsetY={-16}>
          <EyebrowPill
            text={data.eyebrow}
            bg={PALETTE.terracotta}
            icon={<HeartIcon size={22} color="#FFF8EE" />}
          />
        </PopIn>

        <PopIn delayFrames={14} offsetY={22} style={{ width: "100%" }}>
          <GlassCard
            style={{
              padding: "32px 34px",
              backgroundColor: "rgba(255, 250, 242, 0.92)",
              display: "flex",
              flexDirection: "column",
              gap: 14,
            }}
            accentBorder="rgba(232, 176, 92, 0.55)"
          >
            <div
              style={{
                fontFamily: FONTS.display,
                fontSize: 48,
                fontWeight: 800,
                color: PALETTE.ink,
                lineHeight: 1.32,
                letterSpacing: 2,
              }}
            >
              {data.promiseLine1}
            </div>
            <div
              style={{
                fontFamily: FONTS.body,
                fontSize: 32,
                fontWeight: 600,
                color: PALETTE.inkMuted,
                lineHeight: 1.4,
              }}
            >
              {data.promiseLine2}
            </div>
            <div
              style={{
                height: 2,
                width: 140,
                margin: "6px auto",
                background:
                  "linear-gradient(90deg, rgba(214,110,58,0) 0%, rgba(214,110,58,0.6) 50%, rgba(214,110,58,0) 100%)",
              }}
            />
            <div
              style={{
                fontFamily: FONTS.handwritten,
                fontSize: 36,
                fontWeight: 700,
                color: PALETTE.terracottaDark,
                whiteSpace: "pre-line",
                lineHeight: 1.5,
                letterSpacing: 1.5,
              }}
            >
              {data.quote}
            </div>
          </GlassCard>
        </PopIn>

        <PopIn delayFrames={36} offsetY={24} style={{ width: "100%" }}>
          <div
            style={{
              transform: `scale(${ctaScale})`,
              background:
                "linear-gradient(135deg, #D9723C 0%, #C4582B 100%)",
              borderRadius: 999,
              padding: "24px 34px",
              boxShadow:
                "0 18px 38px rgba(184, 85, 39, 0.36), inset 0 1px 0 rgba(255,240,220,0.45)",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              gap: 6,
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 12,
                fontFamily: FONTS.body,
                fontSize: 34,
                fontWeight: 800,
                color: "#FFF9F0",
                letterSpacing: 1,
              }}
            >
              <MailIcon size={32} color="#FFF9F0" />
              <span>{data.ctaPrimary}</span>
            </div>
            <div
              style={{
                fontFamily: FONTS.body,
                fontSize: 24,
                fontWeight: 500,
                color: "rgba(255, 244, 228, 0.92)",
                letterSpacing: 1.5,
              }}
            >
              {data.ctaSub}
            </div>
          </div>
        </PopIn>
      </div>

      <SubtitleRibbon subtitles={subtitles} leadInSec={leadInSec} />
    </AbsoluteFill>
  );
};
