export const VIDEO_CONFIG = {
  width: 1080,
  height: 1920,
  fps: 30,
  /** Xiaohongshu / Douyin safe zone margins (in px for 1080x1920)
   * Note: platform right-side action buttons live in the lower half (y > 980),
   * so upper content cards stay symmetrically centered at 72px left/right.
   */
  safeZone: {
    top: 220, // avoids top status bar & platform tabs (~11.5%)
    bottom: 220, // clears bottom caption overlay while staying below all cat subjects
    left: 72,
    right: 72,
  },
} as const;

export const PALETTE = {
  creamBg: "#FFF8EE",
  milkTea: "#F6E9D7",
  glassLight: "rgba(255, 250, 242, 0.88)",
  glassWarm: "rgba(255, 246, 232, 0.92)",
  glassBorder: "rgba(217, 159, 108, 0.35)",
  terracotta: "#D66E3A",
  terracottaDark: "#B85527",
  caramelSoft: "#F3DEC5",
  pineGreen: "#4B6B50",
  pineSoft: "#E6EFE6",
  berryRed: "#C85A53",
  berrySoft: "#FCEAE8",
  honeyGold: "#E8B05C",
  ink: "#3D2B20",
  inkMuted: "#6F584A",
  inkSubtle: "#9A8273",
  white: "#FFFFFF",
} as const;

export const FONTS = {
  display:
    '"Yuanti SC", "STYuanti-SC-Bold", "Hannotate SC", "PingFang SC", "Hiragino Sans GB", sans-serif',
  handwritten:
    '"Hannotate SC", "LingWai SC", "Yuanti SC", "PingFang SC", sans-serif',
  body: '"PingFang SC", "Hiragino Sans GB", "STHeiti", sans-serif',
} as const;

export const COPY = {
  scene1: {
    badge: "无锡锡东 · 元旦假期接单啦",
    title: "无锡锡东上门喂猫",
    subtitle: "元旦小长假出门玩，毛孩子谁来照顾？",
    tagline: "住在锡东的夫妻双人组来啦",
    image: "images/scene1_hook.jpg",
  },
  scene2: {
    eyebrow: "关于我们",
    title: "本地夫妻双人组 · 安心靠谱",
    cards: [
      {
        tag: "定居锡东",
        title: "住在锡东的夫妻二人组",
        desc: "就近上门更省心，守时可靠有照应",
      },
      {
        tag: "6年经验",
        title: "自家有狸花猫 & 英短",
        desc: "整整 6 年养猫经历，熟悉猫咪日常护理",
      },
      {
        tag: "懂猫脾气",
        title: "热爱小动物，耐心又细心",
        desc: "尊重慢热与胆小猫，让毛孩子安心过节",
      },
    ],
    image: "images/scene2_about.jpg",
  },
  scene3: {
    eyebrow: "服务范围及价格",
    title: "透明价目 · 邻里暖心价",
    tiers: [
      {
        highlight: true,
        badge: "附近优选",
        area: "玖里映月及周边小区",
        radius: "1 公里内",
        singlePrice: "15",
        doublePrice: "25",
      },
      {
        highlight: false,
        badge: "锡东周边",
        area: "周边 3 公里内",
        radius: "3 公里内",
        singlePrice: "30",
        doublePrice: "50",
      },
    ],
    extraDistance: "3 公里以外可接 · 需报销相应路费",
    coverageNote: "主接无锡锡山区 · 梁溪 / 滨湖地铁沿线可私信商量",
    image: "images/scene3_pricing.jpg",
  },
  scene4: {
    eyebrow: "贴心亮点",
    recLabel: "上门实时拍摄",
    title: "出门在外，随时云看毛孩子",
    highlights: [
      {
        title: "提供上门实时拍摄",
        desc: "喂食、换水、清砂与状态全程可见，在外更踏实",
      },
      {
        title: "可选暖心陪玩互动",
        desc: "如需较长时间陪玩，提前说明会酌情沟通费用",
      },
    ],
    image: "images/scene4_filming.jpg",
  },
  scene5: {
    eyebrow: "服务小细节",
    title: "约单前的小小准备清单",
    checklist: [
      {
        title: "自备基础用品",
        desc: "猫粮、猫碗、猫砂、猫零食等日常用品",
      },
      {
        title: "提前告知猫咪信息",
        desc: "猫咪性格、日常习惯、注意事项及照片",
      },
      {
        title: "鞋套按需准备",
        desc: "如果上门需要自备鞋套，请提前告知哦",
      },
    ],
    image: "images/scene5_details.jpg",
  },
  scene6: {
    eyebrow: "我们的承诺",
    promiseLine1: "认真对待每一次上门",
    promiseLine2: "尊重每一只小猫的性格和习惯",
    quote: "让出门在外的你少一份牵挂\n让家里的小猫多一份安心",
    ctaPrimary: "锡东 / 锡山铲屎官 · 欢迎私信咨询约单",
    ctaSub: "元旦假期档期开放预约中",
    image: "images/scene6_cta.jpg",
  },
  cover: {
    topPill: "无锡锡东 · 元旦接单",
    mainTitle: "锡东上门喂猫",
    subTitle: "6年养猫夫妻双人组 · 可实时拍视频",
    priceStickerTop: "玖里映月 1km",
    priceStickerValue: "15元/只",
    bottomTag: "锡山区主接 · 梁溪/滨湖地铁沿线可商量",
    image: "images/cover_bg.jpg",
  },
} as const;
