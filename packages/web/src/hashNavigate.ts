// hash 导航：给 location.hash 赋值即触发 hashchange；赋同样的值不触发。
export function navigateToHash(hash: string): void {
  window.location.hash = hash;
}
