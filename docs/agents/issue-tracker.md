# Issue 跟踪：GitHub

本仓库的 issue 和 spec 都放在 GitHub Issues，所有操作都通过 `gh` CLI 完成。

## 约定

- **创建 issue**：`gh issue create --title "..." --body "..."`。多行正文用 heredoc。
- **读取 issue**：`gh issue view <number> --json number,title,body,labels,comments`。
- **列出 issue**：`gh issue list --state open --json number,title,body,labels,comments --jq '[.[] | {number, title, body, labels: [.labels[].name], comments: [.comments[].body]}]'`，按需加 `--label` 和 `--state` 过滤。
- **设为子 issue**：`gh issue create --parent <parent> ...`，或事后执行 `gh issue edit <parent> --add-sub-issue <child>`（`gh` 2.94+）。旧版 `gh`：`gh api --method POST repos/<owner>/<repo>/issues/<parent>/sub_issues -F sub_issue_id=<child-db-id>`（用数据库 id，见下文**阻塞**）。不支持子 issue 时，在子 issue 正文开头写 `Part of #<parent>`。
- **阻塞**：用 GitHub 的**原生 issue 依赖**，这是规范做法，并且在界面上可见。用 `gh issue create --blocked-by <n>,<n> ...` 或 `gh issue edit <child> --add-blocked-by <blocker>` 添加（`gh` 2.94+）。旧版 `gh`：`gh api --method POST repos/<owner>/<repo>/issues/<child>/dependencies/blocked_by -F issue_id=<blocker-db-id>`，其中 `<blocker-db-id>` 是阻塞方 issue 的数字**数据库 id**（`gh api repos/<owner>/<repo>/issues/<n> --jq .id`），而 _不是_ `#number` 或 `node_id`。依赖功能不可用时，退回到在子 issue 正文开头写一行 `Blocked by: #<n>, #<n>`。所有阻塞方都关闭后，这张 ticket 才算解除阻塞。
- **统计未关闭的阻塞方**：`gh api repos/<owner>/<repo>/issues/<n> --jq .issue_dependencies_summary.blocked_by`（只统计未关闭的；0 表示可以开工）。`gh issue view <n> --json blockedBy` 会把已关闭的阻塞方也列出来，所以要过滤：`--jq '[.blockedBy.nodes[] | select(.state == "OPEN")] | length'`。
- **评论 issue**：`gh issue comment <number> --body "..."`
- **添加 / 移除标签**：`gh issue edit <number> --add-label "..."` / `--remove-label "..."`
- **关闭**：先用 `gh issue comment <number> --body "..."` 写明原因，再执行 `gh issue close <number>`。对已经关闭的 issue，`gh issue close --comment` 会丢掉这条评论，但仍然以状态码 0 退出。

仓库从 `git remote -v` 推断；在克隆目录内运行时，`gh` 会自动识别。

只往用户自己的仓库提 issue。除非用户本人拥有 `mattpocock/skills`（这些技能的来源仓库），否则绝不要往里提。在 fork 里，`gh` 可能默认指向上游父仓库，所以每个会话第一次执行 `gh issue create` 之前，先用 `gh repo view --json nameWithOwner` 确认目标；不是用户自己的仓库时，先向用户确认。

## Pull request 作为 triage 入口

**PRs as a request surface: no.**（PR 作为请求入口：否。）_（如果本仓库把外部 PR 当作功能请求，就改成 `yes`；`/triage` 会读取这个开关。）_

设为 `yes` 后，PR 和 issue 走同一套标签与状态，使用 `gh pr` 的对应命令：

- **读取 PR**：`gh pr view <number>`，再执行 `gh pr view <number> --comments`（非 TTY 环境下 `--comments` 只输出评论，不含正文），差异用 `gh pr diff <number>`。
- **列出待 triage 的外部 PR**：`gh api --paginate 'repos/{owner}/{repo}/pulls?state=open' --jq '.[] | select(.author_association | IN("OWNER","MEMBER","COLLABORATOR") | not) | {number, title, author: .user.login, author_association, labels: [.labels[].name]}'`。
- **评论 / 加标签 / 关闭**：`gh pr comment`、`gh pr edit --add-label`/`--remove-label`、`gh pr close`。

GitHub 的 issue 和 PR 共用一套编号，所以单写一个 `#42` 可能是两者之一：先执行 `gh pr view 42`，不行再用 `gh issue view 42`。

## 当技能说 "publish to the issue tracker" 时

创建一个 GitHub issue。

## 当技能说 "fetch the relevant ticket" 时

按上文**读取 issue**的方式读取。

## Wayfinding 操作

供 `/wayfinder` 使用。**地图（map）**是单个 issue，各张**子 ticket** 是它的子 issue。

- **地图**：一个带 `wayfinder:map` 标签的 issue，正文包含 Notes / Decisions-so-far / Fog。`gh issue create --label wayfinder:map`。
- **子 ticket**：作为 GitHub 子 issue 挂到地图下（见**设为子 issue**）。未启用子 issue 时，把子 ticket 加进地图正文的任务列表，并在子 issue 正文开头写 `Part of #<map>`。标签：`wayfinder:<type>`（`research`/`prototype`/`grilling`/`task`）。认领之后，把 ticket 指派给负责推进的开发者。
- **阻塞**：见**约定**中的**阻塞**。
- **前沿查询（Frontier query）**：按地图中的顺序，列出地图下未指派、且没有未关闭阻塞方的未关闭子 issue，取第一个。`gh api --paginate repos/{owner}/{repo}/issues/<map>/sub_issues --jq '.[] | select(.state == "open" and (.assignees | length) == 0 and .issue_dependencies_summary.blocked_by == 0) | "#\(.number) \(.title)"'`。没有子 issue 时，改为从地图正文的任务列表读取子 ticket，并排除已指派的，以及 `Blocked by` 行里还有未关闭 issue 的。
- **认领（Claim）**：`gh issue edit <n> --add-assignee @me`，这是本会话的第一次写操作。
- **解决（Resolve）**：执行 `gh issue comment <n> --body "<answer>"`，再执行 `gh issue close <n>`，然后在地图的 `## Decisions so far` 标题下加一条上下文指针（要点 + 链接）。
