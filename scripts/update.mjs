// 每日更新脚本：拉取 GitHub 候选项目 -> 写入当日快照 -> 计算新增星标 -> 生成榜单数据
// 用法：node scripts/update.mjs
// 可选环境变量：GITHUB_TOKEN / GH_TOKEN（只读即可，能显著提高接口限额）
// 当天已抓取过的查询会缓存到 data/cache/<日期>/，重跑不会重复请求接口。

import { mkdir, readFile, writeFile, readdir, unlink, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CATEGORIES, RISING_QUERIES, OVERRIDES, EXCLUDE_NAME, EXCLUDE_TOPICS } from './categories.mjs';
import { ensureTranslations } from './translate.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_DIR = path.join(ROOT, 'data');
const SNAP_DIR = path.join(DATA_DIR, 'snapshots');
const OUT_FILE = path.join(DATA_DIR, 'leaderboard.js');
const TOKEN = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '';
const PER_PAGE = 100;
const KEEP_DAYS = 40;
const PER_CATEGORY_KEEP = 120;
const ACTIVE_DAYS = 90;
const MIN_SCORE = 3;

const log = (msg) => console.log(`[${new Date().toLocaleTimeString('zh-CN', { hour12: false })}] ${msg}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function bjDate(d = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(d);
}

function daysAgoIso(n) {
  return new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
}

function diffDays(a, b) {
  return Math.round((Date.UTC(...a.split('-').map(Number)) - Date.UTC(...b.split('-').map(Number))) / 86400000);
}

function validateQuery(q) {
  const ops = (q.match(/\b(OR|AND|NOT)\b/g) || []).length;
  if (q.length > 256) throw new Error(`查询条件过长（${q.length}）：${q}`);
  if (ops > 5) throw new Error(`逻辑运算符过多（${ops}）：${q}`);
}

async function fetchJSON(url) {
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'oss-leaderboard',
  };
  if (TOKEN) headers.Authorization = `Bearer ${TOKEN}`;

  for (let attempt = 0; attempt < 8; attempt++) {
    const res = await fetch(url, { headers });
    if (res.ok) return res.json();

    const reset = Number(res.headers.get('x-ratelimit-reset') || 0);
    const remaining = res.headers.get('x-ratelimit-remaining');
    if ((res.status === 403 || res.status === 429) && reset && remaining === '0') {
      const wait = Math.max(0, reset * 1000 - Date.now()) + 2000;
      log(`触发接口限额，等待 ${Math.ceil(wait / 1000)} 秒`);
      await sleep(wait);
      continue;
    }
    if (res.status === 403 || res.status === 429 || res.status >= 500) {
      log(`请求返回 ${res.status}，30 秒后重试`);
      await sleep(30000);
      continue;
    }
    const body = await res.text();
    throw new Error(`请求失败 ${res.status}：${url}\n${body.slice(0, 300)}`);
  }
  throw new Error(`重试次数用尽：${url}`);
}

// 当天缓存：同一条查询只请求一次。返回 [items, 是否命中缓存]
// 缓存放在项目目录之外（工作区 .workbuddy/cache 下），避免随站点一起上传
const CACHE_ROOT = path.join(ROOT, '..', '.workbuddy', 'cache', 'oss-leaderboard');
let cacheDir = '';
async function searchRepos(query) {
  validateQuery(query);
  const file = path.join(cacheDir, `${createHash('sha1').update(query).digest('hex').slice(0, 16)}.json`);
  if (existsSync(file)) return [JSON.parse(await readFile(file, 'utf8')), true];

  const url = `https://api.github.com/search/repositories?q=${encodeURIComponent(query)}&sort=stars&order=desc&per_page=${PER_PAGE}`;
  const data = await fetchJSON(url);
  const items = data.items || [];
  await writeFile(file, JSON.stringify(items));
  return [items, false];
}

// GitHub 搜索只支持文本词之间的 OR，不支持 qualifier 之间的 OR（如 topic:a OR topic:b）。
// 分类定义里的查询都用文本词，一条即可完成；若出现 qualifier 之间的 OR，则拆成多条单条件查询分别请求。
function expandQuery(base) {
  const parts = base.split(/\s+OR\s+/);
  const usesQualifierOr = parts.length > 1 && parts.every((p) => /(^|\s)topic:/.test(p));
  if (!usesQualifierOr) return [base];
  const stars = (base.match(/stars:>=\d+/) || [''])[0];
  const scope = (base.match(/in:[\w,]+/) || [''])[0];
  return parts
    .map((p) => p.replace(/stars:>=\d+/, '').replace(/in:[\w,]+/, '').trim())
    .map((p) => [p, scope, stars].filter(Boolean).join(' '));
}

function buildPool(items) {
  const pool = new Map();
  for (const item of items) {
    const key = item.full_name;
    let entry = pool.get(key);
    if (!entry) {
      entry = { item, from: new Set() };
      pool.set(key, entry);
    }
    entry.from.add(item.__source);
  }
  return pool;
}

function classify(item, from) {
  const key = item.full_name;
  if (Object.prototype.hasOwnProperty.call(OVERRIDES, key)) return OVERRIDES[key];

  const topics = Array.isArray(item.topics) ? item.topics : [];
  const text = `${item.name || ''} ${item.description || ''}`.toLowerCase();
  let best = null;
  let bestScore = 0;
  for (const c of CATEGORIES) {
    let score = 0;
    for (const t of topics) {
      if (c.core.includes(t)) score += 3;
      else if (c.soft.includes(t)) score += 1;
    }
    let keywordScore = 0;
    for (const k of c.keywords) if (text.includes(k)) keywordScore += 1;
    score += Math.min(keywordScore, 2);
    if (from.has(c.id)) score += 2;
    if (score > bestScore) {
      bestScore = score;
      best = c;
    }
  }
  return bestScore >= MIN_SCORE && best ? best.id : null;
}

function isExcluded(item) {
  if (item.archived || item.fork) return 'archived-or-fork';
  if (EXCLUDE_NAME.test(item.name || '')) return 'collection';
  const topics = Array.isArray(item.topics) ? item.topics : [];
  if (topics.some((t) => EXCLUDE_TOPICS.includes(t))) return 'collection';
  return null;
}

async function loadSnapshots() {
  if (!existsSync(SNAP_DIR)) return [];
  const files = (await readdir(SNAP_DIR)).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort();
  const out = [];
  for (const f of files) {
    try {
      out.push({ date: f.slice(0, 10), stars: JSON.parse(await readFile(path.join(SNAP_DIR, f), 'utf8')) });
    } catch (e) {
      log(`跳过损坏的快照 ${f}：${e.message}`);
    }
  }
  return out;
}

async function pruneOld(today) {
  if (existsSync(SNAP_DIR)) {
    for (const f of await readdir(SNAP_DIR)) {
      if (/^\d{4}-\d{2}-\d{2}\.json$/.test(f) && diffDays(today, f.slice(0, 10)) > KEEP_DAYS) {
        await unlink(path.join(SNAP_DIR, f));
        log(`已清理过期快照 ${f}`);
      }
    }
  }
  const cacheRoot = CACHE_ROOT;
  if (existsSync(cacheRoot)) {
    for (const d of await readdir(cacheRoot)) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(d) && diffDays(today, d) > 2) await rm(path.join(cacheRoot, d), { recursive: true, force: true });
    }
  }
}

// 以最接近 N 天前的快照为基准，按已有天数折算到 N 天
function growth(snapshotList, today, fullName, stars, n) {
  let base = null;
  for (const s of snapshotList) {
    const age = diffDays(today, s.date);
    if (age >= n && Object.prototype.hasOwnProperty.call(s.stars, fullName)) {
      if (!base || age < diffDays(today, base.date)) base = s;
    }
  }
  if (!base) return null;
  const age = diffDays(today, base.date);
  if (age <= 0) return null;
  return Math.max(0, Math.round(((stars - base.stars[fullName]) * n) / age));
}

function toRecord(item, catId, snapshots, today) {
  const fullName = item.full_name;
  const stars = item.stargazers_count || 0;
  const created = item.created_at ? item.created_at.slice(0, 10) : '';
  return {
    id: fullName,
    owner: fullName.split('/')[0],
    desc: (item.description || '').replace(/[\r\n]+/g, ' ').slice(0, 400),
    cat: catId,
    lang: item.language || '',
    license: item.license?.spdx_id && item.license.spdx_id !== 'NOASSERTION' ? item.license.spdx_id : '',
    stars,
    pushed: item.pushed_at ? item.pushed_at.slice(0, 10) : '',
    isNew: created ? diffDays(today, created) <= 180 : false,
    d1: growth(snapshots, today, fullName, stars, 1),
    d7: growth(snapshots, today, fullName, stars, 7),
    d30: growth(snapshots, today, fullName, stars, 30),
  };
}

async function main() {
  const started = Date.now();
  const today = bjDate();
  const activeSince = daysAgoIso(ACTIVE_DAYS);
  cacheDir = path.join(CACHE_ROOT, today);
  await mkdir(SNAP_DIR, { recursive: true });
  await mkdir(cacheDir, { recursive: true });

  let requests = 0;
  let cached = 0;
  const collected = [];

  log(`开始拉取数据（${today}）${TOKEN ? '，已使用 GitHub Token' : '，未配置 GitHub Token，使用匿名限额'}`);
  const runQuery = async (query, source) => {
    const [items, fromCache] = await searchRepos(query);
    if (fromCache) cached++;
    else requests++;
    for (const it of items) it.__source = source;
    collected.push(...items);
    return items.length;
  };

  for (const c of CATEGORIES) {
    let got = 0;
    for (const base of c.queries) {
      for (const part of expandQuery(base)) got += await runQuery(`${part} pushed:>${activeSince}`, c.id);
    }
    log(`${c.name}｜返回 ${got} 个｜${c.queries.length} 组查询`);
  }
  for (const base of RISING_QUERIES) {
    const query = base.replace('{180}', daysAgoIso(180)).replace('{120}', daysAgoIso(120));
    const n = await runQuery(query, 'rising');
    log(`新秀发现｜${n} 个｜${query}`);
  }

  const pool = buildPool(collected);
  log(`本次请求 ${requests} 次、命中缓存 ${cached} 次，候选池 ${pool.size} 个项目`);

  const excluded = { 'archived-or-fork': 0, collection: 0, unclassified: 0 };
  const records = [];
  for (const { item, from } of pool.values()) {
    const reason = isExcluded(item);
    if (reason) {
      excluded[reason]++;
      continue;
    }
    const catId = classify(item, from);
    if (!catId) {
      excluded.unclassified++;
      continue;
    }
    records.push({ raw: item, cat: catId });
  }

  // 写入当日快照（仅保存星标数，用于计算日增量）
  const snapshot = {};
  for (const r of records) snapshot[r.raw.full_name] = r.raw.stargazers_count || 0;
  await writeFile(path.join(SNAP_DIR, `${today}.json`), JSON.stringify(snapshot));
  log(`已写入快照 ${today}.json（${Object.keys(snapshot).length} 条）`);

  const snapshots = await loadSnapshots();
  const withGrowth = records.map((r) => toRecord(r.raw, r.cat, snapshots, today));

  // 每个分类保留：按总星标前 N + 按 7 日新增前 N
  const keep = new Map();
  for (const c of CATEGORIES) {
    const inCat = withGrowth.filter((r) => r.cat === c.id);
    const byStars = [...inCat].sort((a, b) => b.stars - a.stars).slice(0, PER_CATEGORY_KEEP);
    const byGrowth = [...inCat].sort((a, b) => (b.d7 ?? -1) - (a.d7 ?? -1)).slice(0, PER_CATEGORY_KEEP);
    for (const r of [...byStars, ...byGrowth]) keep.set(r.id, r);
  }

  const items = [...keep.values()];

  // 描述中文化：命中 data/translations.json 的直接复用，只翻译新增或变更的描述
  try {
    await ensureTranslations(items);
  } catch (e) {
    log(`描述翻译失败，保留英文原文：${e.message}`);
  }

  const payload = {
    generatedAt: new Date().toISOString(),
    date: today,
    historyDays: snapshots.length ? diffDays(today, snapshots[0].date) : 0,
    source: 'GitHub',
    categories: CATEGORIES.map(({ id, name, en, desc }) => ({ id, name, en, desc })),
    stats: { requests, pool: pool.size, listed: items.length, excluded },
    items,
  };
  await writeFile(OUT_FILE, `window.LEADERBOARD_DATA = ${JSON.stringify(payload)};\n`);
  log(`已生成 ${path.relative(ROOT, OUT_FILE)}，收录 ${items.length} 个项目，耗时 ${Math.round((Date.now() - started) / 1000)} 秒`);
  await pruneOld(today);
}

main().catch((err) => {
  console.error(`更新失败：${err.message}`);
  process.exit(1);
});
