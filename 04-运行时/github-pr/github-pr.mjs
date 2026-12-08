#!/usr/bin/env node
/**
 * github-pr.mjs —— "自动盯 GitHub PR" 场景的执行工具
 *
 * 用法：
 *   node github-pr.mjs init            # 生成 config.json 模板
 *   node github-pr.mjs poll            # 轮询一次（首次建基线；增量输出新事件）
 *   node github-pr.mjs list            # 列出当前跟踪的 PR
 *   node github-pr.mjs watch           # 持续盯梢：每 pollIntervalMinutes 分钟轮询一次
 *   node github-pr.mjs watch --once    # 持续模式但只跑一轮（便于测试/计划任务）
 *   node github-pr.mjs selftest        # 用 mock 数据自检核心逻辑（无需 token）
 *
 * 依赖：Node 18+（内置 fetch，无需安装任何包）
 *
 * 事件类型（盯这五类）：
 *   - new_pr        新 PR
 *   - new_commit    已跟踪 PR 有新增提交
 *   - new_comment   有人评论 / @ 我
 *   - ci_change     CI 状态变化（pending → failure 等）
 *   - conflict      出现合并冲突
 */

import { readFileSync, writeFileSync, appendFileSync, existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const CONFIG_PATH = join(__dirname, 'config.json');
const STATE_PATH = join(__dirname, 'state.json');
const EVENT_LOG_PATH = join(__dirname, 'events.jsonl');
// 工作台根 = 脚本所在 04-运行时/github-pr/ 往上三级
const WORKBENCH_ROOT = resolve(__dirname, '..', '..', '..');
const NOTICE_BOARD_PATH = join(WORKBENCH_ROOT, '01-共享层', '通知看板.md');
const MAX_BOARD_ITEMS = 20; // 看板只留最近 N 条，防无限膨胀

// ---------- 配置 ----------
function loadConfig() {
  if (!existsSync(CONFIG_PATH)) {
    console.error('缺少 config.json。请先运行: node github-pr.mjs init');
    process.exit(1);
  }
  return JSON.parse(readFileSync(CONFIG_PATH, 'utf8'));
}

function saveConfig(cfg) {
  writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2) + '\n', 'utf8');
}

// ---------- 状态 ----------
function loadState() {
  if (!existsSync(STATE_PATH)) return { seen: {} };
  return JSON.parse(readFileSync(STATE_PATH, 'utf8'));
}
function saveState(state) {
  writeFileSync(STATE_PATH, JSON.stringify(state, null, 2) + '\n', 'utf8');
}

// ---------- GitHub API ----------
async function ghGet(token, url) {
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'my-workbench-github-pr',
    },
  });
  if (res.status === 403 && res.headers.get('x-ratelimit-remaining') === '0') {
    throw new Error('GitHub API 速率限制，请稍后再试或使用 token');
  }
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`GitHub API ${res.status}: ${url}\n${body.slice(0, 400)}`);
  }
  return res.json();
}

// ---------- 事件提取 ----------
function eventKey(type, id, extra = '') {
  return `${type}:${id}${extra ? ':' + extra : ''}`;
}

async function pollRepo(token, repo, state, fetcher = null) {
  const [owner, name] = repo.split('/');
  const base = `https://api.github.com/repos/${owner}/${name}`;
  // 可注入 fetcher（默认走真实 GitHub API），便于 selftest 用 mock 数据验证逻辑
  const gh = fetcher || ((url) => ghGet(token, url));
  const events = [];

  // 1) 拉取 PR 列表（open 状态，最近更新的排前）
  const pulls = await gh(`${base}/pulls?state=open&per_page=50&sort=updated&direction=desc`);
  const tracked = state.seen[repo] || { prs: {}, initialized: false };

  const next = { prs: {} };
  const firstRun = tracked.initialized !== true;

  for (const pr of pulls) {
    const prId = String(pr.number);
    const prev = tracked.prs[prId];

    // 新 PR：仅当不是首次基线运行才报；首次运行只记基线不报
    if (!prev && !firstRun) {
      events.push({
        type: 'new_pr',
        repo,
        number: pr.number,
        title: pr.title,
        url: pr.html_url,
        author: pr.user?.login,
        draft: pr.draft,
      });
    }

    // 新提交（head.sha 变化）
    if (prev && prev.headSha && prev.headSha !== pr.head?.sha) {
      events.push({
        type: 'new_commit',
        repo,
        number: pr.number,
        title: pr.title,
        url: pr.html_url,
        fromSha: prev.headSha,
        toSha: pr.head?.sha,
      });
    }

    // 合并冲突
    const conflict = pr.mergeable === false || (pr.mergeable_state && pr.mergeable_state === 'dirty');
    if (prev && prev.conflict !== true && conflict === true) {
      events.push({ type: 'conflict', repo, number: pr.number, title: pr.title, url: pr.html_url });
    }

    // 新评论（issue comments + review comments + reviews）
    const [issueComments, reviewComments, reviews] = await Promise.all([
      gh(`${base}/issues/${pr.number}/comments?per_page=30`).catch(() => []),
      gh(`${base}/pulls/${pr.number}/comments?per_page=30`).catch(() => []),
      gh(`${base}/pulls/${pr.number}/reviews?per_page=30`).catch(() => []),
    ]);

    const prevCommentCount = prev?.commentCount ?? 0;
    const prevReviewCount = prev?.reviewCount ?? 0;
    const commentCount = issueComments.length;
    const reviewCount = reviewComments.length + reviews.length;

    // 简化：评论数增长即视为有新评论（不逐条 diff，避免噪音）
    if (prev && commentCount > prevCommentCount) {
      const latest = issueComments[issueComments.length - 1];
      events.push({
        type: 'new_comment',
        repo,
        number: pr.number,
        title: pr.title,
        url: pr.html_url,
        commenter: latest?.user?.login,
        body: (latest?.body || '').slice(0, 200),
      });
    }
    if (prev && reviewCount > prevReviewCount) {
      events.push({
        type: 'new_review',
        repo,
        number: pr.number,
        title: pr.title,
        url: pr.html_url,
      });
    }

    // CI 状态变化（合并 checks + statuses，简化处理）
    const checks = await gh(`${base}/commits/${pr.head?.sha}/status`).catch(() => ({}));
    const checkState = checks.state || 'unknown'; // error/failure/pending/success
    if (prev && prev.ciState && prev.ciState !== checkState) {
      events.push({
        type: 'ci_change',
        repo,
        number: pr.number,
        title: pr.title,
        url: pr.html_url,
        from: prev.ciState,
        to: checkState,
      });
    }

    next.prs[prId] = {
      headSha: pr.head?.sha,
      conflict: conflict,
      commentCount,
      reviewCount,
      ciState: checkState,
    };
  }

  // 记录 open PR 集合（用于检测"新 PR"），并标记已完成基线初始化
  state.seen[repo] = { prs: next.prs, initialized: true };
  return events;
}

// ---------- 事件持久化 ----------
// 把事件追加到 events.jsonl（机器可读），并同步写入通知看板（人类可读）
function persistEvents(events) {
  if (events.length === 0) return;

  // 1) JSONL 追加
  const now = new Date().toISOString();
  for (const ev of events) {
    appendFileSync(EVENT_LOG_PATH, JSON.stringify({ ts: now, ...ev }) + '\n', 'utf8');
  }

  // 2) 通知看板：在标题后插入（最新在上），只留最近 N 条
  const board = readFileSync(NOTICE_BOARD_PATH, 'utf8');
  const heading = '# 通知看板（L1 共享层）';
  const items = events.map((ev) => {
    const t = new Date(now).toLocaleString('zh-CN', { hour12: false });
    return `- \`${t}\` 【${ev.type}】${ev.repo} #${ev.number} ${ev.title}${ev.url ? ' — ' + ev.url : ''}`;
  });

  const existing = board.split('\n').filter((l) => l.startsWith('- `'));
  const merged = [...items, ...existing].slice(0, MAX_BOARD_ITEMS);
  const newBoard = `${heading}\n\n> 发生了什么：跨场景公告 / 派单 / 回执。最新在上，每场景只在自己记忆里留 ≤5 条摘要。\n\n${merged.join('\n')}\n`;
  writeFileSync(NOTICE_BOARD_PATH, newBoard, 'utf8');
}

// ---------- 输出 ----------
function formatEvent(ev) {
  const lines = [`【${ev.type}】${ev.repo} #${ev.number} ${ev.title}`];
  if (ev.url) lines.push(`  URL: ${ev.url}`);
  if (ev.author) lines.push(`  作者: ${ev.author}`);
  if (ev.fromSha && ev.toSha) lines.push(`  新提交: ${ev.fromSha.slice(0, 7)} → ${ev.toSha.slice(0, 7)}`);
  if (ev.commenter) lines.push(`  评论者: ${ev.commenter}  ${ev.body || ''}`);
  if (ev.from && ev.to) lines.push(`  CI: ${ev.from} → ${ev.to}`);
  return lines.join('\n');
}

// ---------- 命令 ----------
const cmd = process.argv[2] || 'poll';

if (cmd === 'init') {
  if (existsSync(CONFIG_PATH)) {
    console.log('config.json 已存在，不覆盖。内容：');
    console.log(readFileSync(CONFIG_PATH, 'utf8'));
    process.exit(0);
  }
  const template = {
    token: 'ghp_xxxxxxxxxxxxxxxxxxxxxxxxxxxx', // GitHub Personal Access Token，需要 repo 作用域
    repos: ['OWNER/REPO'], // 关注哪些仓库，例如 ['mashanglinyu/luanyujia-workbench']
    commenterFilter: null, // 可选：只提醒特定人的评论，例如 'my-username'
    pollIntervalMinutes: 15, // watch 模式的轮询间隔（分钟）
  };
  saveConfig(template);
  console.log('已生成 config.json 模板，请填入 token 和 repos 后运行: node github-pr.mjs poll 或 node github-pr.mjs watch');
  process.exit(0);
}

if (cmd === 'list') {
  const cfg = loadConfig();
  const state = loadState();
  for (const repo of cfg.repos) {
    const prs = state.seen[repo]?.prs || {};
    console.log(`# ${repo}（跟踪 ${Object.keys(prs).length} 个 PR）`);
    for (const [num, p] of Object.entries(prs)) {
      console.log(`  #${num}  sha=${p.headSha?.slice(0, 7) ?? '?'}  ci=${p.ciState}  comments=${p.commentCount}`);
    }
  }
  process.exit(0);
}

if (cmd === 'poll' || cmd === 'poll-once') {
  const cfg = loadConfig();
  const state = loadState();
  if (!cfg.token || cfg.token.startsWith('ghp_xxx')) {
    console.error('config.json 里还没有有效的 GitHub token，请先填写。');
    process.exit(1);
  }
  let allEvents = [];
  let firstRun = false;
  for (const repo of cfg.repos) {
    try {
      if (!state.seen[repo]?.initialized) firstRun = true;
      const events = await pollRepo(cfg.token, repo, state);
      allEvents = allEvents.concat(events);
    } catch (e) {
      console.error(`轮询 ${repo} 失败: ${e.message}`);
    }
  }
  saveState(state);
  persistEvents(allEvents);

  if (firstRun) {
    console.log('✅ 首次运行：已建立基线（记录现有 open PR，不报事件）。下次起将增量报告新事件。');
  } else if (allEvents.length === 0) {
    console.log('✅ 无新事件。');
  } else {
    console.log(`发现 ${allEvents.length} 条新事件（已写入通知看板）：\n`);
    for (const ev of allEvents) {
      console.log(formatEvent(ev));
      console.log('');
    }
  }
  process.exit(0);
}

if (cmd === 'watch') {
  const cfg = loadConfig();
  const state = loadState();
  if (!cfg.token || cfg.token.startsWith('ghp_xxx')) {
    console.error('config.json 里还没有有效的 GitHub token，请先填写。');
    process.exit(1);
  }
  const intervalMs = (cfg.pollIntervalMinutes || 15) * 60 * 1000;
  const once = process.argv.includes('--once');

  async function tick() {
    let allEvents = [];
    let firstRun = false;
    for (const repo of cfg.repos) {
      try {
        if (!state.seen[repo]?.initialized) firstRun = true;
        const events = await pollRepo(cfg.token, repo, state);
        allEvents = allEvents.concat(events);
      } catch (e) {
        console.error(`[${new Date().toLocaleTimeString('zh-CN')}] 轮询 ${repo} 失败: ${e.message}`);
      }
    }
    saveState(state);
    persistEvents(allEvents);

    const ts = new Date().toLocaleTimeString('zh-CN', { hour12: false });
    if (firstRun) {
      console.log(`[${ts}] 已建立基线，开始持续盯梢（每 ${cfg.pollIntervalMinutes || 15} 分钟轮询一次）。`);
    } else if (allEvents.length === 0) {
      console.log(`[${ts}] 无新事件。`);
    } else {
      console.log(`[${ts}] 发现 ${allEvents.length} 条新事件，已写入通知看板：`);
      for (const ev of allEvents) {
        console.log(formatEvent(ev));
      }
    }
  }

  await tick();
  if (once) process.exit(0);

  console.log(`\n持续盯梢模式已启动，每 ${cfg.pollIntervalMinutes || 15} 分钟轮询一次，Ctrl+C 退出。`);
  setInterval(tick, intervalMs);
  // 保持进程存活
  setInterval(() => {}, 1 << 30);
}

if (cmd === 'selftest') {
  // 不依赖 GitHub token：用 mock fetcher 端到端验证"基线 / 增量"核心逻辑。
  // 场景：
  //   第 1 轮（首跑建基线）：有 PR #1，应产生 0 条事件（不报 new_pr）。
  //   第 2 轮：PR #1 有新增提交 + 新评论 + CI 变化；新增 PR #2；应产生 4 条事件。
  // 验证点：首跑不刷屏；增量能准确报出 new_commit / new_comment / ci_change / new_pr。
  const mockData = {
    pulls1: [
      { number: 1, title: 'feat: 首个PR', html_url: 'http://x/1', user: { login: 'alice' },
        head: { sha: 'aaaa111' }, mergeable: true, mergeable_state: 'clean' },
    ],
    pulls2: [
      { number: 2, title: 'fix: 新PR', html_url: 'http://x/2', user: { login: 'bob' },
        head: { sha: 'bbbb222' }, mergeable: true, mergeable_state: 'clean' },
      { number: 1, title: 'feat: 首个PR', html_url: 'http://x/1', user: { login: 'alice' },
        head: { sha: 'aaaa333' }, mergeable: true, mergeable_state: 'clean' }, // head.sha 变了 → new_commit
    ],
    issueComments1: [], issueComments2: [{ user: { login: 'alice' }, body: '请改一下' }],
    reviews1: [], reviews2: [],
    status1: { state: 'pending' }, status2: { state: 'failure' }, // CI 变化 → ci_change
  };

  function makeFetcher(round) {
    return async (url) => {
      if (url.includes('/pulls?')) return round === 1 ? mockData.pulls1 : mockData.pulls2;
      if (url.includes('/issues/')) return round === 1 ? mockData.issueComments1 : mockData.issueComments2;
      if (url.includes('/pulls/') && url.includes('/comments')) return round === 1 ? mockData.reviews1 : mockData.reviews2;
      if (url.includes('/reviews')) return round === 1 ? mockData.reviews1 : mockData.reviews2;
      if (url.includes('/status')) return round === 1 ? mockData.status1 : mockData.status2;
      return [];
    };
  }

  let passed = true;
  const state = { seen: {} };

  // 第 1 轮
  const ev1 = await pollRepo('mock-token', 'test/repo', state, makeFetcher(1));
  const r1ok = ev1.length === 0;
  console.log(`[第1轮] 首跑建基线，事件数 = ${ev1.length}（期望 0）→ ${r1ok ? '✅' : '❌'}`);
  if (!r1ok) passed = false;

  // 第 2 轮
  const ev2 = await pollRepo('mock-token', 'test/repo', state, makeFetcher(2));
  const types2 = ev2.map((e) => e.type).sort();
  const want2 = ['ci_change', 'new_comment', 'new_commit', 'new_pr'].sort();
  const r2ok = JSON.stringify(types2) === JSON.stringify(want2);
  console.log(`[第2轮] 增量事件类型 = ${JSON.stringify(types2)}`);
  console.log(`        期望类型 = ${JSON.stringify(want2)} → ${r2ok ? '✅' : '❌'}`);
  if (!r2ok) passed = false;

  console.log(passed ? '\n✅ 自检全部通过：核心逻辑（首跑不刷屏 + 增量准确报事件）正确。' : '\n❌ 自检失败，请检查 pollRepo 逻辑。');
  process.exit(passed ? 0 : 1);
}

console.error('未知命令。用法: node github-pr.mjs [init|poll|list|watch|selftest]');
process.exit(2);
