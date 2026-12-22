# 开源科技榜

每日更新的科技类开源项目榜单，覆盖 13 个技术方向，默认按近 7 日新增星标排序。

- 数据来源：GitHub 公开搜索接口
- 更新方式：GitHub Actions 每天北京时间 03:00 自动抓取、生成并部署
- 页面托管：GitHub Pages

## 目录结构

| 路径 | 说明 |
|------|------|
| `index.html` / `styles.css` / `app.js` | 页面 |
| `data/leaderboard.js` | 榜单数据（每天自动更新） |
| `data/snapshots/` | 每日星标快照，用于计算新增星标 |
| `data/translations.json` | 中文描述译文缓存 |
| `scripts/update.mjs` | 抓取数据、计算排名、生成榜单 |
| `scripts/categories.mjs` | 分类定义与归类规则 |
| `scripts/translate.mjs` | 描述中文化 |
| `.github/workflows/update.yml` | 每日更新与部署工作流 |

## 排名规则

- 每个项目只归入一个主分类
- 默认按近 7 日新增星标排序，可切换总星标、24 小时、30 日
- 排除已归档项目、fork 仓库、近 90 天无更新的项目，以及 awesome 清单、教程、面试题库等合集型仓库
- 新秀榜收录创建不足 180 天的项目
