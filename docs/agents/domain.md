# 领域文档

工程类技能在探索代码库时，应当如何使用本仓库的领域文档。

## 探索之前，先读这些

- 仓库根目录的 **`GLOSSARY.md`**；或者
- 仓库根目录的 **`GLOSSARY-MAP.md`**（如果存在）：它指向每个上下文各自的 `GLOSSARY.md`，把与当前主题相关的那几个都读一遍。
- **`docs/adr/`**：阅读与你接下来要改动的区域相关的 ADR。在多上下文仓库中，还要查看 `src/<context>/docs/adr/` 里只作用于单个上下文的决策。

这些文件不存在时，**直接继续，不用提示**。不要报告它们缺失，也不要建议预先创建。`/domain-modeling` 技能（经由 `/grill-with-docs` 和 `/improve-codebase-architecture` 进入）会在术语或决策真正确定下来时按需创建它们。

## 文件结构

单上下文仓库（大多数仓库）：

```
/
├── GLOSSARY.md
├── docs/adr/
│   ├── 0001-event-sourced-orders.md
│   └── 0002-postgres-for-write-model.md
└── src/
```

多上下文仓库（根目录存在 `GLOSSARY-MAP.md`）：

```
/
├── GLOSSARY-MAP.md
├── docs/adr/                          ← 系统级决策
└── src/
    ├── ordering/
    │   ├── GLOSSARY.md
    │   └── docs/adr/                  ← 单个上下文的决策
    └── billing/
        ├── GLOSSARY.md
        └── docs/adr/
```

## 使用术语表里的词汇

输出中出现领域概念时（issue 标题、重构提案、假设、测试名称等），使用 `GLOSSARY.md` 里定义的术语。不要改用术语表明确回避的同义词。

需要的概念还不在术语表里，这本身就是一个信号：要么你在生造项目并不使用的说法（重新考虑），要么确实存在缺口（记下来，留给 `/domain-modeling` 处理）。

## 标出与 ADR 的冲突

如果你的输出与现有 ADR 相矛盾，要明确指出，不要悄悄覆盖：

> _与 ADR-0007（event-sourced orders）相矛盾，但值得重新讨论，因为……_
