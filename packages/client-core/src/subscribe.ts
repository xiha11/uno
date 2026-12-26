// 订阅的共用样板：监听器进集合，返回取消订阅的函数。
// 连接客户端与房间客户端的各个订阅方法同形（注册、退订），收在这里共用。

export function subscribe<F extends (value: never) => void>(
  listeners: Set<F>,
  listener: F,
): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
