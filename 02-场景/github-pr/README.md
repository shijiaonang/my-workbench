# 场景 · 自动盯 GitHub PR

> 盯住你关注的仓库的 PR 动态，主动发现需要处理的事件。对应场景 `id: github-pr`。

## 它盯什么（五类事件）

| 事件 | 触发 | 反应 |
|---|---|---|
| `new_pr` | 出现新 PR | 提醒 + 摘要 |
| `new_commit` | 已跟踪 PR 又 push 了新 commit | 提醒看增量 diff |
| `new_comment` / `new_review` | 有人评论 / review | 提醒回复 |
| `ci_change` | CI 状态变化（如失败） | 提醒排查 |
| `conflict` | 出现合并冲突 | 提醒处理 |

## 三步跑通

### 1. 生成 token
GitHub → Settings → Developer settings → Personal access tokens → 生成一个 **classic token**，勾选 `repo`（读仓库）作用域。

### 2. 初始化配置
```bash
cd 04-运行时/github-pr
node github-pr.mjs init
```
编辑生成的 `config.json`，填入：
```json
{
  "token": "ghp_你的token",
  "repos": ["你的组织/你的仓库"],
  "commenterFilter": null,
  "pollIntervalMinutes": 15
}
```

### 3. 跑一次
```bash
node github-pr.mjs poll
```
- 第一次跑：把所有 open PR 记为"基线"，**不产生事件**（避免一上来刷屏）。
- 之后每次跑：只报告**新发生**的事件（增量），并自动写入 `通知看板.md`。
- `node github-pr.mjs list`：查看当前跟踪的 PR 列表。
- `node github-pr.mjs selftest`：用 mock 数据自检核心逻辑（**无需 token**，先跑它验证工具可用）。

## 让它持续在线（自动盯）

### 方式 A：常驻 watch 模式（推荐，最简单）
```bash
node github-pr.mjs watch
```
进程常驻，每 `pollIntervalMinutes` 分钟轮询一次，发现新事件即时打印并写入通知看板。`Ctrl+C` 退出。

### 方式 B：定时触发（适合不常开终端）
用 Windows 计划任务每 15 分钟跑一次：
```bash
node github-pr.mjs watch --once
```
（`--once` = 跑一轮就退出，等价于 `poll` 但会打印时间戳，方便日志。）

### 方式 C：Webhook（进阶，实时推送）
GitHub 仓库设置 → Webhooks → 指向本地服务，事件实时推送，彻底不用轮询。需要额外起一个接收服务，本工具未内置。

> 无论哪种方式，新事件都会写进 `01-共享层/通知看板.md`（最新在上，只留最近 20 条），符合"记忆在文件里"的铁律。

## 状态与记忆

- 轮询状态（哪些 PR 已看过）存在 `04-运行时/github-pr/state.json`，跨会话不丢。
- 场景记忆在 [`记忆/场景私有记忆.md`](记忆/场景私有记忆.md)，每次干完活要更新 §〇交接。
- 项目记忆在 [`记忆/项目记忆/pr-watch.md`](记忆/项目记忆/pr-watch.md)。
- 身份卡在 [`记忆/身份卡.md`](记忆/身份卡.md)（我是谁 / 负责什么 / 不碰什么）。

## 钉住会话（AI 面板钉在哪）

`场景.json` 里有 `session` 三字段，AI 面板靠它钉住固定会话，而不是随便打开一个空白 DSH：

```json
"session": {
  "sessionTitle": "盯 PR",
  "sessionId": "session-153358dd-bee1-46b6-821e-00f4c92952c2",
  "pinTarget": ["盯 PR", "github-pr"]
}
```

DSH 不认 URL 参数，只认浏览器 `localStorage['dsh.sessions.current']`：

- **同源** → 面板加载 iframe 前自动写入，打开即是这条会话；
- **跨源** → 面板给「🔗 钉住会话」按钮，复制脚本粘进 DSH Console 回车一次即可。

换会话时**先写交接再换**（铁律 1），换完把这里的 `sessionId` 和身份卡一起改掉，然后跑：

```bash
node 04-运行时/场景记忆.mjs check github-pr
```

## 安全提醒

- `config.json` 含 token，**不要提交到 git**。建议加入 `.gitignore`。
- token 只给 `repo` 读权限即可，本工具不需要写权限（除非以后加"自动提 PR"功能）。
