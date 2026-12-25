export const DEFAULT_GAME_NAME = "UNO";

export function resolveGameName(value: string | undefined): string {
  const trimmed = value?.trim();
  return trimmed ? trimmed : DEFAULT_GAME_NAME;
}

export const gameName = resolveGameName(import.meta.env.VITE_GAME_NAME);
