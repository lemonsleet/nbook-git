# Nbook Git

NeuroBook 插件 `lemonsleet.git`：在作品目录里用 git 记录改动 —— 看提交图与分支、写提交信息、一键提交，接上远端仓库后推拉。

作品本来就是普通的 Markdown 文件夹，所以 git 直接作用在那个目录上，不另存一份副本。

## 做什么

照 VS Code 的源代码管理面板排：

- **分支按钮**：左上角一个按钮，点开第一项是「新建分支…」，下面是全部分支（当前分支打勾）。切换即 `git switch`。
- **提交框**：单行输入，占位文字随分支变化（`Ctrl+Enter 在“main”提交`）。下面是同高的「提交」按钮，右侧下拉可切换「提交并推送 / 只提交 / 拉取 / 取回」。
- **暂存区**：文件分成「暂存的更改」与「更改」两组；每行右边一个 `+`（加入暂存区）或 `−`（取消暂存）按钮和状态字母（A / M / D / R / U，颜色按语义）。
- **提交语义对齐 VS Code**：暂存区里有东西时**只提交暂存区**；暂存区空着才 `add -A` 全提交。
- **提交图**：在「更改」下面，带车道与分叉；鼠标移到任意一行浮出提示，显示摘要、短哈希与作者、时间、引用与完整哈希。
- **文件历史**：点任意文件展开它的改动历史（`git log --follow`，改名前的历史跟得过来）；再点某次提交，在底部面板的「差异」视图里**左右分栏**看改前与改后。
- **图标上的数字**：面板标题后面显示待提交的文件数（0 时不显示）。
- 作品还不是仓库时给一个「初始化仓库」，顺带写一份只含 `.nbook/` 的 `.gitignore`。**新仓库从 `main` 开始**（显式 `git init -b main`，不跟 git 自己的缺省名走）。
- 老仓库如果还在 `master` 上，视图顶部提示一句，并提供一键改名成 `main`。
- 设置：提交作者名与邮箱（留空用 git 自己的）、拉取方式（只快进 / 变基 / 合并）、历史条数上限。

不做的事，也不打算做：`reset --hard`、`clean`、**force push**、改历史、自动提交、自动推送、定时拉取。这个插件只会：读状态与历史、`git add` / `git restore --staged`、`git commit`、`git init -b main`、`git switch`、`git branch`、`git remote add/set-url`、`fetch`、`pull`、`push`。

### 为什么差异不在中间的编辑器区

NeuroBook 的插件 SDK 没有开放编辑器区的 diff：`nbook.editor.*` 只有 `open`、`open-page`、`open-preview`、`save` 等，没有打开 diff 的命令，SDK 也没有 `/editor` 子路径。宿主内部的 `DiffEditor` 是内置插件私有的。所以差异视图放在**底部面板**——那是插件能拿到的最宽的位置，左右分栏在这里才看得清。

## 图标

视图与设置分区用 Lucide 的 **git-graph**（`i-lucide-git-graph`）。不用 git-branch 那个：宿主的内置插件与 Agent 会话面板已经在用它，两个挤在一起分不清谁是谁。

## 关于凭据（重要）

插件**不会**弹登录窗，也不会替你存令牌：

- 进程里设了 `GIT_TERMINAL_PROMPT=0` 与 `GCM_INTERACTIVE=never`，缺凭据时立刻失败并显示“远端要求登录”，而不是挂在那里等一个没人点的对话框。
- 要登录，先在**命令行**里对同一个远端推一次（`git push`），让 Git 的凭据管理器把凭据存进系统凭据库；之后插件走同一套 helper，就不再问。
- 远端地址里的令牌会在显示前被抹掉（`https://user:token@host/x` 显示成 `https://host/x`），不会出现在界面上。

## 在哪里运行

| 入口 | 位置 | 做什么 |
|---|---|---|
| `backend/plugin.ts` | `project`（每个打开的作品一个项目子进程） | 在作品目录里跑 git：状态、历史、提交、分支、初始化、远端操作 |
| `web/plugin.ts` | `browser`（每个窗口） | 侧栏视图，经远程服务 `lemonsleet.git/repo` 调用上面那个入口 |

作品目录从文件服务取（`project://` 的 `readPath`），不猜路径，作品被移动、复制之后仍然指向对的地方。

## 安装

```sh
bun install
bun run build          # 产物在 dist/
```

在 NeuroBook 的“设置 → 插件”里点“安装…”，填 **`dist` 目录**的完整路径；或者用命令行 `nbook plugin install dist`。装完重启服务生效。

> **要装的是 `dist`，不是插件工程根目录。** 工程根目录的 `package.json` 是作者工程的（只有 `l10n.source`、没有 `engines` 与
> `entries`），拿它去装会报“插件的清单无效：（根）/: must have required properties engines；l10n: must have required properties locales”。
> 清单是构建时生成的，只在 `dist/package.json` 里。

**前置条件**：机器上要有 `git` 命令（`git --version` 能跑）。没有时视图会直接说“找不到 git”。

## 安全与隐私

- **只有你在按钮上按了才联网**：推送、拉取、只取回这三个动作只在按钮上发生，没有后台同步。请求发往你自己填的那个远端地址，不发往别处。
- **写哪些文件**：只在作品目录里通过 git 与文件服务写入 —— 提交写 git 的对象库，初始化可能新建 `.gitignore`，拉取与切分支会改工作区里的文件（这是它们本意）。不写作品目录之外的地方。
- **不静默提交、不 force**：提交与推送都只在你按按钮时发生；永远不会带 `--force`，远端拒绝就如实报错。
- **切分支不覆盖工作区**：用 `git switch`，不带 `-f`；有冲突改动时 git 自己拒绝。
- 插件拥有与宿主相同的本机权限，只安装信任来源。

## 开发

```sh
bun run typecheck   # vue-tsc；要用 Node 跑，机器上要有 Node
bun test            # 21 条：状态解析、提交图排版、分支解析、远端地址与失败分类
bun run build       # 构建 dist/
```

- `shared/git-status.ts`：`git status --porcelain=v1 -z --branch` 与 `git for-each-ref` 的解析（分支、上游、领先/落后、改动）。
- `shared/git-graph.ts`：`git log` 的解析与提交图的**车道排版**（纯函数，没有 DOM）。
- `shared/git-remote.ts`：远端地址抹凭据、git 失败原因归类。
- `web/GitGraph.vue` 只把排好的车道坐标画成 SVG，不做图算法。
- 文件历史走 `git log --follow`（改名前的历史跟得过来），差异用 `git show <提交>^:文件` 与 `git show <提交>:文件` 两条，按前 8 KB 有没有 NUL 判二进制。

### 两个踩过的坑

1. **`for-each-ref` 不认 `%x1f`**。`%x1f` 是 `git log --pretty` 的写法，`for-each-ref` 会把它原样输出，于是整行只有一个字段、分支表永远是空的。改用 `%00`（NUL），两种命令都认，而且 ref 名里不可能有 NUL。
2. **SVG 的呈现属性不认 `var()`**。`stroke="var(--accent-main)"` 是无效值，整条线会被丢掉、图上什么都不显示。颜色必须走 `:style="{stroke: …}"`（CSSOM 认 `var()`）。

改代码之后 `bun run dev` 出开发版本号，再装一次 `dist` 即可，不用改版本号。

## 许可

MIT，见 [LICENSE](LICENSE)。