// 原型（一次性代码，不进 main）：横屏牌桌三个变体，#/prototype/table?variant=A|B|C
// 原型入口：读 hash 里的变体与场景参数；持有「场景」与「假对局」状态；
// 渲染 <VariantX {...props} /> + 顶部工具栏 + 底部切换条。
// 键盘 ←/→ 切换变体（输入框聚焦时不拦截），用 replaceState 改 hash 不刷新。
import { useCallback, useEffect, useState } from "react";
import {
  cancelColorPick,
  chooseColor,
  clearHint,
  clickCard,
  clickTable,
  createMatch,
  drawCard,
  keepDrawn,
  setNoPlayable,
  setTurn,
  statusSummary,
  type MatchState,
  type SceneSettings,
  type VariantKey,
} from "./prototypeState";
import {
  parsePrototypeHash,
  toPrototypeHash,
  nextVariant,
  VIEWPORT_SIZES,
  type PrototypeParams,
} from "./prototypeHash";
import {
  PrototypeToolbar,
  VariantPlaceholder,
  VariantSwitchBar,
  ViewportFrame,
  type ChromePatch,
} from "./PrototypeChrome";
import { VARIANTS } from "./variants";
import type { VariantActions, ViewSettings } from "./variantProps";
import styles from "./prototype.module.css";

// 首次进入时读一次地址与窗口宽度（只在 DEV 的原型路由下这个模块才会被加载）
const initialParams = parsePrototypeHash(window.location.hash);
const initialMatch = createMatch({
  ...initialParams.scene,
  openColorPick: initialParams.pick,
  drawFirst: initialParams.draw,
});
const initialWindowWidth = window.innerWidth;

const HINT_MS = 2500;
/** 舞台左右内边距之和（prototype.module.css 的 .stage） */
const STAGE_PADDING_X = 16;

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tag = target.tagName;
  return (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    target.isContentEditable
  );
}

export default function PrototypeTable() {
  const [params, setParams] = useState<PrototypeParams>(initialParams);
  const [match, setMatch] = useState<MatchState>(initialMatch);
  // 只有「铺满」视口需要实测牌桌框尺寸；固定视口直接取预设值
  const [fillSize, setFillSize] = useState({ width: 0, height: 0 });
  const [windowWidth, setWindowWidth] = useState(initialWindowWidth);
  // 稳定引用（ViewportFrame 的回调 ref 与 ResizeObserver 以它为依赖）；尺寸不变时不重渲染
  const handleFrameResize = useCallback(
    (size: { width: number; height: number }) => {
      setFillSize((prev) =>
        prev.width === size.width && prev.height === size.height ? prev : size,
      );
    },
    [],
  );

  useEffect(() => {
    const onResize = () => setWindowWidth(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // 参数变化写回 hash（replaceState：不刷新、不产生历史记录），刷新后保持
  useEffect(() => {
    window.history.replaceState(null, "", toPrototypeHash(params));
  }, [params]);

  // 手动改地址（只改 hash 不刷新）时按新参数重建
  useEffect(() => {
    const onHashChange = () => {
      const parsed = parsePrototypeHash(window.location.hash);
      setParams(parsed);
      setMatch(
        createMatch({
          ...parsed.scene,
          openColorPick: parsed.pick,
          drawFirst: parsed.draw,
        }),
      );
    };
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  // 键盘 ←/→ 循环切换变体；输入框/滑块聚焦时不拦截
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") {
        return;
      }
      if (isTypingTarget(event.target)) {
        return;
      }
      event.preventDefault();
      const step = event.key === "ArrowRight" ? 1 : -1;
      setParams((prev) => ({
        ...prev,
        variant: nextVariant(prev.variant, step),
      }));
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // 本地提示 2.5 秒后消失
  const hint = match.hint;
  useEffect(() => {
    if (hint === undefined) {
      return;
    }
    const epoch = hint.epoch;
    const timer = window.setTimeout(
      () => setMatch((state) => clearHint(state, epoch)),
      HINT_MS,
    );
    return () => window.clearTimeout(timer);
  }, [hint]);

  // 场景改动：人数/手牌数重新发牌；回合/可出性只改对应状态
  function handleSceneChange(scene: SceneSettings): void {
    const current = params.scene;
    setParams((prev) => ({ ...prev, scene }));
    if (
      scene.players !== current.players ||
      scene.handCount !== current.handCount
    ) {
      setMatch(createMatch(scene));
    } else if (scene.turn !== current.turn) {
      setMatch((state) => setTurn(state, scene.turn));
    } else if (scene.noPlayable !== current.noPlayable) {
      setMatch((state) => setNoPlayable(state, scene.noPlayable));
    }
  }

  function handlePatch(patch: ChromePatch): void {
    setParams((prev) => ({ ...prev, ...patch }));
  }

  const actions: VariantActions = {
    onCardClick: (cardId) => setMatch((state) => clickCard(state, cardId)),
    onTableClick: () => setMatch(clickTable),
    onDraw: () => setMatch(drawCard),
    onKeepDrawn: () => setMatch(keepDrawn),
    onChooseColor: (color) => setMatch((state) => chooseColor(state, color)),
    onCancelColorPick: () => setMatch(cancelColorPick),
  };

  const Variant = VARIANTS[params.variant];
  const view: ViewSettings = {
    avatarStyle: params.avatarStyle,
    viewport: params.viewport,
    frame:
      params.viewport === "fill" ? fillSize : VIEWPORT_SIZES[params.viewport],
    cardWidth: params.cardWidth,
    fanAngle: params.fanAngle,
  };

  return (
    <div className={styles.page}>
      {params.tools && (
        <PrototypeToolbar
          params={params}
          summary={statusSummary(match)}
          onPatch={handlePatch}
          onSceneChange={handleSceneChange}
        />
      )}
      <div className={styles.stage}>
        <ViewportFrame
          viewport={params.viewport}
          stageWidth={windowWidth - STAGE_PADDING_X}
          cardWidth={params.cardWidth}
          fanAngle={params.fanAngle}
          onResize={handleFrameResize}
        >
          {Variant !== undefined ? (
            <Variant state={match} actions={actions} view={view} />
          ) : (
            <VariantPlaceholder variant={params.variant} />
          )}
        </ViewportFrame>
      </div>
      {params.tools ? (
        <VariantSwitchBar
          current={params.variant}
          onChange={(variant: VariantKey) =>
            setParams((prev) => ({ ...prev, variant }))
          }
          onHide={() => setParams((prev) => ({ ...prev, tools: false }))}
        />
      ) : (
        <button
          type="button"
          className={styles.showTools}
          onClick={() => setParams((prev) => ({ ...prev, tools: true }))}
        >
          显示原型工具
        </button>
      )}
    </div>
  );
}
