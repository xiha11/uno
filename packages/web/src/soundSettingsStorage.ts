import type { PersistentStorageLike } from "./nicknameStorage";

// 背景音乐与音效两个开关的持久化（web 层，#45）：各自一个键记住本浏览器
// 的选择，刷新和换对局都保留。写法照 nicknameStorage.ts：最小的 Storage
// 接口（复用它导出的 PersistentStorageLike 类型）、存储不可用（被禁用、
// 写入抛异常）或数据损坏时静默退回默认值（两个开关都默认开启）。

const MUSIC_KEY = "uno.musicEnabled";
const SOUND_EFFECT_KEY = "uno.soundEffectEnabled";

const TRUE_VALUE = "true";
const FALSE_VALUE = "false";

/** 读出记住的音乐开关；没有记录、数据损坏或存储不可用时回默认值（开） */
export function readStoredMusicEnabled(
  storage: PersistentStorageLike,
): boolean {
  return readStoredToggle(storage, MUSIC_KEY);
}

/** 读出记住的音效开关；没有记录、数据损坏或存储不可用时回默认值（开） */
export function readStoredSoundEffectEnabled(
  storage: PersistentStorageLike,
): boolean {
  return readStoredToggle(storage, SOUND_EFFECT_KEY);
}

/** 记住音乐开关；存储不可用时静默忽略 */
export function storeMusicEnabled(
  storage: PersistentStorageLike,
  value: boolean,
): void {
  storeToggle(storage, MUSIC_KEY, value);
}

/** 记住音效开关；存储不可用时静默忽略 */
export function storeSoundEffectEnabled(
  storage: PersistentStorageLike,
  value: boolean,
): void {
  storeToggle(storage, SOUND_EFFECT_KEY, value);
}

/** 只认 "true" / "false" 两个字面量，其余（null、空串、坏数据）一律回默认开 */
function readStoredToggle(
  storage: PersistentStorageLike,
  key: string,
): boolean {
  try {
    const value = storage.getItem(key);
    if (value === FALSE_VALUE) {
      return false;
    }
    return true;
  } catch {
    return true;
  }
}

function storeToggle(
  storage: PersistentStorageLike,
  key: string,
  value: boolean,
): void {
  try {
    storage.setItem(key, value ? TRUE_VALUE : FALSE_VALUE);
  } catch {
    // 静默退回：开关本身照常切换，只是下次刷新记不住
  }
}
