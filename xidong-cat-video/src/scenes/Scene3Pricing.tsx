import React from "react";
import { AbsoluteFill, interpolate, useCurrentFrame } from "remotion";
import { COPY, FONTS, PALETTE, VIDEO_CONFIG } from "../data/script";
import {
  EyebrowPill,
  GlassCard,
  KenBurnsBackdrop,
  PinIcon,
  PopIn,
  SubtitleItem,
  SubtitleRibbon,
  WarmParticles,
} from "../components/SharedEffects";

export const Scene3Pricing: React.FC<{
  durationFrames: number;
  subtitles: SubtitleItem[];
  leadInSec: number;
}> = ({ durationFrames, subtitles, leadInSec }) => {
  const frame = useCurrentFrame();
  const data = COPY.scene3;
  const highlightPulse = interpolate(
    Math.sin(frame * 0.08),
    [-1, 1],
    [0.2, 0.36]
  );

  return (
    <AbsoluteFill>
      <KenBurnsBackdrop
        src={data.image}
        durationFrames={durationFrames}
        zoomFrom={1.0}
        zoomTo={1.06}
        panYFrom={6}
        panYTo={-12}
        topScrimOpacity={0.55}
        bottomScrimOpacity={0.58}
      />
      <WarmParticles count={14} seed={31} />

      {/* Pricing table cleanly fills the dreamy upper sunset sky above the balcony cats */}
      <div
        style={{
          position: "absolute",
          top: VIDEO_CONFIG.safeZone.top - 16,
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
            icon={<PinIcon size={22} color="#FFE5BA" />}
          />
        </PopIn>

        <PopIn delayFrames={10} offsetY={16}>
          <div
            style={{
              fontFamily: FONTS.display,
              fontSize: 60,
              fontWeight: 800,
              color: PALETTE.ink,
              letterSpacing: 2,
              textShadow: "0 3px 14px rgba(255, 248, 238, 0.96)",
            }}
          >
            {data.title}
          </div>
        </PopIn>

        {/* Tier 1 & Tier 2 Price Cards */}
        <div style={{ display: "flex", flexDirection: "column", gap: 18, marginTop: 4 }}>
          {data.tiers.map((tier, idx) => (
            <PopIn key={tier.area} delayFrames={18 + idx * 18} offsetY={26}>
              <GlassCard
                style={{
                  padding: "24px 28px",
                  backgroundColor: tier.highlight
                    ? "rgba(255, 250, 240, 0.95)"
                    : "rgba(255, 248, 238, 0.91)",
                  boxShadow: tier.highlight
                    ? `0 18px 42px rgba(214, 110, 58, ${highlightPulse}), inset 0 1px 0 rgba(255,255,255,0.95)`
                    : "0 14px 32px rgba(80, 50, 28, 0.14)",
                }}
                accentBorder={
                  tier.highlight
                    ? PALETTE.terracotta
                    : "rgba(182, 146, 114, 0.45)"
                }
              >
                {/* Header row */}
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    marginBottom: 16,
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                    <PinIcon
                      size={26}
                      color={
                        tier.highlight ? PALETTE.terracotta : PALETTE.pineGreen
                      }
                    />
                    <span
                      style={{
                        fontFamily: FONTS.body,
                        fontSize: 33,
                        fontWeight: 800,
                        color: PALETTE.ink,
                      }}
                    >
                      {tier.area}
                    </span>
                  </div>
                  <span
                    style={{
                      backgroundColor: tier.highlight
                        ? PALETTE.terracotta
                        : PALETTE.pineGreen,
                      color: PALETTE.white,
                      borderRadius: 999,
                      padding: "6px 16px",
                      fontFamily: FONTS.body,
                      fontSize: 23,
                      fontWeight: 700,
                    }}
                  >
                    {tier.radius}
                  </span>
                </div>

                {/* Price duo columns */}
                <div style={{ display: "flex", gap: 16 }}>
                  <div
                    style={{
                      flex: 1,
                      backgroundColor: tier.highlight
                        ? "#FFF1E2"
                        : PALETTE.milkTea,
                      borderRadius: 20,
                      padding: "16px 18px",
                      display: "flex",
                      alignItems: "baseline",
                      justifyContent: "center",
                      gap: 6,
                    }}
                  >
                    <span
                      style={{
                        fontFamily: FONTS.display,
                        fontSize: 58,
                        fontWeight: 800,
                        color: tier.highlight
                          ? PALETTE.terracottaDark
                          : PALETTE.ink,
                        lineHeight: 1,
                      }}
                    >
                      {tier.singlePrice}
                    </span>
                    <span
                      style={{
                        fontFamily: FONTS.body,
                        fontSize: 27,
                        fontWeight: 700,
                        color: PALETTE.inkMuted,
                      }}
                    >
                      元 / 只
                    </span>
                  </div>

                  <div
                    style={{
                      flex: 1,
                      backgroundColor: tier.highlight
                        ? "#EBF3EB"
                        : PALETTE.milkTea,
                      borderRadius: 20,
                      padding: "16px 18px",
                      display: "flex",
                      alignItems: "baseline",
                      justifyContent: "center",
                      gap: 6,
                    }}
                  >
                    <span
                      style={{
                        fontFamily: FONTS.display,
                        fontSize: 58,
                        fontWeight: 800,
                        color: tier.highlight ? PALETTE.pineGreen : PALETTE.ink,
                        lineHeight: 1,
                      }}
                    >
                      {tier.doublePrice}
                    </span>
                    <span
                      style={{
                        fontFamily: FONTS.body,
                        fontSize: 27,
                        fontWeight: 700,
                        color: PALETTE.inkMuted,
                      }}
                    >
                      元 / 两只
                    </span>
                  </div>
                </div>
              </GlassCard>
            </PopIn>
          ))}
        </div>

        {/* Extra distance & Metro area coverage */}
        <PopIn delayFrames={56} offsetY={20}>
          <GlassCard
            style={{
              padding: "18px 24px",
              backgroundColor: "rgba(255, 249, 240, 0.92)",
              display: "flex",
              flexDirection: "column",
              gap: 8,
            }}
          >
            <div
              style={{
                fontFamily: FONTS.body,
                fontSize: 27,
                fontWeight: 700,
                color: PALETTE.terracottaDark,
              }}
            >
              • {data.extraDistance}
            </div>
            <div
              style={{
                fontFamily: FONTS.body,
                fontSize: 26,
                fontWeight: 600,
                color: PALETTE.inkMuted,
                lineHeight: 1.38,
              }}
            >
              • {data.coverageNote}
            </div>
          </GlassCard>
        </PopIn>
      </div>

      <SubtitleRibbon subtitles={subtitles} leadInSec={leadInSec} />
    </AbsoluteFill>
  );
};
