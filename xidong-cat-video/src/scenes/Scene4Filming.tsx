import React from "react";
import { AbsoluteFill, useCurrentFrame } from "remotion";
import { COPY, FONTS, PALETTE, VIDEO_CONFIG } from "../data/script";
import {
  CameraIcon,
  EyebrowPill,
  GlassCard,
  KenBurnsBackdrop,
  PawIcon,
  PopIn,
  SubtitleItem,
  SubtitleRibbon,
  WarmParticles,
} from "../components/SharedEffects";

export const Scene4Filming: React.FC<{
  durationFrames: number;
  subtitles: SubtitleItem[];
  leadInSec: number;
}> = ({ durationFrames, subtitles, leadInSec }) => {
  const frame = useCurrentFrame();
  const data = COPY.scene4;
  const recBlink = Math.sin(frame * 0.22) > -0.2 ? 1 : 0.25;

  return (
    <AbsoluteFill>
      <KenBurnsBackdrop
        src={data.image}
        durationFrames={durationFrames}
        zoomFrom={1.02}
        zoomTo={1.08}
        panXFrom={8}
        panXTo={-8}
        topScrimOpacity={0.62}
        bottomScrimOpacity={0.55}
      />
      <WarmParticles count={15} seed={47} />

      {/* Subtle delicate camera viewfinder corners framing the playful cats */}
      <div
        style={{
          position: "absolute",
          top: 660,
          left: 56,
          right: 92,
          height: 760,
          pointerEvents: "none",
          opacity: 0.72,
        }}
      >
        {/* Top-left bracket */}
        <div
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            width: 44,
            height: 44,
            borderTop: "4px solid rgba(255, 250, 240, 0.9)",
            borderLeft: "4px solid rgba(255, 250, 240, 0.9)",
            borderTopLeftRadius: 10,
          }}
        />
        {/* Top-right bracket */}
        <div
          style={{
            position: "absolute",
            top: 0,
            right: 0,
            width: 44,
            height: 44,
            borderTop: "4px solid rgba(255, 250, 240, 0.9)",
            borderRight: "4px solid rgba(255, 250, 240, 0.9)",
            borderTopRightRadius: 10,
          }}
        />
        {/* Bottom-left bracket */}
        <div
          style={{
            position: "absolute",
            bottom: 0,
            left: 0,
            width: 44,
            height: 44,
            borderBottom: "4px solid rgba(255, 250, 240, 0.9)",
            borderLeft: "4px solid rgba(255, 250, 240, 0.9)",
            borderBottomLeftRadius: 10,
          }}
        />
        {/* Bottom-right bracket */}
        <div
          style={{
            position: "absolute",
            bottom: 0,
            right: 0,
            width: 44,
            height: 44,
            borderBottom: "4px solid rgba(255, 250, 240, 0.9)",
            borderRight: "4px solid rgba(255, 250, 240, 0.9)",
            borderBottomRightRadius: 10,
          }}
        />
      </div>

      {/* Upper defocused sofa area — keeps playful cat, eating cat & phone 100% clear */}
      <div
        style={{
          position: "absolute",
          top: VIDEO_CONFIG.safeZone.top - 16,
          left: VIDEO_CONFIG.safeZone.left,
          right: VIDEO_CONFIG.safeZone.right,
          display: "flex",
          flexDirection: "column",
          gap: 16,
        }}
      >
        <PopIn delayFrames={4} offsetY={-16}>
          <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
            <EyebrowPill
              text={data.eyebrow}
              bg={PALETTE.terracotta}
              icon={<CameraIcon size={24} color="#FFF8EE" />}
            />
            <div
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 10,
                backgroundColor: "rgba(52, 35, 24, 0.75)",
                color: "#FFF9F0",
                padding: "9px 20px",
                borderRadius: 999,
                fontFamily: FONTS.body,
                fontSize: 25,
                fontWeight: 700,
                letterSpacing: 1,
              }}
            >
              <span
                style={{
                  width: 14,
                  height: 14,
                  borderRadius: "50%",
                  backgroundColor: "#E5534B",
                  opacity: recBlink,
                  boxShadow: "0 0 10px rgba(229, 83, 75, 0.85)",
                }}
              />
              <span>REC · {data.recLabel}</span>
            </div>
          </div>
        </PopIn>

        <PopIn delayFrames={10} offsetY={16}>
          <div
            style={{
              fontFamily: FONTS.display,
              fontSize: 56,
              fontWeight: 800,
              color: PALETTE.ink,
              letterSpacing: 1.5,
              textShadow: "0 3px 14px rgba(255, 248, 238, 0.96)",
            }}
          >
            {data.title}
          </div>
        </PopIn>

        <div style={{ display: "flex", flexDirection: "column", gap: 14, marginTop: 2 }}>
          {data.highlights.map((item, idx) => (
            <PopIn key={item.title} delayFrames={18 + idx * 16} offsetY={20}>
              <GlassCard
                style={{
                  padding: "18px 24px",
                  display: "flex",
                  alignItems: "center",
                  gap: 18,
                }}
              >
                <div
                  style={{
                    width: 56,
                    height: 56,
                    borderRadius: 18,
                    backgroundColor:
                      idx === 0 ? "#FCE8DC" : PALETTE.pineSoft,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    flexShrink: 0,
                  }}
                >
                  {idx === 0 ? (
                    <CameraIcon size={30} color={PALETTE.terracotta} />
                  ) : (
                    <PawIcon size={28} color={PALETTE.pineGreen} />
                  )}
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                  <div
                    style={{
                      fontFamily: FONTS.body,
                      fontSize: 31,
                      fontWeight: 700,
                      color: PALETTE.ink,
                    }}
                  >
                    {item.title}
                  </div>
                  <div
                    style={{
                      fontFamily: FONTS.body,
                      fontSize: 24,
                      fontWeight: 500,
                      color: PALETTE.inkMuted,
                    }}
                  >
                    {item.desc}
                  </div>
                </div>
              </GlassCard>
            </PopIn>
          ))}
        </div>
      </div>

      <SubtitleRibbon subtitles={subtitles} leadInSec={leadInSec} />
    </AbsoluteFill>
  );
};
