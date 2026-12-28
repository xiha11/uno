// 原型（一次性代码，不进 main）：横屏牌桌三个变体，#/prototype/table?variant=A|B|C
// 变体组件的 props 契约（A/B/C 共用；PrototypeTable 统一传入）。
import type { Color } from "@uno/client-core";
import type { AvatarStyle, MatchState, ViewportKey } from "./prototypeState";

export interface Size {
  width: number;
  height: number;
}

/** 与布局无关的外观设置；frame 是牌桌框的 CSS 像素尺寸（缩放前），首次测量前为 0 */
export interface ViewSettings {
  avatarStyle: AvatarStyle;
  viewport: ViewportKey;
  frame: Size;
  /** 滑块牌宽（px）；已通过 CSS 变量 --proto-card-width 下发，变体也可自行收窄 */
  cardWidth: number;
  /** 滑块扇形总角度（度）；已通过 CSS 变量 --proto-fan-angle 下发 */
  fanAngle: number;
}

/** 变体能触发的全部交互（实现在 PrototypeTable，全部走 prototypeState 的纯函数） */
export interface VariantActions {
  /** 点手牌：单击即出（可出直接打出，不可出则提示） */
  onCardClick(cardId: string): void;
  /** 点牌桌空白处：单击即出后没有选中可取消，保留接口 */
  onTableClick(): void;
  /** 点摸牌堆 */
  onDraw(): void;
  /** 操作区「保留」：结束刚摸那张的「打出 / 保留」等待阶段 */
  onKeepDrawn(): void;
  /** 选色弹层选定颜色 */
  onChooseColor(color: Color): void;
  /** 取消选色（点弹层外的遮罩），牌回到手牌 */
  onCancelColorPick(): void;
}

export interface VariantProps {
  state: MatchState;
  actions: VariantActions;
  view: ViewSettings;
}
