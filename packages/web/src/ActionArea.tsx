import type { CSSProperties } from "react";
import type { Color } from "@uno/client-core";
import type { NicknameEntry } from "./describeEvent";
import { nicknameOf } from "./describeEvent";
import { ColorShape } from "./CardFace";
import { COLOR_NAMES } from "./cardFaceLabel";
import MatchErrorHint from "./MatchErrorHintView";
import type {
  AcceptDrawControl,
  CallUnoControl,
  CatchUnoControl,
  ChallengeControl,
  MatchControls,
  SwapTargetControl,
} from "./matchControls";
import type { TableLayout } from "./tableLayout";
import { useRoomStore } from "./roomStore";
import { roomClient } from "./unoClient";
import appStyles from "./App.module.css";
import styles from "./ActionArea.module.css";

// 选色弹层的四个颜色按钮，按引擎列出 choose_color 的固定顺序（红黄绿蓝）
const CHOICE_COLORS: ReadonlyArray<Color> = ["red", "yellow", "green", "blue"];

// 操作区（issue #25 横屏牌桌骨架）：绝对定位在 tableLayout 的操作区矩形里
// （水平中心 = metrics.handCx，浮在手牌上方、层级高于手牌），矩形由布局内联
// 下发，按钮按阶段出现不占额外高度。
// 选色弹层和换牌对象弹层改成绝对定位、中心对准方向环的中心（居中盖在弃牌
// 堆上）：left/top 按布局换算成操作区坐标系内联下发（.overlay 负责回正中心
// 与最高层级），出现期间手牌禁用。
// 按钮：摸一张 / 打出这张牌 + 保留 / 摸 N 张 + 质疑 / UNO! / 抓 UNO，按阶段
// 出现，未连接时禁用；响应窗口的等待提示（issue #16）与叠加接不上的原因提示
// （issue #14）不挡手牌。「摸一张」按钮先留着（#29 删，换成点摸牌堆）。
// 服务器拒绝的提示（前端修复五）在这里自己订阅 store：几秒自动消失
// （MatchErrorHint）；开始新对局/进入结算时 store 清掉错误，不再渲染。
// 没有服务器拒绝时占位让给本地操作提示（hint，状态在父级 MatchTable）。
// 各按钮点击后先清本地提示再发动作。

interface ActionAreaProps {
  /** 牌桌布局（MatchTable 量框后算出）：操作区矩形、方向环中心（弹层对准用） */
  layout: TableLayout;
  /** 来自房间快照的 seats：换牌对象按钮与抓 UNO 按钮上显示昵称 */
  nicknames: ReadonlyArray<NicknameEntry>;
  /** 链路就绪（已连接且不在「回到座位」途中）：未连接时全部按钮禁用 */
  connected: boolean;
  /** 此刻该显示哪些操作（matchControls） */
  controls: MatchControls;
  /** 轮到我选颜色（shouldChooseColor）：显示选色弹层 */
  choosingColor: boolean;
  /** 轮到我选换牌对象（swapTargetControl）：显示换牌对象弹层 */
  swapTargets: SwapTargetControl;
  /** 轮到我接受摸牌（acceptDrawControl）：显示「摸 N 张」按钮 */
  drawControl: AcceptDrawControl;
  /** 叠加接不上的原因提示（stackBlockedHint）；不显示时是 undefined */
  stackHint: string | undefined;
  /** 质疑按钮（challengeControl）与按钮旁的说明（challengeHint） */
  challenge: ChallengeControl;
  challengeNote: string | undefined;
  /** 报 UNO 按钮（callUnoControl） */
  callUno: CallUnoControl;
  /** 抓 UNO 按钮（catchUnoControl） */
  catchUno: CatchUnoControl;
  /** 响应窗口的等待提示（responseWindowHint）；不显示时是 undefined */
  windowHint: string | undefined;
  /** 本地操作提示（点不能出的牌、没轮到等）；状态在父级 MatchTable */
  hint: string | undefined;
  /** 清掉本地操作提示：各按钮点击后先清再发动作 */
  onClearHint: () => void;
}

export default function ActionArea({
  layout,
  nicknames,
  connected,
  controls,
  choosingColor,
  swapTargets,
  drawControl,
  stackHint,
  challenge,
  challengeNote,
  callUno,
  catchUno,
  windowHint,
  hint,
  onClearHint,
}: ActionAreaProps) {
  // 服务器拒绝（前端修复五）：由 MatchErrorHint 显示在操作区（手牌和按钮
  // 附近、不撑高页面），几秒后自动消失；开始新对局/进入结算时 store 层清掉
  // 错误（unoClient.ts 桥接），提示随之不再渲染。key 用文案：新错误（哪怕
  // 文案相同之后又来一条不同的）重挂载、重新计时
  const serverError = useRoomStore((state) => state.error);
  const { actionArea, ring } = layout;
  // 弹层中心（方向环中心）换算成操作区坐标系里的 left/top：
  // .overlay 用 translate(-50%, -50%) 回正中心
  const overlayStyle = {
    left: ring.left + ring.width / 2 - actionArea.left,
    top: ring.top + ring.height / 2 - actionArea.top,
  } satisfies CSSProperties;
  return (
    <div
      className={styles.actionArea}
      style={{
        left: actionArea.left,
        top: actionArea.top,
        width: actionArea.width,
        height: actionArea.height,
      }}
    >
      {choosingColor && (
        <div
          className={`${styles.colorChoice} ${styles.overlay}`}
          style={overlayStyle}
          role="group"
          aria-label="选择当前颜色"
        >
          <p className={styles.colorChoiceTitle}>
            万能牌已打出，请选择当前颜色
          </p>
          <div className={styles.colorChoiceRow}>
            {CHOICE_COLORS.map((color) => (
              <button
                key={color}
                type="button"
                className={`${styles.colorChoiceButton} ${styles[`colorChoiceButton_${color}`]}`}
                aria-label={`选择${COLOR_NAMES[color]}作为当前颜色`}
                disabled={!connected}
                onClick={() => {
                  onClearHint();
                  roomClient.submit({ type: "choose_color", color });
                }}
              >
                <ColorShape color={color} className={styles.colorChoiceShape} />
                {COLOR_NAMES[color]}
              </button>
            ))}
          </div>
        </div>
      )}
      {/* 换牌对象弹层（issue #15 7/0 换牌）：打出 7 后轮到我选交换手牌的
          对象，样式与选色弹层同一套（.colorChoice 外框 + 按钮基类，
          底色中性）；候选是其它每个玩家（排除自己、按座位顺序），
          按钮上带昵称和手牌张数。出现期间手牌禁用（见 handRow） */}
      {swapTargets.kind === "swap_target" && (
        <div
          className={`${styles.colorChoice} ${styles.overlay}`}
          style={overlayStyle}
          role="group"
          aria-label="选择交换手牌的对象"
        >
          <p className={styles.colorChoiceTitle}>
            7 已打出，请选择交换手牌的对象
          </p>
          <div className={styles.colorChoiceRow}>
            {swapTargets.choices.map((choice) => (
              <button
                key={choice.playerId}
                type="button"
                className={`${styles.colorChoiceButton} ${styles.swapChoiceButton}`}
                disabled={!connected}
                onClick={() => {
                  onClearHint();
                  roomClient.submit({
                    type: "choose_swap_target",
                    targetPlayerId: choice.playerId,
                  });
                }}
              >
                {nicknameOf(choice.playerId, nicknames)}（{choice.handCount}{" "}
                张）
              </button>
            ))}
          </div>
        </div>
      )}
      {/* 阶段按钮：摸一张 / 打出这张牌 + 保留 / 摸 N 张 + 质疑，未连接时禁用 */}
      {(controls.kind !== "none" ||
        drawControl.kind === "accept_draw" ||
        challenge.kind === "challenge") && (
        <div className={styles.actionRow}>
          {controls.kind === "draw" && (
            <button
              type="button"
              className={appStyles.primaryButton}
              disabled={!connected}
              onClick={() => {
                onClearHint();
                roomClient.submit({ type: "draw" });
              }}
            >
              摸一张
            </button>
          )}
          {controls.kind === "play_drawn" && (
            <>
              <span className={styles.actionLabel}>刚摸到的牌能出</span>
              <button
                type="button"
                className={appStyles.primaryButton}
                disabled={!connected}
                onClick={() => {
                  onClearHint();
                  roomClient.submit({
                    type: "play_drawn",
                    cardId: controls.drawnCard.id,
                  });
                }}
              >
                打出这张牌
              </button>
              <button
                type="button"
                className={appStyles.button}
                disabled={!connected}
                onClick={() => {
                  onClearHint();
                  roomClient.submit({ type: "keep_drawn" });
                }}
              >
                保留
              </button>
            </>
          )}
          {/* 被迫摸牌轮到我回应：可以立刻接受，不必等超时；这次摸牌由 +4 造成时
              还可以质疑（质疑是我的第一个动作，先按质疑就不用再摸） */}
          {drawControl.kind === "accept_draw" && (
            <button
              type="button"
              className={appStyles.primaryButton}
              disabled={!connected}
              onClick={() => {
                onClearHint();
                roomClient.submit({ type: "accept_draw" });
              }}
            >
              摸 {drawControl.count} 张
            </button>
          )}
          {/* 质疑刚才的 +4：成功则出牌者收回 +4 摸 4 张，失败则我摸 6 张并跳过回合；
              按钮旁说明「质疑只能作为你的第一个动作」（用户故事 52） */}
          {challenge.kind === "challenge" && (
            <>
              <button
                type="button"
                className={appStyles.button}
                disabled={!connected}
                onClick={() => {
                  onClearHint();
                  roomClient.submit({ type: "challenge" });
                }}
              >
                质疑
              </button>
              {challengeNote !== undefined && (
                <span className={styles.actionLabel}>{challengeNote}</span>
              )}
            </>
          )}
        </div>
      )}
      {/* 报 UNO（issue #13）：我打出倒数第二张牌后的响应窗口内还没报时，
          醒目按钮宣告 UNO；报过（或窗口关闭）按钮消失 */}
      {callUno.kind === "call_uno" && (
        <div className={styles.actionRow}>
          <button
            type="button"
            className={appStyles.primaryButton}
            disabled={!connected}
            onClick={() => {
              onClearHint();
              roomClient.submit({ type: "call_uno" });
            }}
          >
            UNO!
          </button>
        </div>
      )}
      {/* 抓 UNO（issue #13）：窗口出牌者没报 UNO 时其他人可抓他（罚摸两张）；
          他报过（或窗口关闭）按钮消失。称呼沿用 describeEvent 的昵称函数 */}
      {catchUno.kind === "catch_uno" && (
        <div className={styles.actionRow}>
          <button
            type="button"
            className={appStyles.button}
            disabled={!connected}
            onClick={() => {
              onClearHint();
              roomClient.submit({
                type: "catch_uno",
                targetPlayerId: catchUno.targetPlayerId,
              });
            }}
          >
            抓 {nicknameOf(catchUno.targetPlayerId, nicknames)} 没报 UNO
          </button>
        </div>
      )}
      {/* 响应窗口的等待提示（issue #16 跳牌）：只在可跳的窗口期间出现，
          不挡手牌；报 UNO / 抓 UNO 的按钮已由 issue #13 加在同一操作区 */}
      {windowHint !== undefined && (
        <p className={styles.windowHint} aria-live="polite">
          {windowHint}
        </p>
      )}
      {/* 叠加接不上的原因提示（issue #14）：顶牌 +4、手里只有 +2、叠加开启
          且轮到我时说明为什么 +2 没有高亮；其他情况不渲染 */}
      {stackHint !== undefined && (
        <p className={styles.windowHint} aria-live="polite">
          {stackHint}
        </p>
      )}
      {/* 服务器拒绝的提示（前端修复五）：显示在手牌和按钮附近的固定占位，
          几秒自动消失（MatchErrorHint）；开始新对局/进入结算时 store 清掉
          错误，不再渲染。没有服务器拒绝时占位让给本地操作提示 */}
      {serverError !== undefined ? (
        <MatchErrorHint key={serverError.message} error={serverError} />
      ) : (
        /* 本地操作提示的固定占位：内容变化时读屏播报（aria-live="polite"） */
        <p className={styles.actionHint} aria-live="polite">
          {hint ?? ""}
        </p>
      )}
    </div>
  );
}
