import React from "react";
import { AbsoluteFill, Img, staticFile } from "remotion";
import { COPY, FONTS, PALETTE } from "../data/script";
import { PawIcon, PinIcon } from "../components/SharedEffects";

/**
 * 3:4 (1242x1660) Xiaohongshu cover thumbnail designed for high feed click-through.
 */
export const XiaohongshuCover: React.FC = () => {
  const data = COPY.cover;

  return (
    <AbsoluteFill style={{ backgroundColor: PALETTE.creamBg }}>
      <Img
        src={staticFile(data.image)}
        style={{ width: "100%", height: "100%", objectFit: "cover" }}
      />

      {/* Top headline block in clean upper 38% luminous canvas */}
      <div
        style={{
          position: "absolute",
          top: 96,
          left: 68,
          right: 68,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          textAlign: "center",
          gap: 18,
        }}
      >
        <div
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 10,
            backgroundColor: PALETTE.pineGreen,
            color: "#FFF9F0",
            padding: "12px 30px",
            borderRadius: 999,
            fontFamily: FONTS.body,
            fontSize: 34,
            fontWeight: 700,
            letterSpacing: 2,
            boxShadow: "0 10px 24px rgba(75, 107, 80, 0.25)",
          }}
        >
          <PinIcon size={28} color="#FFE5BA" />
          <span>{data.topPill}</span>
        </div>

        <div
          style={{
            fontFamily: FONTS.display,
            fontSize: 132,
            fontWeight: 900,
            color: PALETTE.ink,
            letterSpacing: 6,
            lineHeight: 1.08,
            textShadow:
              "0 6px 0 #FFF8EE, 0 12px 26px rgba(132, 74, 34, 0.18)",
          }}
        >
          {data.mainTitle}
        </div>

        <div
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 12,
            backgroundColor: "rgba(255, 248, 238, 0.92)",
            border: "2.5px solid rgba(214, 110, 58, 0.45)",
            borderRadius: 999,
            padding: "14px 34px",
            fontFamily: FONTS.body,
            fontSize: 36,
            fontWeight: 700,
            color: PALETTE.terracottaDark,
            boxShadow: "0 10px 24px rgba(154, 86, 40, 0.14)",
          }}
        >
          <PawIcon size={28} color={PALETTE.terracotta} />
          <span>{data.subTitle}</span>
        </div>
      </div>

      {/* Cute rotated price sticker on upper right — clear of cats */}
      <div
        style={{
          position: "absolute",
          top: 472,
          right: 64,
          transform: "rotate(7deg)",
          background: "linear-gradient(135deg, #D9723C 0%, #C65528 100%)",
          color: "#FFF9F0",
          borderRadius: 28,
          padding: "16px 26px",
          border: "4px solid #FFF8EE",
          boxShadow: "0 14px 30px rgba(184, 85, 39, 0.34)",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          gap: 2,
        }}
      >
        <span
          style={{
            fontFamily: FONTS.body,
            fontSize: 24,
            fontWeight: 700,
            opacity: 0.95,
          }}
        >
          {data.priceStickerTop}
        </span>
        <span
          style={{
            fontFamily: FONTS.display,
            fontSize: 48,
            fontWeight: 900,
            lineHeight: 1.05,
          }}
        >
          {data.priceStickerValue}
        </span>
      </div>

      {/* Bottom coverage footer strip */}
      <div
        style={{
          position: "absolute",
          bottom: 42,
          left: 64,
          right: 64,
          display: "flex",
          justifyContent: "center",
        }}
      >
        <div
          style={{
            backgroundColor: "rgba(61, 43, 32, 0.84)",
            color: "#FFF9F0",
            padding: "14px 34px",
            borderRadius: 999,
            fontFamily: FONTS.body,
            fontSize: 30,
            fontWeight: 600,
            letterSpacing: 1.5,
            border: "1.5px solid rgba(255, 232, 198, 0.35)",
          }}
        >
          {data.bottomTag}
        </div>
      </div>
    </AbsoluteFill>
  );
};
