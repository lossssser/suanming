# suanming

一个六爻基础排盘工具，包含网页版、Python 命令行版，以及 Cloudflare Worker AI 解读接口。

## 网页版

公开访问地址：

```text
https://lossssser.github.io/suanming/
```

网页版的“铜钱起卦”会为每一爻模拟三枚铜钱：

- 正面记 3
- 背面记 2
- 三枚相加得到 `6`、`7`、`8`、`9`

四种爻的概率为：

- 老阴 `6`：`1/8`
- 少阳 `7`：`3/8`
- 少阴 `8`：`3/8`
- 老阳 `9`：`1/8`

## GitHub Pages

第一次发布需要到 GitHub 仓库的 `Settings` -> `Pages` 设置：

- Source: `Deploy from a branch`
- Branch: `gh-pages`
- Folder: `/ (root)`

保存后等待 1-3 分钟即可访问。

## Cloudflare Worker

本项目采用路线 1：

```text
shxgjqaq.com -> Cloudflare Pages 静态网页
api.shxgjqaq.com -> Cloudflare Worker AI/API 后端
```

网页里的“AI断卦”会请求独立 Worker：

```text
https://api.shxgjqaq.com
```

`worker.js` 是 Cloudflare Worker 代码。它可以按前端选择调用 DeepSeek 或 OpenAI，并返回断卦文字。

在 Cloudflare Worker 的 `Settings` -> `Variables` 中添加：

- Secret: `DEEPSEEK_API_KEY`
- Secret: `OPENAI_API_KEY`
- Variable（可选）: `DEEPSEEK_MODEL`
- Variable（可选）: `OPENAI_MODEL`
- Variable（可选）: `AI_PROVIDER`

默认配置：

```text
AI_PROVIDER = deepseek
DEEPSEEK_MODEL = deepseek-chat
OPENAI_MODEL = gpt-4.1-mini
```

只想用 DeepSeek 时，只配置 `DEEPSEEK_API_KEY` 即可。前端选择 OpenAI 时，Worker 才会要求 `OPENAI_API_KEY`。

公开留言帖子墙需要 Cloudflare D1：

1. Cloudflare 控制台 -> `Storage & databases` -> `D1 SQL Database`
2. 创建数据库，例如 `suanming_posts`
3. 在 Worker `suanming-api` -> `Settings` -> `Bindings` 添加 D1 binding
4. Binding name 必须填：

```text
DB
```

5. Database 选择刚创建的 `suanming_posts`

Worker 会在第一次访问 `/posts` 时自动创建 `posts` 表。也可以手动执行 `schema.sql`。

## AI 在线跑团

主页搜索框输入暗号 `202` 可进入隐藏跑团项目。通用框架包含：

- 多人云端房间与自动存档
- DeepSeek AI 主持及 NPC
- 创建房间时选择剧本
- 玩家行动、公开消息、私人信息
- D100/D20/D12/D10/D8/D6/D4 与骰子表达式
- AI 发起检定并根据结果推进剧情
- 预设调查员与角色占用锁定
- COC 普通/困难/极难检定、奖励骰/惩罚骰、理智损失
- 人物卡、HP、理智、技能、道具
- 私人线索、个人笔记
- 最近消息、剧情摘要、永久事实三层记忆

当前内置剧本：

- 《死者的顿足舞》：基于用户提供资料的结构化私用改编。
- 《牙仙子》：基于布罗克方块创作的 COC7th 模组《牙仙子》v1.0 做结构化私用改编；保留作者署名，仅供个人学习交流与非商业使用。

跑团不会在网页中公开原始 PDF 或完整原文。跑团使用同一个 D1 binding `DB` 和 Worker Secret `DEEPSEEK_API_KEY`。Worker 首次访问 `/trpg` 时会自动创建 `trpg_rooms` 表。

如果不想用命令行，可以在 Cloudflare 控制台新建名为 `suanming-api` 的 Worker，把 `worker.js` 内容粘贴进去并部署。

命令行部署方式：

```powershell
npm.cmd install
npx.cmd wrangler login
npx.cmd wrangler deploy
```

## Python 命令行版

```powershell
python .\liuyao.py "6 7 8 9 7 8" -q "问事业" -t "2026-06-15 19:50"
```

也可以不带参数，按提示交互输入：

```powershell
python .\liuyao.py
```

## 输入规则

从初爻到上爻输入六个数：

- `6`：老阴，动爻
- `7`：少阳，静爻
- `8`：少阴，静爻
- `9`：老阳，动爻

例如：

```text
6 7 8 9 7 8
```

## 当前输出

- 本卦、变卦
- 八宫、五行、世爻、应爻
- 六神
- 六亲
- 纳支与地支五行
- 日辰与空亡
- AI 断卦文字

## A股策略库

搜索主页暗号 `888` 进入策略库，支持策略名称、详细内容及三个月、六个月、一年、三年回测截图（至少一个周期，每周期一张）。策略与截图使用同一个 Worker 的 D1 `DB` 绑定存储；所有访问者读取同一份云端数据。暗号仅是隐藏导航入口，不是访问密码，当前没有账号权限或私有策略设置。

Cloudflare Pages 前端与 `api.shxgjqaq.com` 对应的 `suanming-api` Worker 后端均连接 GitHub 仓库的 `main` 生产分支，提交至主分支会触发自动部署。Worker 使用 `npx wrangler deploy`，无需额外构建命令。`wrangler.toml` 保留原有 API 自定义域名、workers.dev 地址、D1 `DB` 绑定（`suanming_db`）和后台变量；密钥继续保存在 Cloudflare Secrets，不应提交到仓库。首次调用 `/stock-strategies` 会自动创建所需的 D1 表，无需另建数据库。每张截图最大 750 KiB，前端会尽量保留原图或压缩为浏览器支持的图片格式。

策略卡片支持点击进入详情页，完整阅读原策略正文和回测图，并使用独立的日志时间线记录「策略优化」或「普通笔记」。日志实时提交至 D1，页面打开时每 30 秒同步其他访问者的新记录，可分页加载早期记录。首次访问策略接口时自动创建日志表，不改写原有策略或截图。当前日志为公共共享追加记录，不提供匿名编辑或删除入口。

新建策略正文和新增日志均支持图文混排：把光标放到文字之间，选择「插入图片」、粘贴截图或拖入图片，插入后继续编辑文字。每篇最多8张正文图（750 KiB/张，自动压缩），正文图和原有四种回测截图分别存储。图片可以在详情页点击放大；正文为按顺序保存的文字和图片引用，不执行用户提交的 HTML。旧策略及旧日志保持纯文字读取，云端自动创建独立正文图片表，历史数据无需迁移或重写。现有策略正文仍不可匿名覆盖，已有策略的补充内容可通过新增图文日志记录。

策略详情分为「策略内容 / 选股条件 / 买入信号 / 卖出机制 / 回测截图 / 日志与笔记」六个模块。新建策略可分别填写四个图文正文模块，策略内容必填，另三个可留空。四个模块合计最多20000字、8张正文图片。新增模块分别写入独立的策略模块表，与原正文、回测图片在同一事务内保存。旧策略仍完整显示在「策略内容」，新增模块无记录时展示空状态，不自动拆分或覆盖旧内容；日志与笔记仍在详情页独立追加。

策略库测试（Node.js 22.13+）：`node --test tests/stock-strategies.test.mjs`。
