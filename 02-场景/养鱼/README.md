# 养鱼 · QQ 健康监控

监控一条住在 DSH 里的 AI（胖胖鱼）通过 QQ 跟人聊天时的健康状况。

## 这是什么

「养鱼」不是一个软件，是一个**场景**——把 QQ 机器人（胖胖鱼）的运行数据变成一块能看的看板。

胖胖鱼由三样东西拼起来：

| 部件 | 位置 | 作用 |
|---|---|---|
| DSH | `C:\...\@deepseek-ai\dsh` | 宿主，提供会话和模型 |
| dsh-qq-whale | `D:\DSH-Home\plugins\dsh-qq-whale` | 插件，收消息/发回复 |
| NapCat | `D:\DSH-Home\napcat` | QQ 协议端 |

任何一环挂了，她都「不说话」。

## 怎么用

### 看板

打开工作台的「养鱼」场景，左边是健康看板，右边是她的日记和人设，下面是 AI 会话。

### 刷新数据（全自动，不用管）

**工作台服务一启动，就每 60 秒在后台自动采集一次。**

```
server.mjs 启动
  → 3 秒后先跑一次（不用等 60 秒）
  → 之后每 60 秒跑一次 健康数据.mjs
  → 面板每 20 秒拉 /api/fish/health，发现 generatedAt 变了就重绘
```

所以看板上的数字**最多滞后 60 秒**，自己会更新。

**手动触发**：点面板上的「立即刷新」，走的 `POST /api/fish/refresh`。

**纯命令行**（调试用）：

```powershell
cd D:\WorkSpaces\my-workbench
node 02-场景/养鱼/健康数据.mjs
```

### 实现位置

| 文件 | 作用 |
|---|---|
| `07-网页外壳/fish-refresh.mjs` | 采集调度器（后台定时 + 状态上报） |
| `07-网页外壳/server.mjs` | `GET /api/fish/health`、`POST /api/fish/refresh`、启动时挂定时器 |
| `public/renderer-fish.js` | 看板渲染 + 20 秒轮询 |

> 为什么不用 Windows 任务计划：这台机器当前是**中等完整性令牌**（非提权），
> `schtasks /Create` 一律返回 Access denied，用户级任务也建不了。
> 挂在 server 进程里反而更简单 —— 工作台开着就有数据，关了就停，不占常驻。

## 看板里各项什么意思

### 健康分（0-100）

10 项检查加权算出来的：

| 检查 | 权重 | 挂了说明 |
|---|---|---|
| DSH 进程 | 10 | 宿主没跑，她完全不动 |
| NapCat WebUI | 10 | 连不上协议端 |
| QQ 登录 | 15 | 掉线了，要重扫码 |
| QQ 内核 | 10 | `coreReady: false`，扫了码也没用 |
| OneBot | 15 | 3000 端口不通，收不到消息 |
| 通道连接 | 15 | 插件连不上 OneBot |
| 通道开关 | 5 | `index.json` 里没开 |
| 人设文件 | 5 | 她不知道自己是胖胖鱼 |
| 日记文件 | 5 | 记忆没地方写 |
| 回复管线 | 10 | 有回话卡着没发出去 |

### 上下文健康

**这是最容易忽视的指标。**

所有对话（你 + 3 个好友 + 1 个群）进**同一个上下文**。

| 指标 | 正常 | 该处理 |
|---|---|---|
| 大小 | < 2 MB | > 5 MB |
| 轮次 | < 100 | > 300 |
| 最后活动 | 几小时内 | > 24 小时说明没人聊 |

大小超了就该换会话 —— 换之前她会把值得记的写进日记。

### 记忆

**日记条数才是真记忆。** 上下文换了就没了，日记不会。

如果日记条数长期不涨，说明她没在记 —— 检查人设里有没有写日记的指引。

## 常见故障

### 她不回话

按顺序查：

```powershell
# 1. NapCat 在跑吗
Test-NetConnection 127.0.0.1 -Port 6099

# 2. OneBot 通吗
Test-NetConnection 127.0.0.1 -Port 3000

# 3. 看通道状态
node -e "console.log(require('node:fs').readFileSync('D:/DSH-Home/whale-channels/qq-state.json','utf8'))"
```

- 6099 通但 3000 不通 → **QQ 掉线了，要重扫码**
- 两个都不通 → NapCat 没跑
- 两个都通但 `connected: false` → 插件没启动，查 DSH 日志

### 设置页 404

插件没加载。查 `D:\DSH-Home\profiles\web\pnpm-lock.yaml` 里有没有 `whale`：

```powershell
Select-String -Path D:\DSH-Home\profiles\web\pnpm-lock.yaml -Pattern 'whale'
```

没有就重装：

```powershell
$env:DSH_HOME='D:\DSH-Home'; $env:DSH_PROFILE='web'
dsh plugin --profile web add link:D:/DSH-Home/plugins/dsh-qq-whale
```

### 回复发错人

检查回话文件有没有 `[私:QQ号]` 标记。

### 她答自己是「AI 助手」

人设没读到。查 `whale-body.json` 的 `personaHash`：

- 空 → 还没注入
- `e3b0c44298fc1c14` → 读到的是空文件（路径错）
- 其他 → 正常

## 文件归属

**所有养鱼数据都在 D 盘 `D:\DSH-Home`，不占 C 盘。**

```powershell
# 确认
(Get-ChildItem D:\DSH-Home -Recurse -File | Measure-Object Length -Sum).Sum / 1MB
```
