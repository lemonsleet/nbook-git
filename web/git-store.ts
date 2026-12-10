/**
 * 窗口里的仓库状态：视图读它，按钮经它提交、初始化、切分支、拉取、推送。
 *
 * 几条做法：
 * - **服务端是权威**：状态与历史只从远程服务来，窗口不自己猜哪些文件变了、领先几个提交。
 * - **一次只做一件事**：操作期间按钮是 `loading`，重复点不会发两次。
 * - **失败要看得见**：业务失败码与路由失败都翻成一句能读的话放在 `problem` 里，下一次成功清空。
 * - **远端只在用户按按钮时动**：没有自动推送、没有定时拉取。
 */

import {computed, shallowRef} from "vue";
import type {ComputedRef} from "vue";

import type {RemoteResult, RemoteSubscription} from "@notnotype/nb-plugin-sdk";

import type {GitFileDiff, GitFileHistory, GitHistory, GitStatus} from "../shared/contracts";

/** 远程合同在窗口这一侧的形状：够 store 用就行，测试里可以给一个内存实现。 */
export interface GitSource {
    status(): Promise<RemoteResult<GitStatus, "git-missing" | "failed">>;
    history(input: {all: boolean}): Promise<RemoteResult<GitHistory, "git-missing" | "failed">>;
    fileHistory(input: {path: string}): Promise<RemoteResult<GitFileHistory, "git-missing" | "failed">>;
    fileDiff(input: {hash: string; path: string}): Promise<RemoteResult<GitFileDiff, "git-missing" | "failed">>;
    stage(input: {paths: string[]; staged: boolean}): Promise<RemoteResult<GitStatus, "git-missing" | "failed">>;
    commit(input: {message: string}): Promise<RemoteResult<GitStatus, "git-missing" | "nothing-to-commit" | "failed">>;
    init(): Promise<RemoteResult<GitStatus, "git-missing" | "failed">>;
    switchBranch(input: {name: string}): Promise<RemoteResult<GitStatus, "git-missing" | "no-such-branch" | "failed">>;
    createBranch(input: {name: string; checkout: boolean}): Promise<RemoteResult<GitStatus, "git-missing" | "exists" | "invalid-name" | "failed">>;
    renameBranch(input: {from: string; to: string}): Promise<RemoteResult<GitStatus, "git-missing" | "no-such-branch" | "exists" | "invalid-name" | "failed">>;
    setRemote(input: {url: string}): Promise<RemoteResult<GitStatus, "git-missing" | "failed">>;
    fetch(): Promise<RemoteResult<GitStatus, "git-missing" | "no-remote" | "auth-failed" | "failed">>;
    pull(): Promise<RemoteResult<GitStatus, "git-missing" | "no-remote" | "no-upstream" | "auth-failed" | "conflict" | "failed">>;
    push(): Promise<RemoteResult<GitStatus, "git-missing" | "no-remote" | "auth-failed" | "rejected" | "failed">>;
    subscribe(listener: (status: GitStatus) => void): Promise<RemoteResult<RemoteSubscription>>;
}

export interface GitViewState {
    /** 拿到第一份状态之前为假。 */
    readonly ready: boolean;
    readonly root: string;
    readonly repository: boolean;
    readonly branch: string;
    readonly upstream: string;
    readonly ahead: number;
    readonly behind: number;
    readonly remoteUrl: string;
    readonly files: GitStatus["files"];
    readonly branches: GitStatus["branches"];
    /** 已进暂存区的文件（「暂存的更改」分组）。 */
    readonly stagedFiles: GitStatus["files"];
    /** 还没进暂存区的文件（「更改」分组）。 */
    readonly unstagedFiles: GitStatus["files"];
    /** 最近一次失败的说明；下一次成功后清空。 */
    readonly problem: string | null;
    /** 最近一次成功操作的说明（例如“已提交”）。 */
    readonly notice: string | null;
    readonly busy: boolean;
    readonly synced: boolean;
}

export interface GitHistoryState {
    readonly commits: GitHistory["commits"];
    readonly width: number;
    readonly truncated: boolean;
    readonly loading: boolean;
    readonly problem: string | null;
}

/** 打开的文件历史：路径、这个文件的提交、正在看的那次提交的差异。 */
export interface GitFileState {
    /** 正在看历史的文件；空串表示没有打开。 */
    readonly path: string;
    readonly commits: GitFileHistory["commits"];
    readonly width: number;
    readonly loading: boolean;
    readonly problem: string | null;
    /** 正在看差异的那次提交；空串表示还没点开。 */
    readonly hash: string;
    readonly diff: GitFileDiff | null;
    readonly diffLoading: boolean;
    readonly diffProblem: string | null;
}

export interface GitStore {
    readonly view: ComputedRef<GitViewState>;
    readonly history: ComputedRef<GitHistoryState>;
    readonly file: ComputedRef<GitFileState>;
    connect(): Promise<void>;
    refresh(): Promise<void>;
    loadHistory(all: boolean): Promise<void>;
    /** 打开一个文件的历史；传空串关闭。 */
    openFile(path: string): Promise<void>;
    /** 看某次提交里这个文件的差异。 */
    showDiff(hash: string): Promise<void>;
    closeDiff(): void;
    /** 把文件加入或移出暂存区。 */
    stage(paths: string[], staged: boolean): Promise<void>;
    commit(message: string): Promise<boolean>;
    /** 提交之后立刻推送；提交失败就不再推。 */
    commitAndPush(message: string): Promise<boolean>;
    init(): Promise<void>;
    switchBranch(name: string): Promise<void>;
    createBranch(name: string, checkout: boolean): Promise<void>;
    renameBranch(from: string, to: string): Promise<void>;
    setRemote(url: string): Promise<void>;
    fetch(): Promise<void>;
    pull(): Promise<void>;
    push(): Promise<void>;
    /** 入口停止时释放订阅。 */
    dispose(): void;
}

/** 业务失败码与路由失败码各翻一句话。 */
function reasonOf(result: {readonly ok: false; readonly code: string; readonly detail?: unknown}): string {
    if (result.code === "git-missing") return "这台机器上找不到 git，先装上 git 再试";
    if (result.code === "nothing-to-commit") return "没有要提交的改动";
    if (result.code === "no-remote") return "还没有远端仓库，先在上面填一个地址";
    if (result.code === "no-upstream") return "这个分支还没有对应的远端分支，先推送一次";
    if (result.code === "no-such-branch") return "没有这个分支，可能刚被删掉";
    if (result.code === "exists") return "已经有同名分支";
    if (result.code === "invalid-name") return "这个分支名 git 不接受";
    if (result.code === "auth-failed") return "远端要求登录，先在命令行里推一次把凭据存好（插件不会弹登录窗）";
    if (result.code === "rejected") return "远端拒绝了这次推送：远端有你本地没有的提交，先拉取";
    if (result.code === "conflict") return "拉取遇到冲突，请在命令行里解决，插件不替你合并";
    if (result.code === "unavailable" || result.code === "not-provided") return "版本插件没有在这个作品里运行起来";
    if (result.code === "target-gone") return "这个作品已经关掉了";
    const detail: unknown = result.detail;
    if (typeof detail === "string" && detail !== "") return detail;
    if (detail !== null && typeof detail === "object" && "reason" in detail && typeof detail.reason === "string") return detail.reason;
    return `操作失败：${result.code}`;
}

export interface GitStoreOptions {
    /** 点了某次提交、拿到差异之后调：侧栏用它把面板里的差异视图打开。 */
    readonly onDiff?: () => void;
}

export function createGitStore(source: GitSource, options: GitStoreOptions = {}): GitStore {
    const status = shallowRef<GitStatus | null>(null);
    const problem = shallowRef<string | null>(null);
    const notice = shallowRef<string | null>(null);
    const busy = shallowRef(false);
    const synced = shallowRef(false);

    const commits = shallowRef<GitHistory["commits"]>([]);
    const width = shallowRef(1);
    const truncated = shallowRef(false);
    const historyLoading = shallowRef(false);
    const historyProblem = shallowRef<string | null>(null);

    // 文件历史与它的差异
    const filePath = shallowRef("");
    const fileCommits = shallowRef<GitFileHistory["commits"]>([]);
    const fileWidth = shallowRef(1);
    const fileLoading = shallowRef(false);
    const fileProblem = shallowRef<string | null>(null);
    const diffHash = shallowRef("");
    const diff = shallowRef<GitFileDiff | null>(null);
    const diffLoading = shallowRef(false);
    const diffProblem = shallowRef<string | null>(null);
    /** 历史是不是已经取过：没取过时切换视图不重复请求，取过之后每次显式刷新。 */
    let historyLoaded = false;

    let subscription: RemoteSubscription | null = null;
    let connecting: Promise<void> | null = null;
    let disposed = false;

    const apply = (next: GitStatus): void => {
        if (disposed) return;
        status.value = next;
        problem.value = null;
    };

    async function refresh(): Promise<void> {
        const result = await source.status();
        if (result.ok) apply(result.value);
        else problem.value = reasonOf(result);
    }

    const connect = (): Promise<void> => (connecting ??= (async () => {
        const subscribed = await source.subscribe((next) => apply(next));
        if (!subscribed.ok) {
            connecting = null;
            problem.value = reasonOf(subscribed);
            return;
        }
        if (disposed) {
            subscribed.value.release();
            return;
        }
        subscription = subscribed.value;
        synced.value = true;
        // 订阅建立时服务端会先推一次当前状态；它没来之前主动读一次，视图不用等。
        if (status.value === null) await refresh();
    })());

    async function loadHistory(all: boolean): Promise<void> {
        if (historyLoading.value) return;
        historyLoading.value = true;
        historyProblem.value = null;
        try {
            const result = await source.history({all});
            if (result.ok) {
                commits.value = result.value.commits;
                width.value = result.value.width;
                truncated.value = result.value.truncated;
                historyLoaded = true;
            } else {
                historyProblem.value = reasonOf(result);
            }
        } finally {
            historyLoading.value = false;
        }
    }

    async function openFile(path: string): Promise<void> {
        filePath.value = path;
        fileCommits.value = [];
        diffHash.value = "";
        diff.value = null;
        diffProblem.value = null;
        fileProblem.value = null;
        if (path === "") return;
        fileLoading.value = true;
        try {
            const result = await source.fileHistory({path});
            if (filePath.value !== path) return; // 期间换了文件：丢掉这次结果
            if (result.ok) {
                fileCommits.value = result.value.commits;
                fileWidth.value = result.value.width;
            } else {
                fileProblem.value = reasonOf(result);
            }
        } finally {
            fileLoading.value = false;
        }
    }

    async function showDiff(hash: string): Promise<void> {
        const path = filePath.value;
        if (path === "") return;
        diffHash.value = hash;
        diff.value = null;
        diffProblem.value = null;
        diffLoading.value = true;
        try {
            const result = await source.fileDiff({hash, path});
            if (filePath.value !== path || diffHash.value !== hash) return;
            if (result.ok) {
                diff.value = result.value;
                // 差异拿到了：把面板里的差异视图打开（VS Code 点文件就跳 diff）。
                options.onDiff?.();
            } else {
                diffProblem.value = reasonOf(result);
            }
        } finally {
            diffLoading.value = false;
        }
    }

    function closeDiff(): void {
        diffHash.value = "";
        diff.value = null;
        diffProblem.value = null;
    }

    type Outcome = {ok: true; value: GitStatus} | {ok: false; code: string; detail?: unknown};

    /** 一次操作期间锁住按钮；返回是否成功。 */
    async function run(action: () => Promise<Outcome>, success: string): Promise<boolean> {
        if (busy.value) return false;
        busy.value = true;
        notice.value = null;
        try {
            const result = await action();
            if (result.ok) {
                apply(result.value);
                notice.value = success;
                // 切分支、提交之后历史变了：下次看历史时重取。
                if (historyLoaded) void loadHistory(false);
                return true;
            }
            problem.value = reasonOf(result);
            return false;
        } finally {
            busy.value = false;
        }
    }

    return {
        view: computed(() => ({
            ready: status.value !== null,
            root: status.value?.root ?? "",
            repository: status.value?.repository ?? false,
            branch: status.value?.branch ?? "",
            upstream: status.value?.upstream ?? "",
            ahead: status.value?.ahead ?? 0,
            behind: status.value?.behind ?? 0,
            remoteUrl: status.value?.remoteUrl ?? "",
            files: status.value?.files ?? [],
            branches: status.value?.branches ?? [],
            stagedFiles: (status.value?.files ?? []).filter(file => file.staged),
            unstagedFiles: (status.value?.files ?? []).filter(file => !file.staged),
            problem: problem.value,
            notice: notice.value,
            busy: busy.value,
            synced: synced.value,
        })),
        history: computed(() => ({
            commits: commits.value,
            width: width.value,
            truncated: truncated.value,
            loading: historyLoading.value,
            problem: historyProblem.value,
        })),
        file: computed(() => ({
            path: filePath.value,
            commits: fileCommits.value,
            width: fileWidth.value,
            loading: fileLoading.value,
            problem: fileProblem.value,
            hash: diffHash.value,
            diff: diff.value,
            diffLoading: diffLoading.value,
            diffProblem: diffProblem.value,
        })),
        connect,
        refresh,
        loadHistory,
        openFile,
        showDiff,
        closeDiff,
        stage: async (paths: string[], staged: boolean) => {
            await run(() => source.stage({paths, staged}), staged ? "已加入暂存区" : "已移出暂存区");
        },
        commit: (message: string) => run(() => source.commit({message}), "已提交"),
        commitAndPush: async (message: string): Promise<boolean> => {
            const committed = await run(() => source.commit({message}), "已提交");
            if (!committed) return false;
            await run(() => source.push(), "已提交并推送");
            return true;
        },
        init: async () => {
            await run(() => source.init(), "已经初始化成 git 仓库");
        },
        switchBranch: async (name: string) => {
            await run(() => source.switchBranch({name}), `已切到 ${name}`);
        },
        createBranch: async (name: string, checkout: boolean) => {
            await run(() => source.createBranch({name, checkout}), checkout ? `已新建并切到 ${name}` : `已新建分支 ${name}`);
        },
        renameBranch: async (from: string, to: string) => {
            await run(() => source.renameBranch({from, to}), `已把 ${from} 改名为 ${to}`);
        },
        setRemote: async (url: string) => {
            await run(() => source.setRemote({url}), "远端地址已保存");
        },
        fetch: async () => {
            await run(() => source.fetch(), "已取回远端的最新状态");
        },
        pull: async () => {
            await run(() => source.pull(), "已拉取");
        },
        push: async () => {
            await run(() => source.push(), "已推送");
        },
        dispose: () => {
            disposed = true;
            subscription?.release();
            subscription = null;
            synced.value = false;
        },
    };
}