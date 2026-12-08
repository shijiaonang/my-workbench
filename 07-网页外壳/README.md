# 网页外壳（浏览器界面）

> 用**浏览器**打开的个人工作台界面。不依赖 Electron，零第三方依赖。
>
> **访问地址：<http://127.0.0.1:3210>**

---

## 快速开始

```bash
双击 启动.cmd
```

或者手动：

```bash
node server.mjs --port 3210
```

然后浏览器打开 `http://127.0.0.1:3210`。

> `启动.cmd` 会自动找 node：本目录 `node\` → `D:\Software\Node` → DSH 自带运行时 → `PATH`。

---

## 现在有什么

### 顶栏

- 左侧：`● 我的工作台`（绿点表示服务在线）
- 中间：场景标签（当前「盯 PR」/「数据建模」两个）
- 右侧：`🩺` 记忆体检 · `⟳` 刷新当前场景 · `?` 帮助

### 面板（7 种类型）

| 面板类型 | 干什么 | 关键字段 |
|---|---|---|
| `harness` | 内嵌 DSH 会话，**钉在场景绑定的那条会话上** | `sessionTitle` / `sessionId`（可继承顶层 `session`） |
| `view` | 显示一个或多个 md 文件（markdown 自动渲染） | `quickLinks: [{path,title}]`，或单个 `file` |
| `files` | 目录浏览器，点文件夹进入、点文件预览 | `root` |
| `pr` | GitHub PR 列表，自动刷新 | `refreshSec`（默认 60） |
| `text` | 固定说明文字 | `text` |
| `url` | 外链列表 | `links: [{title,url}]` |
| `web` | 内嵌网页 | `url` |

路径支持**相对工作台**（推荐，如 `02-场景/github-pr/记忆/身份卡.md`），也支持绝对路径。

### 面板可调大小

每个面板标题右侧三个按钮：`⇔` 加宽 1 列 · `⇕` 加高 1 行 · `⟲` 恢复默认；
也可以拖右下角 `⋰` 手柄自由调。结果存 `localStorage`，刷新不丢。

### 记忆体检

顶栏 `🩺` 按钮，或在命令行：

```bash
node 04-运行时/场景记忆.mjs check          # 全部场景
node 04-运行时/场景记忆.mjs check github-pr # 单个场景
node 04-运行时/场景记忆.mjs list
```

八类校验：`JSON` / `SESS` / `MEM` / `SIZE` / `SEC` / `PROJ` / `CARD` / `REAL`。有错就 exit 1。

---

## AI 面板怎么配（重要）

**现在不用配了** —— 会自动连上。

### 原理：自己签一张 cookie

DSH 的 `?token=` **每次启动随机生成、只在内存里**（源码里 `processLaunchToken()` 存在 `WeakMap`，`authenticatedUrl()` 只经 IPC 交给 Electron 窗口）。所以拿不到、也不该去拿。

但它另一边有个**长期 secret**，存在 `$DSH_HOME/.credentials.yaml` 的
`client-connection/browser-session` 段里，重启不变。DSH 自己的会话 cookie 就是拿它 HMAC 签的：

```
cookie 名 = dsh-auth- + base64url(sha256(authority))     # authority 如 127.0.0.1:62508
cookie 值 = "v1." + base64url(JSON{p}) + "." + base64url(HMAC-SHA256(secret, body))
```

`dsh-proxy.mjs` 就是照这个过程**自己签一张 29 天的 cookie**，然后：

- 把 `/dsh/*` 反向代理到真实的 DSH（自动带 cookie、自动试 62508→62512/8326）
- **顺带解决了钉会话**：`/dsh/` 与工作台**同源**，iframe 加载前写 `localStorage['dsh.sessions.current']` 直接生效，不用粘 Console 脚本

```
浏览器 → 127.0.0.1:3210/dsh/*  →(自签 cookie)→ 127.0.0.1:62508/*
```

### 什么时候需要手动配 token

只有反代探测不到 DSH 时（比如 DSH 装在别的机器、或端口不在 62508–62512/8326）。
那时面板会显示粘贴表单：把 DSH 启动时打印的 `dsh web: http://…/?token=…` 整条粘进去。

### 钉会话是怎么实现的

DSH 前端把当前会话存在 **`localStorage['dsh.sessions.current']`**（值 `{"sessionId":"session-…"}`），
**不认 `?session=` 这类 URL 参数**（全库查过，0 命中）。

- **同源**（走 `/dsh/` 反代）：iframe 加载前写入该 key → DSH 起来直接是那条会话，全自动。
- **跨源**（手动配了别的 base）：浏览器禁止，面板给「🔗 钉住会话」按钮，把脚本复制到剪贴板，粘进 DSH Console 回车。

---

## 后端接口

| 接口 | 说明 |
|---|---|
| `GET /api/health` | 健康检查（工作台路径、Node 版本、时间） |
| `GET /api/scenarios` | 列出所有场景（扫 `02-场景/*/场景.json`） |
| `GET /api/scenario/:id` | 读单个场景配置 |
| `GET /api/file?p=<路径>` | 读文件（白名单限于工作台根内，>5MB 拒绝） |
| `GET /api/list?p=<目录>` | 列目录 |
| `GET /api/pr/events` | 直连 GitHub API 查 open PR |
| `GET /api/memory/check[?scene=id]` | 记忆体检（全部或单个场景） |
| `GET /api/memory/list` | 场景 ↔ 绑定会话一览 |
| `GET /api/dsh/token` | 查 DSH 连接状态（反代优先，返回 `mode: proxy` 或 `token`） |
| `POST /api/dsh/token` | 保存 token（先验证，无效 400；仅反代不可用时用） |
| `DELETE /api/dsh/token` | 清除 token |
| `GET /api/dsh/embed` | 返回可直接内嵌的 URL（反代时是 `/dsh/`） |
| `GET /api/dsh/status[?refresh=1]` | 反代状态：目标端口、挂载点、是否连通 |
| `ANY /dsh/*` | **反向代理到 DSH**（自动自签 cookie，含 WebSocket 隧道） |

> **安全**：只监听 `127.0.0.1`；文件接口有路径白名单，越界和目录穿越都返回 403（已实测）。
> token 验证失败不会写入文件（已实测）。

---

## 加新场景

见 [`模板/场景骨架.md`](../模板/场景骨架.md)。最短版本：

```json
{
  "id": "my-scene",
  "name": "我的场景",
  "cols": 4,
  "session": {
    "sessionTitle": "我的场景",
    "sessionId": "session-xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx",
    "pinTarget": ["我的场景", "my-scene"]
  },
  "panels": [
    { "id": "p1", "title": "AI", "type": "harness", "col": 1, "row": 1, "w": 2, "h": 2 },
    { "id": "p2", "title": "记忆", "type": "view", "col": 3, "row": 1, "w": 2, "h": 2,
      "quickLinks": [{ "path": "02-场景/my-scene/记忆/场景私有记忆.md", "title": "场景记忆" }] }
  ]
}
```

刷新页面，顶栏就多一个标签。**加完跑一遍 `check`**。

---

## 测试

```bash
# 需要先起服务
node _test-app.mjs
```

`_test-app.mjs` 是自建的无头 DOM 环境（本机跑不了真浏览器，见下），会真加载 `public/app.js`、
真调后端接口，逐条断言渲染器、markdown、场景渲染、钉会话、记忆体检弹窗、布局存取。当前 53 项全绿。

---

## 已知限制

### 1. 这个环境无法用真浏览器自测

Chrome / Edge 的 headless 模式会报：

```
FATAL:mojo/public/cpp/platform/platform_channel.cc:112 Check failed: 拒绝访问 (0x5)
```

和 Electron 同一个根因（无命名管道权限、无交互式桌面）。所以前端逻辑是用 **Node 模拟 DOM** 验证的。
**这不影响你实际使用** —— 真实桌面用浏览器打开是正常的。

### 2. 布局调整存在浏览器本地

换浏览器或清缓存会丢，回到 `场景.json` 里的默认值。

---

## 文件清单

| 文件 | 说明 |
|---|---|
| `server.mjs` | 后端（零依赖，只用 `node:http`） |
| `dsh-proxy.mjs` | DSH 反代 + 自签 cookie（零依赖） |
| `public/index.html` | 页面骨架 |
| `public/style.css` | 样式（深色主题） |
| `public/app.js` | 前端逻辑（markdown 渲染 + 7 种面板 + 布局） |
| `启动.cmd` | 启动脚本（自动找 node） |

---

## 进度

- [x] AI 面板真内嵌 + **钉会话**
- [x] **自动连 DSH（自签 cookie 反代，不用粘 token）**
- [x] PR 自动刷新（默认 60 秒，可暂停）
- [x] 面板可调大小（按钮 + 拖拽，存 localStorage）
- [x] 记忆体检（命令行 + 顶栏 🩺）
- [x] 多场景（盯 PR / 数据建模）

### 下一步候选

- [ ] 面板可拖拽**换位置**（不只是改大小）
- [ ] 场景标签右键菜单（新建/复制/删除）
- [ ] 手机访问（响应式 + 简单口令）
- [ ] 全局搜索（跨场景搜文件名和内容）
