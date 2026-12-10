/**
 * 插件的对外一面：插件 id、设置项与远程服务合同。浏览器入口（窗口）与服务端入口（每个打开的作品一个）都引用这里。
 *
 * 位置：这个插件有两个入口 —— `project`（在作品的项目子进程里跑 git 命令）与 `browser`（侧栏视图）。
 * 版本与运行位置要与 package.json、入口模块一致，构建时核对。
 */

import {definePlugin, remoteService} from "@notnotype/nb-plugin-sdk";
import {section, setting} from "@notnotype/nb-plugin-sdk/settings";
import {Type} from "typebox";
import type {Static} from "typebox";

export const plugin = definePlugin({id: "lemonsleet.git", version: "0.6.0", locations: ["browser", "project"]});

/**
 * 图标：Lucide 的 git-graph。宿主的内置插件与 Agent 会话面板已经在用 git-branch 那个图标，
 * 再用同一个就分不清是谁，所以这里一律用 git-graph —— 它也正好对应这个插件要看提交图。
 */
export const ICON = "i-lucide-git-graph";

/** 设置窗口左栏的分区。 */
export const main = section(plugin, {name: "main", icon: ICON, groups: [{id: "commit"}, {id: "remote"}]});

/**
 * 提交时作者名与邮箱。只放用户层：git 命令在项目子进程里跑，那里只读得到缺省值与用户层。
 * 留空时用 git 自己的配置（`git config user.name`）。
 */
export const authorName = setting(plugin, {
    name: "authorName",
    schema: Type.String({maxLength: 120}),
    default: "",
    layers: ["user"],
    applies: "now",
    section: main,
    group: "commit",
});

export const authorEmail = setting(plugin, {
    name: "authorEmail",
    schema: Type.String({maxLength: 200}),
    default: "",
    layers: ["user"],
    applies: "now",
    section: main,
    group: "commit",
});

/** 拉取用 rebase 还是 merge；缺省只做快进（`--ff-only`），冲突时直接报错、不替你合并。 */
export const pullMode = setting(plugin, {
    name: "pullMode",
    schema: Type.Union([Type.Literal("ff-only"), Type.Literal("rebase"), Type.Literal("merge")]),
    default: "ff-only",
    layers: ["user"],
    applies: "now",
    section: main,
    group: "remote",
    choices: [
        {value: "ff-only", title: {"zh-CN": "只快进", "en-US": "Fast-forward only"}},
        {value: "rebase", title: {"zh-CN": "变基", "en-US": "Rebase"}},
        {value: "merge", title: {"zh-CN": "合并", "en-US": "Merge"}},
    ],
});

/** 历史里最多取多少个提交；`0` 表示不限。大仓库一次全取会很慢。 */
export const historyLimit = setting(plugin, {
    name: "historyLimit",
    schema: Type.Integer({minimum: 0, maximum: 5000}),
    default: 300,
    layers: ["user"],
    applies: "now",
    section: main,
    group: "commit",
});

const Empty = Type.Object({}, {additionalProperties: false});

/** 一处改动：git 的 XY 状态码，X 是暂存区、Y 是工作区。 */
export const FileSchema = Type.Object({
    path: Type.String(),
    index: Type.String(),
    worktree: Type.String(),
    /** 已在暂存区（`git status` 的 X 列不是空格或 ?）。界面据此分成「暂存的更改」与「更改」两组。 */
    staged: Type.Boolean(),
}, {additionalProperties: false});

/** 一个本地分支。`current` 只有一个为真；`upstream` 为空表示没有跟踪远端分支。 */
export const BranchSchema = Type.Object({
    name: Type.String(),
    current: Type.Boolean(),
    upstream: Type.String(),
    ahead: Type.Integer({minimum: 0}),
    behind: Type.Integer({minimum: 0}),
}, {additionalProperties: false});

/**
 * 一次 `git status` 的结果。
 *
 * `repository` 为假表示这个目录还不是 git 仓库。`remoteUrl` 里已经抹掉了可能夹带的用户名与令牌
 * （`https://user:token@host/x` 显示成 `https://host/x`）：它要显示在界面上，不能把凭据带出去。
 */
export const StatusSchema = Type.Object({
    root: Type.String(),
    repository: Type.Boolean(),
    branch: Type.String(),
    upstream: Type.String(),
    ahead: Type.Integer({minimum: 0}),
    behind: Type.Integer({minimum: 0}),
    remoteUrl: Type.String(),
    files: Type.Array(FileSchema),
    /** 本地分支表；不是仓库时为空。 */
    branches: Type.Array(BranchSchema),
}, {additionalProperties: false});

/** 一个提交：解析后的字段加排版好的车道。 */
export const CommitSchema = Type.Object({
    hash: Type.String(),
    short: Type.String(),
    author: Type.String(),
    date: Type.String(),
    subject: Type.String(),
    refs: Type.String(),
    parents: Type.Array(Type.String()),
    lane: Type.Integer({minimum: 0}),
    lanesAbove: Type.Array(Type.Boolean()),
    lanesBelow: Type.Array(Type.Boolean()),
    parentLanes: Type.Array(Type.Integer({minimum: 0})),
}, {additionalProperties: false});

/** 历史：提交（新的在前）、车道数与读了几条。 */
export const HistorySchema = Type.Object({
    commits: Type.Array(CommitSchema),
    width: Type.Integer({minimum: 1}),
    /** 设了上限时为真：更早的提交没取回来。 */
    truncated: Type.Boolean(),
}, {additionalProperties: false});

/** 单个文件的改动历史：提交按时间倒序，排好车道（多半是一条直线）。 */
export const FileHistorySchema = Type.Object({
    path: Type.String(),
    commits: Type.Array(CommitSchema),
    width: Type.Integer({minimum: 1}),
}, {additionalProperties: false});

/**
 * 某次提交里一个文件的改前与改后。新增的文件 `before` 为空串，删除的文件 `after` 为空串；
 * `binary` 为真时两段都是空串，界面只说“二进制文件”而不画差异。
 */
export const FileDiffSchema = Type.Object({
    path: Type.String(),
    hash: Type.String(),
    before: Type.String(),
    after: Type.String(),
    binary: Type.Boolean(),
}, {additionalProperties: false});

export type GitFile = Static<typeof FileSchema>;
export type GitBranch = Static<typeof BranchSchema>;
export type GitStatus = Static<typeof StatusSchema>;
export type GitCommit = Static<typeof CommitSchema>;
export type GitHistory = Static<typeof HistorySchema>;
export type GitFileHistory = Static<typeof FileHistorySchema>;
export type GitFileDiff = Static<typeof FileDiffSchema>;

/** 失败详情：一条给用户看的原因，加上 git 的原始输出（可能为空）。 */
const Failure = Type.Object({reason: Type.String(), output: Type.String()}, {additionalProperties: false});

const CommonErrors = {"git-missing": Failure, "failed": Failure};

/**
 * 作品目录上的 git。提供方是项目实例（每个打开的作品一份），调用方是窗口。
 *
 * 为什么放在项目实例：作品目录由项目子进程拥有，git 要在那个目录里跑；窗口里的浏览器代码碰不到本机进程。
 *
 * 远端相关的几条都是**用户按按钮才执行**，没有自动推送、没有定时拉取；也永远不会带 `--force`。
 * 切换分支用 `git switch`（不带 `-f`、不带 `-C`）：工作区有冲突改动时 git 自己拒绝，不会覆盖没提交的东西。
 */
export const repoContract = remoteService(plugin, {
    name: "repo",
    version: 6,
    provider: "project",
    callers: ["browser"],
    methods: {
        status: {input: Empty, output: StatusSchema, effect: "read", errors: CommonErrors},
        /** 提交历史与提交图。`all` 为真时连别的分支一起取（`--all`）。 */
        history: {
            input: Type.Object({all: Type.Boolean()}, {additionalProperties: false}),
            output: HistorySchema,
            effect: "read",
            errors: CommonErrors,
        },
        /** 单个文件的改动历史（`git log --follow`）。 */
        fileHistory: {
            input: Type.Object({path: Type.String({minLength: 1, maxLength: 4096})}, {additionalProperties: false}),
            output: FileHistorySchema,
            effect: "read",
            errors: CommonErrors,
        },
        /** 某次提交里这个文件的改前与改后，交给 DiffView 画。 */
        fileDiff: {
            input: Type.Object({hash: Type.String({minLength: 1, maxLength: 64}), path: Type.String({minLength: 1, maxLength: 4096})}, {additionalProperties: false}),
            output: FileDiffSchema,
            effect: "read",
            errors: CommonErrors,
        },
        /** 把文件加入或移出暂存区：`git add` / `git restore --staged`。 */
        stage: {
            input: Type.Object({
                paths: Type.Array(Type.String({minLength: 1, maxLength: 4096}), {minItems: 1, maxItems: 200}),
                staged: Type.Boolean(),
            }, {additionalProperties: false}),
            output: StatusSchema,
            effect: "write",
            errors: CommonErrors,
        },
        /**
         * 提交。暂存区里有东西时只提交暂存区（VS Code 的行为）；暂存区是空的就把全部改动加进来再提交。
         * 没有改动时为业务失败 `nothing-to-commit`。
         */
        commit: {
            input: Type.Object({message: Type.String({minLength: 1, maxLength: 4000})}, {additionalProperties: false}),
            output: StatusSchema,
            effect: "write",
            errors: {...CommonErrors, "nothing-to-commit": Failure},
        },
        /** 在当前目录 `git init`，并按需要补一份 .gitignore（作品目录里的 .nbook 状态库不进版本库）。 */
        init: {input: Empty, output: StatusSchema, effect: "write", errors: CommonErrors},
        /** 切到已有分支。`git switch`，不带 `-f`：工作区有冲突改动时 git 自己拒绝。 */
        switchBranch: {
            input: Type.Object({name: Type.String({minLength: 1, maxLength: 255})}, {additionalProperties: false}),
            output: StatusSchema,
            effect: "write",
            errors: {...CommonErrors, "no-such-branch": Failure},
        },
        /** 把分支改名（`git branch -m`）；重命名当前分支时 HEAD 跟着走。 */
        renameBranch: {
            input: Type.Object({from: Type.String({minLength: 1, maxLength: 255}), to: Type.String({minLength: 1, maxLength: 255})}, {additionalProperties: false}),
            output: StatusSchema,
            effect: "write",
            errors: {...CommonErrors, "no-such-branch": Failure, "exists": Failure, "invalid-name": Failure},
        },
        /** 新建分支并切过去；不切换时只建。 */
        createBranch: {
            input: Type.Object({name: Type.String({minLength: 1, maxLength: 255}), checkout: Type.Boolean()}, {additionalProperties: false}),
            output: StatusSchema,
            effect: "write",
            errors: {...CommonErrors, "exists": Failure, "invalid-name": Failure},
        },
        /** `git remote add` / `git remote set-url`；已经有远端时改地址。 */
        setRemote: {
            input: Type.Object({url: Type.String({minLength: 1, maxLength: 2000})}, {additionalProperties: false}),
            output: StatusSchema,
            effect: "write",
            errors: CommonErrors,
        },
        /** `git fetch --all --prune`：只更新远端跟踪分支，不动本地分支与工作区。 */
        fetch: {input: Empty, output: StatusSchema, effect: "write", errors: {...CommonErrors, "no-remote": Failure, "auth-failed": Failure}},
        /** 按设置里的方式拉取；缺省 `--ff-only`，不能快进就报错，不替你合并出冲突。 */
        pull: {
            input: Empty,
            output: StatusSchema,
            effect: "write",
            errors: {...CommonErrors, "no-remote": Failure, "no-upstream": Failure, "auth-failed": Failure, conflict: Failure},
        },
        /** `git push`；没有上游时 `-u origin HEAD`。永不 force，远端拒绝（非快进）时交 `rejected`。 */
        push: {
            input: Empty,
            output: StatusSchema,
            effect: "write",
            errors: {...CommonErrors, "no-remote": Failure, "auth-failed": Failure, rejected: Failure},
        },
    },
    events: {
        /** 提交、初始化、切分支、拉取、推送之后推一次新的状态。 */
        changed: {filter: Empty, payload: StatusSchema},
    },
});