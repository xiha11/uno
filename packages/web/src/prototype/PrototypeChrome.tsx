// 原型（一次性代码，不进 main）：横屏牌桌三个变体，#/prototype/table?variant=A|B|C
// 原型外壳：顶部工具栏、底部变体切换条、视口框、B/C 未实现时的占位。
// 这些都明显是「原型工具」，不属于牌桌设计本身。
import type { CSSProperties, ReactNode } from "react";
import { useCallback, useEffect, useState } from "react";
import {
  CARD_WIDTH_RANGE,
  FAN_ANGLE_RANGE,
  HAND_OPTIONS,
  PLAYER_OPTIONS,
  VIEWPORT_SIZES,
  nextVariant,
  type PrototypeParams,
} from "./prototypeHash";
import type {
  AvatarStyle,
  SceneSettings,
  VariantKey,
  ViewportKey,
} from "./prototypeState";
import type { Size } from "./variantProps";
import { VARIANTS } from "./variants";
import styles from "./prototype.module.css";

/** 工具栏能改的、不属于场景的参数 */
export type ChromePatch = Partial<Omit<PrototypeParams, "scene">>;

interface SegmentedOption<T extends string | number> {
  value: T;
  label: string;
}

function Segmented<T extends string | number>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: ReadonlyArray<SegmentedOption<T>>;
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div className={styles.group} role="group" aria-label={label}>
      <span className={styles.groupLabel}>{label}</span>
      <div className={styles.seg}>
        {options.map((option) => (
          <button
            key={String(option.value)}
            type="button"
            className={
              option.value === value
                ? `${styles.segButton} ${styles.segButtonOn}`
                : styles.segButton
            }
            aria-pressed={option.value === value}
            onClick={() => onChange(option.value)}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}

const TURN_OPTIONS: ReadonlyArray<SegmentedOption<"me" | "opponent">> = [
  { value: "me", label: "轮到我" },
  { value: "opponent", label: "轮到对手" },
];

const AVATAR_OPTIONS: ReadonlyArray<SegmentedOption<AvatarStyle>> = [
  { value: "monster", label: "小怪兽" },
  { value: "face", label: "表情脸" },
  { value: "initial", label: "首字圆形" },
];

const VIEWPORT_OPTIONS: ReadonlyArray<SegmentedOption<ViewportKey>> = [
  { value: "phone", label: "手机横屏 844×390" },
  { value: "small", label: "小横屏 740×360" },
  { value: "desktop", label: "桌面 1280×720" },
  { value: "fill", label: "铺满" },
];

export interface PrototypeToolbarProps {
  params: PrototypeParams;
  summary: string;
  onPatch: (patch: ChromePatch) => void;
  onSceneChange: (scene: SceneSettings) => void;
}

/** 顶部工具栏：人数、手牌数、回合、无可出的牌、头像风格、视口、两个滑块、状态摘要 */
export function PrototypeToolbar({
  params,
  summary,
  onPatch,
  onSceneChange,
}: PrototypeToolbarProps) {
  return (
    <div className={styles.toolbar}>
      <div className={styles.toolbarRow}>
        <span className={styles.brand}>原型工具</span>
        <Segmented
          label="人数"
          options={PLAYER_OPTIONS}
          value={params.scene.players}
          onChange={(players) => onSceneChange({ ...params.scene, players })}
        />
        <Segmented
          label="我的手牌数"
          options={HAND_OPTIONS}
          value={params.scene.handCount}
          onChange={(handCount) =>
            onSceneChange({ ...params.scene, handCount })
          }
        />
        <Segmented
          label="回合"
          options={TURN_OPTIONS}
          value={params.scene.turn}
          onChange={(turn) => onSceneChange({ ...params.scene, turn })}
        />
        <label className={styles.check}>
          <input
            type="checkbox"
            checked={params.scene.noPlayable}
            onChange={(event) =>
              onSceneChange({
                ...params.scene,
                noPlayable: event.target.checked,
              })
            }
          />
          无可出的牌
        </label>
        <Segmented
          label="头像"
          options={AVATAR_OPTIONS}
          value={params.avatarStyle}
          onChange={(avatarStyle) => onPatch({ avatarStyle })}
        />
        <Segmented
          label="视口"
          options={VIEWPORT_OPTIONS}
          value={params.viewport}
          onChange={(viewport) => onPatch({ viewport })}
        />
        <label className={styles.slider}>
          牌宽 {params.cardWidth}px
          <input
            type="range"
            min={CARD_WIDTH_RANGE.min}
            max={CARD_WIDTH_RANGE.max}
            step={CARD_WIDTH_RANGE.step}
            value={params.cardWidth}
            onChange={(event) =>
              onPatch({ cardWidth: Number(event.target.value) })
            }
          />
        </label>
        <label className={styles.slider}>
          扇形角度 {params.fanAngle}°
          <input
            type="range"
            min={FAN_ANGLE_RANGE.min}
            max={FAN_ANGLE_RANGE.max}
            step={FAN_ANGLE_RANGE.step}
            value={params.fanAngle}
            onChange={(event) =>
              onPatch({ fanAngle: Number(event.target.value) })
            }
          />
        </label>
        <button
          type="button"
          className={styles.toolButton}
          onClick={() => onPatch({ tools: false })}
        >
          收起工具栏
        </button>
      </div>
      <div className={styles.summary}>{summary}</div>
    </div>
  );
}

export interface VariantSwitchBarProps {
  current: VariantKey;
  onChange: (variant: VariantKey) => void;
  onHide: () => void;
}

/** 底部切换条：← / 「A（参考图版）」/ →，键盘 ←/→ 在 PrototypeTable 里监听 */
export function VariantSwitchBar({
  current,
  onChange,
  onHide,
}: VariantSwitchBarProps) {
  const Component = VARIANTS[current];
  const name = Component?.displayName ?? "尚未实现";
  return (
    <div className={styles.switchBar} role="toolbar" aria-label="切换牌桌变体">
      <button
        type="button"
        className={styles.switchButton}
        aria-label="上一个变体"
        onClick={() => onChange(nextVariant(current, -1))}
      >
        ←
      </button>
      <span className={styles.switchCurrent}>
        {name === "尚未实现" ? `${current} 尚未实现` : `${current}（${name}）`}
      </span>
      <button
        type="button"
        className={styles.switchButton}
        aria-label="下一个变体"
        onClick={() => onChange(nextVariant(current, 1))}
      >
        →
      </button>
      <button type="button" className={styles.switchHide} onClick={onHide}>
        隐藏工具
      </button>
    </div>
  );
}

export interface ViewportFrameProps {
  viewport: ViewportKey;
  /** 舞台宽度（框比舞台宽时等比缩小） */
  stageWidth: number;
  /** 滑块牌宽 / 扇形角度，通过 CSS 变量下发给变体 */
  cardWidth: number;
  fanAngle: number;
  /** 牌桌框的 CSS 像素尺寸（缩放前）变化时回调；需传稳定引用（「铺满」视口靠它拿尺寸） */
  onResize: (size: Size) => void;
  children: ReactNode;
}

/**
 * 视口框：牌桌渲染在固定尺寸（或「铺满」）的框里，框比舞台宽时整体等比缩小。
 * 框是 size 容器（cqw / cqh 可用）。
 */
export function ViewportFrame({
  viewport,
  stageWidth,
  cardWidth,
  fanAngle,
  onResize,
  children,
}: ViewportFrameProps) {
  const [frameElement, setFrameElement] = useState<HTMLDivElement | null>(null);
  // 挂载时同步量一次（不依赖 ResizeObserver 的首个回调），之后由 ResizeObserver 跟踪变化
  const handleFrameRef = useCallback(
    (element: HTMLDivElement | null) => {
      setFrameElement(element);
      if (element !== null) {
        const { width, height } = element.getBoundingClientRect();
        onResize({ width, height });
      }
    },
    [onResize],
  );
  useEffect(() => {
    if (frameElement === null) {
      return;
    }
    let last = "";
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry === undefined) {
        return;
      }
      const { width, height } = entry.contentRect;
      const key = `${width}x${height}`;
      if (key === last) {
        return;
      }
      last = key;
      onResize({ width, height });
    });
    observer.observe(frameElement);
    return () => observer.disconnect();
  }, [frameElement, onResize]);

  const fixed = viewport === "fill" ? undefined : VIEWPORT_SIZES[viewport];
  const scale =
    fixed === undefined
      ? 1
      : Math.max(0.1, Math.min(1, (stageWidth - 16) / fixed.width));
  const vars = {
    "--proto-card-width": `${cardWidth}px`,
    "--proto-fan-angle": `${fanAngle}deg`,
  } as CSSProperties;
  const outer: CSSProperties =
    fixed === undefined
      ? { width: "100%", height: "100%" }
      : {
          width: fixed.width * scale,
          height: fixed.height * scale,
          marginTop: 8,
        };
  const inner: CSSProperties =
    fixed === undefined
      ? { width: "100%", height: "100%" }
      : {
          width: fixed.width,
          height: fixed.height,
          transform: `scale(${scale})`,
        };
  return (
    <div className={styles.frameScale} style={outer}>
      <div
        ref={handleFrameRef}
        className={styles.frame}
        style={{ ...inner, ...vars }}
        data-viewport={viewport}
      >
        {children}
      </div>
    </div>
  );
}

/** B/C 还没接进来时的占位 */
export function VariantPlaceholder({ variant }: { variant: VariantKey }) {
  return (
    <div className={styles.placeholder}>
      <div className={styles.placeholderBox}>{variant} 尚未实现</div>
    </div>
  );
}
