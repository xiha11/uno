// 原型（一次性代码，不进 main）：横屏牌桌三个变体，#/prototype/table?variant=A|B|C
// 原型地址的查询参数：场景控制与变体键都放在 hash 的 ? 之后，便于截图预设与分享。
//   variant=A|B|C  players=2|4|8  hand=5|12|25  turn=me|opponent  noplay=1
//   avatar=monster|face|initial  viewport=phone|small|desktop|fill
//   cardw=60..140（牌宽 px）  angle=30..90（扇形总角度）
//   pick=1（开局打开选色弹层）  draw=1（开局摸一张，进入「打出 / 保留」等待阶段）
//   tools=0（隐藏工具栏与切换条）
import type {
  AvatarStyle,
  SceneSettings,
  VariantKey,
  ViewportKey,
} from "./prototypeState";
import type { Size } from "./variantProps";

export const PROTOTYPE_PATH = "/prototype/table";

export const VARIANT_KEYS: ReadonlyArray<VariantKey> = ["A", "B", "C"];

export const VIEWPORT_SIZES: Record<Exclude<ViewportKey, "fill">, Size> = {
  phone: { width: 844, height: 390 },
  small: { width: 740, height: 360 },
  desktop: { width: 1280, height: 720 },
};

export const PLAYER_OPTIONS: ReadonlyArray<{ value: number; label: string }> = [
  { value: 2, label: "2 人" },
  { value: 4, label: "4 人" },
  { value: 8, label: "8 人" },
];

export const HAND_OPTIONS: ReadonlyArray<{ value: number; label: string }> = [
  { value: 5, label: "5 张" },
  { value: 12, label: "12 张" },
  { value: 25, label: "25 张" },
];

export const CARD_WIDTH_RANGE = { min: 60, max: 140, step: 2 } as const;
export const FAN_ANGLE_RANGE = { min: 30, max: 90, step: 5 } as const;

export interface PrototypeParams {
  variant: VariantKey;
  scene: SceneSettings;
  avatarStyle: AvatarStyle;
  viewport: ViewportKey;
  /** 滑块牌宽（px）；变体可据此再自动收窄 */
  cardWidth: number;
  /** 滑块扇形总角度（度） */
  fanAngle: number;
  /** 是否显示工具栏与底部切换条 */
  tools: boolean;
  /** 开局打开选色弹层（只在建局时生效） */
  pick: boolean;
  /** 开局摸一张，摸到的牌处于选中态（只在建局时生效） */
  draw: boolean;
}

export const DEFAULT_PARAMS: PrototypeParams = {
  variant: "A",
  scene: { players: 4, handCount: 12, turn: "me", noPlayable: false },
  avatarStyle: "monster",
  viewport: "desktop",
  cardWidth: 110,
  fanAngle: 60,
  tools: true,
  pick: false,
  draw: false,
};

export function nextVariant(current: VariantKey, step: 1 | -1): VariantKey {
  const index = VARIANT_KEYS.indexOf(current);
  return VARIANT_KEYS[
    (index + step + VARIANT_KEYS.length) % VARIANT_KEYS.length
  ];
}

function oneOf<T extends string>(
  value: string | null,
  allowed: ReadonlyArray<T>,
  fallback: T,
): T {
  return value !== null && (allowed as ReadonlyArray<string>).includes(value)
    ? (value as T)
    : fallback;
}

function intInRange(
  value: string | null,
  min: number,
  max: number,
  fallback: number,
): number {
  const parsed = Number(value);
  if (value === null || value === "" || !Number.isFinite(parsed)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, Math.round(parsed)));
}

/** 把 location.hash 解析成原型参数；非法值回落默认 */
export function parsePrototypeHash(hash: string): PrototypeParams {
  const query = hash.slice(hash.indexOf("?") + 1);
  const q = new URLSearchParams(hash.includes("?") ? query : "");
  const flag = (key: string) => q.get(key) === "1";
  return {
    variant: oneOf(q.get("variant"), VARIANT_KEYS, DEFAULT_PARAMS.variant),
    scene: {
      players: intInRange(q.get("players"), 2, 8, DEFAULT_PARAMS.scene.players),
      handCount: intInRange(
        q.get("hand"),
        1,
        30,
        DEFAULT_PARAMS.scene.handCount,
      ),
      turn: oneOf(
        q.get("turn"),
        ["me", "opponent"] as const,
        DEFAULT_PARAMS.scene.turn,
      ),
      noPlayable: flag("noplay"),
    },
    avatarStyle: oneOf(
      q.get("avatar"),
      ["monster", "face", "initial"] as const,
      DEFAULT_PARAMS.avatarStyle,
    ),
    viewport: oneOf(
      q.get("viewport"),
      ["phone", "small", "desktop", "fill"] as const,
      DEFAULT_PARAMS.viewport,
    ),
    cardWidth: intInRange(
      q.get("cardw"),
      CARD_WIDTH_RANGE.min,
      CARD_WIDTH_RANGE.max,
      DEFAULT_PARAMS.cardWidth,
    ),
    fanAngle: intInRange(
      q.get("angle"),
      FAN_ANGLE_RANGE.min,
      FAN_ANGLE_RANGE.max,
      DEFAULT_PARAMS.fanAngle,
    ),
    tools: q.get("tools") !== "0",
    pick: flag("pick"),
    draw: flag("draw"),
  };
}

/** 把原型参数写回 hash 片段（用于 history.replaceState，不刷新页面） */
export function toPrototypeHash(params: PrototypeParams): string {
  const q = new URLSearchParams();
  q.set("variant", params.variant);
  q.set("players", String(params.scene.players));
  q.set("hand", String(params.scene.handCount));
  q.set("turn", params.scene.turn);
  if (params.scene.noPlayable) {
    q.set("noplay", "1");
  }
  q.set("avatar", params.avatarStyle);
  q.set("viewport", params.viewport);
  q.set("cardw", String(params.cardWidth));
  q.set("angle", String(params.fanAngle));
  if (!params.tools) {
    q.set("tools", "0");
  }
  if (params.pick) {
    q.set("pick", "1");
  }
  if (params.draw) {
    q.set("draw", "1");
  }
  return `#${PROTOTYPE_PATH}?${q.toString()}`;
}
