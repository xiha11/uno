import type { MatchRanking } from "@uno/client-core";

/**
 * 结算名次：按剩余手牌数从少到多排列，不修改入参。
 * 剩余张数相同的保持传入的相对顺序（sort 自 ES2019 起稳定）；
 * 传入顺序来自服务器名次（座位序），所以并列时按座位先后。
 */
export function sortRankings(
  rankings: ReadonlyArray<MatchRanking>,
): MatchRanking[] {
  return [...rankings].sort((a, b) => a.handCount - b.handCount);
}
