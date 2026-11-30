import React from "react";
import {
  Img,
  interpolate,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import { FONTS, PALETTE, VIDEO_CONFIG } from "../data/script";

export interface SubtitleItem {
  text: string;
  relStartSec: number;
  relEndSec: number;
}

/**
 * Full-bleed illustrated backdrop with gentle Ken Burns motion and soft cream scrim
 * so foreground cards remain crisp and legible.
 */
export const KenBurnsBackdrop: React.FC<{
  src: string;
  durationFrames: number;
  zoomFrom?: number;
  zoomTo?: number;
  panXFrom?: number;
  panXTo?: number;
  panYFrom?: number;
  panYTo?: number;
  topScrimOpacity?: number;
  bottomScrimOpacity?: number;
}> = ({
  src,
  durationFrames,
  zoomFrom = 1.0,
  zoomTo = 1.07,
  panXFrom = 0,
  panXTo = 0,
  panYFrom = 0,
  panYTo = -14,
  topScrimOpacity = 0.52,
  bottomScrimOpacity = 0.58,
}) => {
  const frame = useCurrentFrame();
  const progress = Math.min(Math.max(frame / Math.max(durationFrames, 1), 0), 1);

  const scale = interpolate(progress, [0, 1], [zoomFrom, zoomTo]);
  const tx = interpolate(progress, [0, 1], [panXFrom, panXTo]);
  const ty = interpolate(progress, [0, 1], [panYFrom, panYTo]);

  return (
    <div
      style={{
        position: "absolute",
        inset: 0,
        overflow: "hidden",
        backgroundColor: PALETTE.creamBg,
      }}
    >
      <Img
        src={staticFile(src)}
        style={{
          width: "100%",
          height: "100%",
          objectFit: "cover",
          transform: `translate3d(${tx}px, ${ty}px, 0) scale(${scale})`,
          transformOrigin: "center center",
        }}
      />
      {/* Top airy cream glow scrim for legible headers */}
      <div
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          right: 0,
          height: "52%",
          background: `linear-gradient(180deg, rgba(255,248,238,${topScrimOpacity}) 0%, rgba(255,248,238,${
            topScrimOpacity * 0.55
          }) 58%, rgba(255,248,238,0) 100%)`,
        }}
      />
      {/* Bottom warm scrim for subtitles */}
      <div
        style={{
          position: "absolute",
          bottom: 0,
          left: 0,
          right: 0,
          height: "36%",
          background: `linear-gradient(0deg, rgba(48,32,22,${bottomScrimOpacity}) 0%, rgba(48,32,22,${
            bottomScrimOpacity * 0.35
          }) 55%, rgba(48,32,22,0) 100%)`,
        }}
      />
    </div>
  );
};

/**
 * Deterministic floating warm bokeh & winter dust motes (zero Math.random flicker).
 */
export const WarmParticles: React.FC<{ count?: number; seed?: number }> = ({
  count = 18,
  seed = 17,
}) => {
  const frame = useCurrentFrame();

  const particles = React.useMemo(() => {
    const items: Array<{
      x: number;
      y: number;
      r: number;
      speedY: number;
      swayAmp: number;
      swayFreq: number;
      phase: number;
      warm: boolean;
    }> = [];
    let s = seed * 9301 + 49297;
    const rand = () => {
      s = (s * 9301 + 49297) % 233280;
      return s / 233280;
    };
    for (let i = 0; i < count; i++) {
      items.push({
        x: 60 + rand() * 960,
        y: rand() * 1920,
        r: 4 + rand() * 10,
        speedY: 0.35 + rand() * 0.65,
        swayAmp: 12 + rand() * 24,
        swayFreq: 0.018 + rand() * 0.02,
        phase: rand() * Math.PI * 2,
        warm: rand() > 0.35,
      });
    }
    return items;
  }, [count, seed]);

  return (
    <div style={{ position: "absolute", inset: 0, pointerEvents: "none" }}>
      {particles.map((p, idx) => {
        const y = (p.y - frame * p.speedY + 1920 * 4) % 1920;
        const x = p.x + Math.sin(frame * p.swayFreq + p.phase) * p.swayAmp;
        const twinkle = 0.32 + 0.42 * (0.5 + 0.5 * Math.sin(frame * 0.06 + p.phase));
        return (
          <div
            key={idx}
            style={{
              position: "absolute",
              left: x,
              top: y,
              width: p.r * 2,
              height: p.r * 2,
              borderRadius: "50%",
              background: p.warm
                ? "radial-gradient(circle, rgba(255,244,210,0.95) 0%, rgba(255,214,140,0.2) 65%, rgba(255,214,140,0) 100%)"
                : "radial-gradient(circle, rgba(255,255,255,0.9) 0%, rgba(255,250,240,0.15) 65%, rgba(255,255,255,0) 100%)",
              opacity: twinkle,
            }}
          />
        );
      })}
    </div>
  );
};

/**
 * Spring-animated entrance wrapper for cards and pills.
 */
export const PopIn: React.FC<{
  delayFrames?: number;
  offsetY?: number;
  children: React.ReactNode;
  style?: React.CSSProperties;
}> = ({ delayFrames = 0, offsetY = 28, children, style }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const anim = spring({
    frame: Math.max(0, frame - delayFrames),
    fps,
    config: { damping: 16, stiffness: 115, mass: 0.9 },
  });

  const opacity = interpolate(anim, [0, 0.5, 1], [0, 0.85, 1]);
  const translateY = interpolate(anim, [0, 1], [offsetY, 0]);
  const scale = interpolate(anim, [0, 1], [0.95, 1]);

  return (
    <div
      style={{
        opacity,
        transform: `translate3d(0, ${translateY}px, 0) scale(${scale})`,
        ...style,
      }}
    >
      {children}
    </div>
  );
};

/**
 * Frosted cream glass card tailored to Xiaohongshu healing aesthetics.
 */
export const GlassCard: React.FC<{
  children: React.ReactNode;
  style?: React.CSSProperties;
  accentBorder?: string;
}> = ({ children, style, accentBorder }) => {
  return (
    <div
      style={{
        backgroundColor: PALETTE.glassWarm,
        border: `2px solid ${accentBorder ?? PALETTE.glassBorder}`,
        borderRadius: 28,
        boxShadow:
          "0 14px 36px rgba(96, 58, 30, 0.12), inset 0 1px 0 rgba(255, 255, 255, 0.85)",
        ...style,
      }}
    >
      {children}
    </div>
  );
};

/**
 * Top section eyebrow pill badge.
 */
export const EyebrowPill: React.FC<{
  text: string;
  bg?: string;
  color?: string;
  icon?: React.ReactNode;
}> = ({ text, bg = PALETTE.pineGreen, color = PALETTE.white, icon }) => (
  <div
    style={{
      display: "inline-flex",
      alignItems: "center",
      gap: 10,
      backgroundColor: bg,
      color,
      padding: "10px 26px",
      borderRadius: 999,
      fontFamily: FONTS.body,
      fontSize: 28,
      fontWeight: 600,
      letterSpacing: 1.5,
      boxShadow: "0 8px 20px rgba(61, 43, 32, 0.16)",
    }}
  >
    {icon}
    <span>{text}</span>
  </div>
);

/**
 * Synchronized warm subtitle ribbon placed safely above Xiaohongshu/Douyin bottom UI overlay.
 */
export const SubtitleRibbon: React.FC<{
  subtitles: SubtitleItem[];
  leadInSec: number;
}> = ({ subtitles, leadInSec }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const relSec = frame / fps - leadInSec;

  const active = subtitles.find(
    (s) => relSec >= s.relStartSec - 0.05 && relSec <= s.relEndSec + 0.05
  );
  if (!active) return null;

  const localIn = Math.min(Math.max((relSec - active.relStartSec) / 0.18, 0), 1);
  const localOut = Math.min(Math.max((active.relEndSec - relSec) / 0.18, 0), 1);
  const opacity = Math.min(localIn, localOut);
  const ty = interpolate(localIn, [0, 1], [10, 0]);

  return (
    <div
      style={{
        position: "absolute",
        left: 52,
        right: 88,
        bottom: VIDEO_CONFIG.safeZone.bottom,
        display: "flex",
        justifyContent: "center",
        pointerEvents: "none",
      }}
    >
      <div
        style={{
          opacity,
          transform: `translate3d(0, ${ty}px, 0)`,
          backgroundColor: "rgba(48, 32, 22, 0.80)",
          border: "1.5px solid rgba(255, 232, 198, 0.38)",
          borderRadius: 20,
          padding: "13px 26px",
          maxWidth: "100%",
          boxShadow: "0 10px 26px rgba(24, 14, 6, 0.30)",
        }}
      >
        <div
          style={{
            fontFamily: FONTS.body,
            fontSize: 33,
            fontWeight: 600,
            lineHeight: 1.4,
            color: "#FFF9F0",
            textAlign: "center",
            letterSpacing: 1,
            textShadow: "0 2px 6px rgba(0, 0, 0, 0.35)",
          }}
        >
          {active.text}
        </div>
      </div>
    </div>
  );
};

/* ---------- Clean Minimalist SVG Icons ---------- */

export const PawIcon: React.FC<{ size?: number; color?: string }> = ({
  size = 28,
  color = PALETTE.terracotta,
}) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill={color}>
    <circle cx="6.5" cy="9.5" r="2.2" />
    <circle cx="10.2" cy="6.2" r="2.2" />
    <circle cx="14.2" cy="6.2" r="2.2" />
    <circle cx="17.8" cy="9.5" r="2.2" />
    <path d="M12 10.6c-3.1 0-5.4 2.4-5.4 4.8 0 1.8 1.4 3 3.2 3 1 0 1.5-.3 2.2-.3s1.2.3 2.2.3c1.8 0 3.2-1.2 3.2-3 0-2.4-2.3-4.8-5.4-4.8z" />
  </svg>
);

export const PinIcon: React.FC<{ size?: number; color?: string }> = ({
  size = 28,
  color = PALETTE.terracotta,
}) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill={color}>
    <path d="M12 2C7.8 2 4.5 5.2 4.5 9.3c0 5.3 7.5 12.7 7.5 12.7s7.5-7.4 7.5-12.7C19.5 5.2 16.2 2 12 2zm0 10.2a2.9 2.9 0 1 1 0-5.8 2.9 2.9 0 0 1 0 5.8z" />
  </svg>
);

export const CheckCircleIcon: React.FC<{ size?: number; color?: string }> = ({
  size = 34,
  color = PALETTE.pineGreen,
}) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <circle cx="12" cy="12" r="10.5" fill={color} />
    <path
      d="M7.5 12.4l3 3 6.2-6.4"
      stroke="#FFF9F0"
      strokeWidth="2.4"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

export const HeartIcon: React.FC<{ size?: number; color?: string }> = ({
  size = 26,
  color = PALETTE.berryRed,
}) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill={color}>
    <path d="M12 21.2s-7.7-4.9-9.7-9.3C.8 8.6 2.8 5 6.3 5c2.1 0 3.8 1.2 4.7 2.8C11.9 6.2 13.6 5 15.7 5c3.5 0 5.5 3.6 4 6.9-2 4.4-7.7 9.3-7.7 9.3z" />
  </svg>
);

export const CameraIcon: React.FC<{ size?: number; color?: string }> = ({
  size = 30,
  color = PALETTE.terracotta,
}) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <rect x="2.5" y="6" width="19" height="14" rx="3.5" fill={color} />
    <path d="M8.2 6l1.4-2.2h4.8L15.8 6" fill={color} />
    <circle cx="12" cy="13" r="3.6" fill="#FFF8EE" />
    <circle cx="12" cy="13" r="1.9" fill={color} />
  </svg>
);

export const MailIcon: React.FC<{ size?: number; color?: string }> = ({
  size = 30,
  color = "#FFF8EE",
}) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <rect
      x="2.5"
      y="5"
      width="19"
      height="14"
      rx="3"
      stroke={color}
      strokeWidth="2.2"
    />
    <path
      d="M4 7l8 6 8-6"
      stroke={color}
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);
