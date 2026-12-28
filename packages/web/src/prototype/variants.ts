// 原型（一次性代码，不进 main）：横屏牌桌三个变体，#/prototype/table?variant=A|B|C
// 变体注册表：B/C 由后续任务把组件接进来（把 undefined 换成 import 的组件即可）。
// 切换条上的名字取组件的 displayName（A「参考图版」、B「紧凑版」、C「沉浸版」）。
import type { ComponentType } from "react";
import type { VariantKey } from "./prototypeState";
import type { VariantProps } from "./variantProps";
import VariantA from "./VariantA";
import VariantB from "./VariantB";
import VariantC from "./VariantC";

export const VARIANTS: Record<
  VariantKey,
  ComponentType<VariantProps> | undefined
> = {
  A: VariantA,
  B: VariantB,
  C: VariantC,
};
