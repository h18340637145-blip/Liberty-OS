import React from "react";
import { AbsoluteFill } from "remotion";
import { COPY, FONTS, PALETTE, VIDEO_CONFIG } from "../data/script";
import {
  EyebrowPill,
  GlassCard,
  HeartIcon,
  KenBurnsBackdrop,
  PawIcon,
  PopIn,
  SubtitleItem,
  SubtitleRibbon,
  WarmParticles,
} from "../components/SharedEffects";

export const Scene2About: React.FC<{
  durationFrames: number;
  subtitles: SubtitleItem[];
  leadInSec: number;
}> = ({ durationFrames, subtitles, leadInSec }) => {
  const data = COPY.scene2;

  return (
    <AbsoluteFill>
      <KenBurnsBackdrop
        src={data.image}
        durationFrames={durationFrames}
        zoomFrom={1.06}
        zoomTo={1.0}
        panXFrom={-10}
        panXTo={10}
        panYFrom={0}
        panYTo={-10}
        topScrimOpacity={0.58}
        bottomScrimOpacity={0.55}
      />
      <WarmParticles count={16} seed={23} />

      {/* Upper sunlit wall zone — keeps the couple and both cats fully visible below */}
      <div
        style={{
          position: "absolute",
          top: VIDEO_CONFIG.safeZone.top - 12,
          left: VIDEO_CONFIG.safeZone.left,
          right: VIDEO_CONFIG.safeZone.right,
          display: "flex",
          flexDirection: "column",
          gap: 18,
        }}
      >
        <PopIn delayFrames={4} offsetY={-16}>
          <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
            <EyebrowPill
              text={data.eyebrow}
              bg={PALETTE.terracotta}
              icon={<HeartIcon size={22} color="#FFF8EE" />}
            />
          </div>
        </PopIn>

        <PopIn delayFrames={10} offsetY={18}>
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

        <div style={{ display: "flex", flexDirection: "column", gap: 16, marginTop: 6 }}>
          {data.cards.map((item, idx) => (
            <PopIn key={item.tag} delayFrames={18 + idx * 14} offsetY={24}>
              <GlassCard
                style={{
                  padding: "20px 26px",
                  display: "flex",
                  alignItems: "center",
                  gap: 20,
                }}
              >
                <div
                  style={{
                    flexShrink: 0,
                    backgroundColor:
                      idx === 1 ? PALETTE.pineSoft : PALETTE.caramelSoft,
                    color: idx === 1 ? PALETTE.pineGreen : PALETTE.terracottaDark,
                    borderRadius: 18,
                    padding: "10px 16px",
                    fontFamily: FONTS.body,
                    fontSize: 26,
                    fontWeight: 700,
                    display: "flex",
                    alignItems: "center",
                    gap: 6,
                  }}
                >
                  <PawIcon
                    size={20}
                    color={idx === 1 ? PALETTE.pineGreen : PALETTE.terracotta}
                  />
                  <span>{item.tag}</span>
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                  <div
                    style={{
                      fontFamily: FONTS.body,
                      fontSize: 32,
                      fontWeight: 700,
                      color: PALETTE.ink,
                    }}
                  >
                    {item.title}
                  </div>
                  <div
                    style={{
                      fontFamily: FONTS.body,
                      fontSize: 25,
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
