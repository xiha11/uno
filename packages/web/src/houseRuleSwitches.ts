import type { HouseRules, RoomSnapshot } from "@uno/client-core";

// 大厅房规开关的纯函数（issue #14/#15/#16 的大厅部分）：三条房规各自的
// 固定文案、勾选状态（以快照为准）与能否修改（房主 + 大厅 + 不在途）。
// 对局中不能改：房间页在对局形态根本不渲染开关，这里再把状态挡一层。

export interface HouseRuleSwitch {
  key: keyof HouseRules;
  /** 开关的名称 */
  label: string;
  /** 一句话说明，文案固定 */
  description: string;
  /** 当前是否开启，以快照为准 */
  checked: boolean;
  /** 不能改时禁用（非房主、不在大厅、提交在途） */
  disabled: boolean;
}

// 三条房规的固定文案（叠加见规格 54、7/0 换牌见 59、跳牌见 63）
const HOUSE_RULES: ReadonlyArray<{
  key: keyof HouseRules;
  label: string;
  description: string;
}> = [
  {
    key: "stacking",
    label: "叠加",
    description:
      "被 +2 或 +4 指到时，可以用自己的 +2 或 +4 接下去，把要摸的张数累加给下一位。",
  },
  {
    key: "sevenZero",
    label: "7/0 换牌",
    description:
      "打出 7 时和选定的玩家交换手牌，打出 0 时所有玩家按出牌方向轮换手牌。",
  },
  {
    key: "jumpIn",
    label: "跳牌",
    description: "手里有和弃牌堆顶完全相同的牌时，可以在短时间窗口内抢先打出。",
  },
];

/**
 * 大厅房规的三条开关：文案固定，勾选以快照为准；
 * 只有房主、在大厅、且没有提交在途时才能改（options.pending 是在途保护）。
 */
export function houseRuleSwitches(
  room: RoomSnapshot,
  options: { pending: boolean },
): HouseRuleSwitch[] {
  const isHost = room.you.playerId === room.hostPlayerId;
  const canChange = isHost && room.state === "lobby" && !options.pending;
  return HOUSE_RULES.map((rule) => ({
    ...rule,
    checked: room.houseRules[rule.key],
    disabled: !canChange,
  }));
}
