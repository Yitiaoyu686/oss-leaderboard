// 描述中文化：把 GitHub 英文描述翻译成中文，结果持久化到 data/translations.json
// 用法：
//   node scripts/translate.mjs            补齐 data/leaderboard.js 里缺失的中文描述
//   node scripts/translate.mjs --rebuild  清空词典，全部重新翻译
//   import { ensureTranslations } from './translate.mjs'   供 update.mjs 调用
//
// 翻译源：有道词典句子接口（免费、无需密钥）。一次最多 8 条，按行编号送入，
// 返回行数或编号对不上时退回逐条翻译，保证不会错位。

import { readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_FILE = path.join(ROOT, 'data', 'leaderboard.js');
const DICT_FILE = path.join(ROOT, 'data', 'translations.json');

const BATCH = 8;
const CONCURRENCY = 3;
const GAP_MS = 250;
const MAX_LEN = 500;

const log = (msg) => console.log(`[${new Date().toLocaleTimeString('zh-CN', { hour12: false })}] ${msg}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hasCJK = (s) => /[\u4e00-\u9fff]/.test(s || '');

// 机器翻译常把专有名词改成小写（api、llm、web）。这里按原文出现过的写法还原。
const TECH_TERMS = [
  'API', 'APIs', 'LLM', 'LLMs', 'VLM', 'VLMs', 'AI', 'AGI', 'CLI', 'SDK', 'UI', 'UX', 'GUI', 'IDE',
  'HTTP', 'HTTPS', 'REST', 'GraphQL', 'gRPC', 'RPC', 'JSON', 'YAML', 'TOML', 'XML', 'CSV', 'SQL', 'NoSQL',
  'GPU', 'CPU', 'TPU', 'NPU', 'RAM', 'SSD', 'OS', 'IoT', 'SaaS', 'PaaS', 'IaC', 'CI', 'CD', 'DevOps',
  'Web', 'WebAssembly', 'WASM', 'PWA', 'SPA', 'SSR', 'SSG', 'CSR', 'DOM', 'CSS', 'HTML', 'SVG', 'Canvas',
  'iOS', 'macOS', 'Windows', 'Linux', 'Android', 'Unix', 'WSL',
  'GitHub', 'GitLab', 'Gitee', 'Git', 'Docker', 'Kubernetes', 'K8s', 'Helm', 'Terraform', 'Ansible',
  'React', 'Vue', 'Svelte', 'Angular', 'Next.js', 'Nuxt', 'Vite', 'Webpack', 'Rollup', 'Tailwind',
  'Node.js', 'Deno', 'Bun', 'TypeScript', 'JavaScript', 'Python', 'Rust', 'Golang', 'Java', 'Kotlin',
  'Swift', 'Ruby', 'PHP', 'Perl', 'Lua', 'Zig', 'C++', 'C#', 'PostgreSQL', 'Postgres', 'MySQL', 'SQLite',
  'Redis', 'MongoDB', 'Kafka', 'ClickHouse', 'DuckDB', 'Elasticsearch', 'Spark', 'Flink', 'Hadoop',
  'PyTorch', 'TensorFlow', 'JAX', 'ONNX', 'CUDA', 'Transformer', 'Transformers', 'Diffusion', 'RAG',
  'Agent', 'Agents', 'MCP', 'OpenAI', 'Anthropic', 'Claude', 'GPT', 'ChatGPT', 'Gemini', 'Llama', 'Qwen',
  'DeepSeek', 'Mistral', 'Ollama', 'vLLM', 'LangChain', 'Hugging Face', 'Markdown', 'PDF', 'OCR', 'TTS',
  'ASR', 'VS Code', 'VSCode', 'Neovim', 'Vim', 'Emacs', 'JetBrains', 'Home Assistant', 'Raspberry Pi',
  'Firebase', 'Supabase', 'AWS', 'Azure', 'GCP', 'Cloudflare', 'Vercel', 'Netlify', 'Heroku',
  'Prometheus', 'Grafana', 'OpenTelemetry', 'Nginx', 'Caddy', 'Apache', 'RabbitMQ', 'TLS', 'VPN',
  'MoE', 'NVMe', 'BIM', 'AECO', 'SDD', 'MIT', 'Apache-2.0', 'GPL',
];

// 常见误译：只在原文出现对应英文词时才替换，避免误伤正常中文
const MISFIX = [
  { need: /transformer/i, from: /变形金刚|变压器/g, to: 'Transformer' },
  { need: /\bagents?\b/i, from: /代理/g, to: '智能体' },
  { need: /\btokens?\b/i, from: /代币/g, to: 'Token' },
  { need: /\bprompt/i, from: /提示符/g, to: '提示词' },
  { need: /\bembedding/i, from: /嵌入件|嵌入式/g, to: '向量嵌入' },
  { need: /\binference\b/i, from: /推论/g, to: '推理' },
  { need: /\bguardrails?\b/i, from: /栏杆/g, to: '护栏' },
  { need: /\bllm|\blarge language model|\bmodel/i, from: /法学硕士|法律硕士/g, to: 'LLM' },
  { need: /\bmodels?\b/i, from: /型号/g, to: '模型' },
  { need: /\btrain/i, from: /培训/g, to: '训练' },
  { need: /\bcompliance\b/i, from: /遵从性/g, to: '合规' },
  { need: /\bharness\b/i, from: /线束/g, to: 'Harness' },
  { need: /playwright/i, from: /剧作家/g, to: 'Playwright' },
];

function buildTermFixer(original) {
  const fixes = [];
  for (const term of TECH_TERMS) {
    if (!original.includes(term)) continue;
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // 同时还原单复数两种写法（原文 LLMs，译文可能写成 llm）
    fixes.push({ re: new RegExp(`(?<![A-Za-z0-9])${escaped}(?![A-Za-z0-9])`, 'gi'), to: term });
    if (/s$/.test(term)) {
      const singular = term.slice(0, -1);
      fixes.push({ re: new RegExp(`(?<![A-Za-z0-9])${singular.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![A-Za-z0-9])`, 'gi'), to: singular });
    }
  }
  const misfix = MISFIX.filter((m) => m.need.test(original));
  return (text) => {
    let out = text;
    for (const f of fixes) out = out.replace(f.re, f.to);
    for (const m of misfix) out = out.replace(m.from, m.to);
    return out;
  };
}

// 中英混排时补空格，让版面更整齐
function tidy(text) {
  return text
    .replace(/\s+/g, ' ')
    // 机器翻译常把 C/C++、A/B 拆开
    .replace(/([A-Za-z0-9])\s*\/\s*([A-Za-z0-9+])/g, '$1/$2')
    .replace(/([\u4e00-\u9fff])([A-Za-z0-9+#%])/g, '$1 $2')
    .replace(/([A-Za-z0-9+#%])([\u4e00-\u9fff])/g, '$1 $2')
    .replace(/([\u4e00-\u9fff])\s+([，。、；：！？）】」』])/g, '$1$2')
    .replace(/([（【「『])\s+([\u4e00-\u9fff])/g, '$1$2')
    .replace(/\s+([，。、；：！？])/g, '$1')
    .replace(/([\u4e00-\u9fff])\s*，\s*([\u4e00-\u9fff])/g, '$1$2')
    .replace(/，\s*$/, '')
    .trim();
}

async function callYoudao(text, attempt = 0) {
  const url = `https://dict.youdao.com/jsonapi_s?q=${encodeURIComponent(text)}&doctype=json&jsonversion=4`;
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        Referer: 'https://dict.youdao.com/',
        Accept: 'application/json, text/plain, */*',
      },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const j = await res.json();
    return (j.fanyi && j.fanyi.tran) || '';
  } catch (e) {
    if (attempt >= 4) throw e;
    await sleep(1500 * (attempt + 1));
    return callYoudao(text, attempt + 1);
  }
}

// 机器翻译会把品牌名和易误译的技术词翻掉（Playwright→剧作家、harness→线束、dotfiles→。文件）。
// 翻译前换成占位符，翻译后还原；占位符丢失则放弃保护、重新翻译。
const PROTECT_WORDS = [
  // 常用开源品牌与产品
  'Playwright', 'Puppeteer', 'Selenium', 'Cypress', 'Vitest', 'Jest', 'Mocha', 'ESLint', 'Prettier',
  'Webpack', 'Vite', 'Rollup', 'Parcel', 'esbuild', 'SWC', 'Babel', 'Turbo', 'Turborepo', 'Nx',
  'Storybook', 'Figma', 'Tailwind', 'Bootstrap', 'Sass', 'Less', 'PostCSS', 'Svelte', 'Solid', 'Qwik',
  'Astro', 'Remix', 'Gatsby', 'Nuxt', 'Next.js', 'Electron', 'Tauri', 'Flutter', 'Ionic', 'Capacitor',
  'Expo', 'React Native', 'SwiftUI', 'Jetpack Compose', 'Electron', 'Wails', 'Tauri',
  'Kubernetes', 'Docker', 'Podman', 'containerd', 'Helm', 'Argo', 'ArgoCD', 'Terraform', 'Pulumi',
  'Ansible', 'Chef', 'Puppet', 'Vagrant', 'Packer', 'Consul', 'Vault', 'Nomad', 'Traefik', 'Envoy',
  'Istio', 'Linkerd', 'Cilium', 'Calico', 'Flannel', 'Prometheus', 'Grafana', 'Loki', 'Jaeger',
  'Zipkin', 'OpenTelemetry', 'Datadog', 'New Relic', 'Sentry', 'Elastic', 'Logstash', 'Kibana',
  'Beats', 'Fluentd', 'Vector', 'Nginx', 'Caddy', 'HAProxy', 'Traefik', 'Squid', 'Varnish',
  'PostgreSQL', 'Postgres', 'MySQL', 'MariaDB', 'SQLite', 'Oracle', 'SQL Server', 'MongoDB', 'CouchDB',
  'Redis', 'Memcached', 'Valkey', 'Dragonfly', 'ClickHouse', 'DuckDB', 'Snowflake', 'BigQuery',
  'Databricks', 'Apache Spark', 'Spark', 'Flink', 'Kafka', 'Pulsar', 'RabbitMQ', 'RocketMQ', 'NATS',
  'ZeroMQ', 'ActiveMQ', 'Hadoop', 'Hive', 'Presto', 'Trino', 'Airflow', 'Dagster', 'Prefect',
  'dbt', 'Superset', 'Metabase', 'Redash', 'Grafana', 'Supabase', 'Firebase', 'Appwrite', 'PocketBase',
  'Directus', 'Strapi', 'Payload', 'Prisma', 'Drizzle', 'TypeORM', 'Sequelize', 'Hibernate', 'MyBatis',
  'Rails', 'Django', 'Flask', 'FastAPI', 'Spring', 'Spring Boot', 'Laravel', 'Symfony', 'Express',
  'Koa', 'NestJS', 'Hapi', 'Gin', 'Echo', 'Fiber', 'Chi', 'Actix', 'Axum', 'Rocket', 'Tonic',
  'Phoenix', 'Elixir', 'Erlang', 'Haskell', 'OCaml', 'Scala', 'Clojure', 'Elm', 'ReScript', 'Zig',
  'Nim', 'Crystal', 'Julia', 'Lua', 'Perl', 'Raku', 'Fortran', 'COBOL', 'Pascal', 'Delphi',
  'Hugging Face', 'Transformers', 'Diffusers', 'Datasets', 'Accelerate', 'PEFT', 'TRL', 'Gradio',
  'LangChain', 'LlamaIndex', 'Haystack', 'Semantic Kernel', 'AutoGen', 'CrewAI', 'LangGraph', 'DSPy',
  'Ollama', 'vLLM', 'SGLang', 'llama.cpp', 'llama-cpp', 'GGML', 'GGUF', 'MLX', 'TensorRT', 'ONNX',
  'OpenVINO', 'Triton', 'Ray', 'DeepSpeed', 'Megatron', 'FSDP', 'DeepMind', 'OpenAI', 'Anthropic',
  'Claude', 'ChatGPT', 'Gemini', 'Copilot', 'Cursor', 'Windsurf', 'Cline', 'Roo', 'Aider', 'Continue',
  'Devin', 'SWE-agent', 'OpenHands', 'SWE-bench', 'MCP', 'A2A', 'LangSmith', 'Weights & Biases',
  'ComfyUI', 'Stable Diffusion', 'Midjourney', 'Whisper', 'Kokoro', 'Bark', 'Coqui', 'Chatterbox',
  'YOLOv8', 'YOLO', 'SAM', 'CLIP', 'DINO', 'ViT', 'ResNet', 'BERT', 'GPT', 'T5', 'Llama', 'Qwen',
  'DeepSeek', 'Mistral', 'Mixtral', 'Gemma', 'Phi', 'Kimi', 'GLM', 'MiniMax', 'Yi', 'Baichuan',
  'InternLM', 'ChatGLM', 'RWKV', 'Mamba', 'Jamba', 'Command', 'Titan', 'Nova', 'Falcon',
  'Obsidian', 'Logseq', 'Notion', 'Joplin', 'Anytype', 'Affine', 'SiYuan', 'AppFlowy', 'Outline',
  'Immich', 'PhotoPrism', 'Nextcloud', 'ownCloud', 'Seafile', 'Syncthing', 'Resilio', 'rclone',
  'Jellyfin', 'Plex', 'Emby', 'Kodi', 'Home Assistant', 'Homebridge', 'ESPHome', 'Tasmota',
  'Zigbee2MQTT', 'Node-RED', 'n8n', 'Activepieces', 'Windmill', 'Temporal', 'Airplane', 'Retool',
  'Metabase', 'Grafana', 'Uptime Kuma', 'Healthchecks', 'Gatus', 'Netdata', 'Zabbix', 'Nagios',
  'Authentik', 'Keycloak', 'Authelia', 'Pocket ID', 'Tailscale', 'Headscale', 'WireGuard', 'OpenVPN',
  'Cloudflare', 'Traefik', 'Caddy', 'Auth0', 'Clerk', 'Supabase', 'Kinde', 'WorkOS',
  // 易被误译的词（保留英文更自然，译错反而难认）
  'harness', 'Harness', 'dotfiles', 'playbook', 'playbooks', 'toolkit', 'toolchain', 'boilerplate',
  'scaffold', 'scaffolding', 'middleware', 'runtime', 'runtimes', 'orchestrator', 'sidecar',
  'agent', 'agents', 'subagent', 'subagents', 'skill', 'skills', 'prompt', 'prompts',
  'token', 'tokens', 'embedding', 'embeddings', 'rerank', 'reranking', 'agentic',
  'transformer', 'transformers', 'sandbox', 'sandboxed', 'playbook', 'payload', 'payloads',
  'failover', 'sharding', 'snapshot', 'snapshots', 'webhook', 'webhooks', 'cron',
  'pentest', 'exploit', 'CTF', 'RBAC', 'SSO', 'OAuth', 'OIDC', 'JWT', 'CORS', 'CSRF', 'XSS',
];

// 长词优先匹配，避免 "agent" 抢先命中 "agents"
const PROTECT_SORTED = [...new Set(PROTECT_WORDS)].sort((a, b) => b.length - a.length);
const tokenOf = (i) => `KEEP${i}END`;
const tokenRe = (i) => new RegExp(`K\\s*E\\s*E\\s*P\\s*${i}\\s*E\\s*N\\s*D`, 'gi');

function maskBrands(src) {
  const tokens = [];
  let text = src;
  for (const word of PROTECT_SORTED) {
    if (!text.includes(word)) continue;
    const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`(?<![A-Za-z0-9])${escaped}(?![A-Za-z0-9])`, 'g');
    text = text.replace(re, () => {
      const t = tokenOf(tokens.length);
      tokens.push(word);
      return t;
    });
  }
  return { text, tokens };
}

function unmaskBrands(text, tokens) {
  let out = text;
  tokens.forEach((word, i) => {
    // 机器翻译偶尔会在占位符里插空格或改大小写
    out = out.replace(tokenRe(i), word);
  });
  return out;
}

const allTokensIntact = (text, tokens) => tokens.every((_, i) => tokenRe(i).test(text));

// 占位符被翻丢时的兜底：把已知误译改回原词
const MISTRANSLATION = [
  [/线束/g, 'Harness'],
  [/剧作家/g, 'Playwright'],
  [/变形金刚|变压器/g, 'Transformer'],
  [/浏览器用途|浏览器使用/g, 'Browser Use'],
  [/代币/g, 'Token'],
  [/提示符/g, 'Prompt'],
  [/。文件/g, ' dotfiles'],
  [/点文件/g, 'dotfiles'],
  [/法学硕士|法律硕士/g, 'LLM'],
  [/型号/g, '模型'],
  [/培训/g, '训练'],
  [/遵从性/g, '合规'],
];

// 纯产品名类短描述（Visual Studio Code、Apache Hadoop、EDK II）翻译后反而更难认，
// 这类直接保留原文。
const STOPWORDS = /\b(a|an|the|for|with|and|or|is|are|to|of|in|on|that|this|your|you|from|by|as|at|it|its|be|can|will|using|use|build|make|simple|fast|open|source|tool|tools|framework|library|server|client|app|application|platform|system|engine|manager|plugin|extension|editor|runner|kit|suite|collection|list|set|support|supports|based|written|built|modern|lightweight|powerful|easy|free|self-hosted|run|runs|local|locally|distributed|personal|my|perfect|delightful|zero|any|every|all|more|most|new|best|high|low|auto|automated|automation|terminal|web|api|json|sql|ide|cli|ui|ai|llm)\b/i;

function keepOriginal(src) {
  const s = oneLine(src);
  const words = s.split(/\s+/).filter(Boolean);
  if (words.length > 5) return false;
  if (STOPWORDS.test(s)) return false;
  // 含有常见英文单词说明是句子，不是纯名字
  return true;
}

const stripNo = (line) => line.replace(/^\s*\[?\d{1,3}\]?\s*[.、．|)]?\s*/, '').trim();
const oneLine = (s) => s.replace(/[\r\n]+/g, ' ').trim();

// 短句（尤其像词典词条的）接口不返回译文，加个前缀就能正常翻译
async function translateOne(text) {
  const src = oneLine(text);
  const { text: masked, tokens } = maskBrands(src);

  let out = await callYoudao(masked);
  if (!out.trim()) {
    out = await callYoudao(`Project description: ${masked}`);
    out = out.replace(/^\s*项目(描述|说明|介绍)\s*[：:]\s*/, '');
  }
  if (!out.trim()) {
    out = await callYoudao(`This project is ${masked}`);
    out = out.replace(/^\s*(这个|该|本)项目是\s*/, '');
  }

  // 占位符被翻丢了就放弃保护，翻译原文，再把已知误译改回来
  if (tokens.length && out.trim() && !allTokensIntact(out, tokens)) {
    const plain = await callYoudao(src);
    if (plain.trim()) {
      let fixed = oneLine(plain);
      for (const [re, to] of MISTRANSLATION) fixed = fixed.replace(re, to);
      return fixed;
    }
  }
  return oneLine(unmaskBrands(out, tokens));
}

async function translateBatch(list) {
  const maskedList = list.map((d) => maskBrands(oneLine(d)));
  const numbered = maskedList.map((m, i) => `${i + 1}. ${m.text}`).join('\n');
  const raw = await callYoudao(numbered);
  const lines = raw.split('\n').map((l) => l.trim()).filter(Boolean);
  const ok = lines.length === list.length && lines.every((l, i) => new RegExp(`^\\[?${i + 1}\\]?[.、．|)]`).test(l));
  if (ok) {
    const cleaned = lines.map(stripNo);
    const usable = cleaned.every((c, i) => c && c !== maskedList[i].text &&
      allTokensIntact(c, maskedList[i].tokens));
    if (usable) return cleaned.map((c, i) => unmaskBrands(c, maskedList[i].tokens));
  }

  // 对不上就逐条翻译，宁可慢一点也不让描述错位
  const out = [];
  for (const d of list) {
    try {
      out.push(await translateOne(d));
    } catch (e) {
      out.push('');
    }
    await sleep(GAP_MS);
  }
  return out;
}
export async function loadDict() {
  if (!existsSync(DICT_FILE)) return {};
  try {
    return JSON.parse(await readFile(DICT_FILE, 'utf8'));
  } catch (e) {
    log(`翻译词典损坏，将重建：${e.message}`);
    return {};
  }
}

async function saveDict(dict) {
  await writeFile(DICT_FILE, JSON.stringify(dict) + '\n');
}

// 为一批记录补齐中文描述。list 里的元素需要有 desc 字段，结果写入 descZh。
export async function ensureTranslations(list, { quiet = false, rebuild = false } = {}) {
  let dict = rebuild ? {} : await loadDict();
  const todo = [];
  const seen = new Set();
  for (const it of list) {
    const src = oneLine(it.desc || '');
    if (!src || hasCJK(src) || dict[src] || seen.has(src) || keepOriginal(src)) continue;
    seen.add(src);
    todo.push(src.slice(0, MAX_LEN));
  }

  if (!todo.length) {
    if (!quiet) log(`描述翻译：全部命中词典（${Object.keys(dict).length} 条）`);
  } else {
    if (!quiet) log(`描述翻译：待翻译 ${todo.length} 条，词典已有 ${Object.keys(dict).length} 条`);
    const batches = [];
    for (let i = 0; i < todo.length; i += BATCH) batches.push(todo.slice(i, i + BATCH));

    let done = 0;
    let failed = 0;
    let cursor = 0;
    const worker = async () => {
      while (cursor < batches.length) {
        const batch = batches[cursor++];
        try {
          const res = await translateBatch(batch);
          batch.forEach((src, i) => {
            const zh = (res[i] || '').trim();
            if (zh && zh !== src) dict[src] = tidy(buildTermFixer(src)(zh));
          });
        } catch (e) {
          failed += batch.length;
          if (!quiet) log(`一批翻译失败：${e.message}`);
        }
        done += batch.length;
        if (!quiet && done % 200 < BATCH) {
          log(`描述翻译进度 ${done}/${todo.length}，词典 ${Object.keys(dict).length} 条`);
          await saveDict(dict);
        }
        await sleep(GAP_MS);
      }
    };
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));
    await saveDict(dict);
    if (!quiet) log(`描述翻译完成：成功 ${todo.length - failed} 条，失败 ${failed} 条，词典共 ${Object.keys(dict).length} 条`);
  }

  for (const it of list) {
    const src = oneLine(it.desc || '');
    it.descZh = hasCJK(src) || keepOriginal(src) ? src : dict[src] || src;
  }
  return { total: Object.keys(dict).length, translated: todo.length };
}

// 机器译文常见毛病：丢内容、编号串味、专有名词被拆开。命中就重译。
function suspicious(src, zh) {
  if (!zh) return true;
  const s = oneLine(src);
  if (zh === s) return true;
  if (/^[+，、。；：]/.test(zh)) return true;               // 开头被吃掉一截
  if (/^[A-Za-z0-9+#.\s]{0,4}$/.test(zh)) return true;      // 只剩零碎符号
  if (/[A-Za-z]\s\/\s[A-Za-z]/.test(zh)) return true;       // C/ C++ 这类被拆开
  const en = (s.match(/[A-Za-z]/g) || []).length;
  const zhChars = (zh.match(/[\u4e00-\u9fff]/g) || []).length;
  if (en > 20 && zhChars < en * 0.18) return true;          // 几乎没翻译
  if (s.length > 60 && zh.length < s.length * 0.3) return true; // 内容明显丢失
  return false;
}

// 单独运行：只补齐现有 data/leaderboard.js 的中文描述，不重新抓取 GitHub
async function patchExisting() {
  const rebuild = process.argv.includes('--rebuild');
  const src = await readFile(OUT_FILE, 'utf8');
  const start = src.indexOf('=');
  const end = src.lastIndexOf(';');
  const data = JSON.parse(src.slice(start + 1, end));
  const { total } = await ensureTranslations(data.items, { rebuild });

  // 复查：命中可疑规则的译文逐条重译
  const dict = await loadDict();
  const bad = [];
  const seen = new Set();
  for (const it of data.items) {
    const s = oneLine(it.desc || '');
    if (!s || hasCJK(s) || seen.has(s) || keepOriginal(s)) continue;
    seen.add(s);
    if (suspicious(s, dict[s])) bad.push(s);
  }
  if (bad.length) {
    log(`质量复查：${bad.length} 条译文可疑，逐条重译`);
    let fixed = 0;
    for (const s of bad) {
      try {
        const zh = tidy(buildTermFixer(s)(await translateOne(s)));
        if (zh && zh !== s) {
          dict[s] = zh;
          fixed++;
        }
      } catch (e) {
        // 保持原译文
      }
      await sleep(GAP_MS);
    }
    await saveDict(dict);
    log(`质量复查完成：重译 ${fixed} 条`);
  }

  // 统一再过一遍格式修正，修复历史遗留的空格与术语写法
  let renormalized = 0;
  for (const [s, z] of Object.entries(dict)) {
    const next = tidy(buildTermFixer(s)(z));
    if (next && next !== z) {
      dict[s] = next;
      renormalized++;
    }
  }
  if (renormalized) {
    await saveDict(dict);
    log(`格式规整：修正 ${renormalized} 条译文`);
  }

  for (const it of data.items) {
    const s = oneLine(it.desc || '');
    // 纯产品名、中英混排的描述保留原文，其余用译文
    it.descZh = hasCJK(s) || keepOriginal(s) ? s : dict[s] || s;
  }

  const missing = data.items.filter((it) => !it.descZh).length;
  await writeFile(OUT_FILE, `window.LEADERBOARD_DATA = ${JSON.stringify(data)};\n`);
  log(`已写回 ${path.relative(ROOT, OUT_FILE)}：收录 ${data.items.length} 个项目，词典 ${Object.keys(dict).length} 条，未翻译 ${missing} 条`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  patchExisting().catch((err) => {
    console.error(`翻译失败：${err.message}`);
    process.exit(1);
  });
}
