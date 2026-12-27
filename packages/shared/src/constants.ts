// 房间与大厅的共享常量：服务器和客户端都要用同一份定义，改一处两端同时生效。

import { MAX_PLAYERS } from "./match.js";

/** 房间码字符集：大写字母和数字去掉 0、O、1、I，共 32 个 */
export const ROOM_CODE_CHARSET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/** 房间码长度：从字符集里随机取 4 个字符 */
export const ROOM_CODE_LENGTH = 4;

/** 昵称长度上限：按 UTF-16 单元数算，超过视为结构不合法 */
export const NICKNAME_MAX_LENGTH = 16;

/** 随机昵称的前缀：后接 4 位数字，例如「玩家0042」 */
export const RANDOM_NICKNAME_PREFIX = "玩家";

/**
 * 开始对局人数不足的文案：服务器作为错误消息下发给客户端显示，客户端本地
 * 判断人数不足时也显示同一句话，两处必须一字不差。
 */
export const NOT_ENOUGH_PLAYERS_TEXT = "至少需要 2 名玩家才能开始";

/**
 * 房间已满的文案：服务器作为错误消息下发给客户端显示。座位数由
 * MAX_PLAYERS 生成，座位上限改动时文案自动跟着变。
 */
export const ROOM_FULL_TEXT = `房间已满（最多 ${MAX_PLAYERS} 个座位）`;
