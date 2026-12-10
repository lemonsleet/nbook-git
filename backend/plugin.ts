/**
 * 项目入口：在作品目录里跑 git。
 *
 * 五件事：
 * 1. **目录从文件服务取**：项目实例里的 `project://` 就是这个作品的目录，`readPath` 交回它的本机路径。
 *    不自己猜路径，作品被移动、复制之后仍然指向对的地方。
 * 2. **只跑 git 本身**：`spawn` 直接起 `git`，不经 shell，参数以数组传入，提交信息、分支名与远端地址都不会被当成命令解释。
 * 3. **远端只在用户按按钮时动**：没有自动推送、没有定时拉取，也永远不带 `--force`。推送被远端拒绝就如实报错。
 * 4. **切分支不覆盖工作区**：用 `git switch`，不带 `-f`；有冲突改动时 git 自己拒绝。
 * 5. **凭据不进界面**：远端地址交回之前抹掉用户名与令牌（`sanitizeRemoteUrl`）。
 *
 * 失败一律经业务失败码交回，不抛出。
 */

import {spawn} from "node:child_process";

import {eventSource, provideRemote} from "@notnotype/nb-plugin-sdk";
import {workspaceFilesKey} from "@notnotype/nb-plugin-sdk/files";
import {settingsKey} from "@notnotype/nb-plugin-sdk/settings";

import {authorEmail, authorName, historyLimit, plugin, pullMode, repoContract} from "../shared/contracts";
import type {GitHistory, GitStatus} from "../shared/contracts";
import {graphWidth, layoutGraph, LOG_FORMAT, parseLog} from "../shared/git-graph";
import {classifyFailure, sanitizeRemoteUrl} from "../shared/git-remote";
import {BRANCH_FORMAT, parseBranches, parseStatus} from "../shared/git-status";

/** 跑一次 git 的结果；`missing` 表示这台机器上找不到 git。 */
interface GitRun {
    readonly code: number;
    readonly stdout: string;
    readonly stderr: string;
    readonly missing: boolean;
}

/** 一条业务失败：码加详情，方法里按码分支后再交给合同的 `fail`。 */
type GitFailureCode = "git-missing" | "no-remote" | "no-upstream" | "auth-failed" | "rejected" | "conflict" | "failed";
type GitFailure = {readonly ok: false; readonly code: GitFailureCode; readonly detail: {reason: string; output: string}};
type GitSuccess = {readonly ok: true; readonly value: GitStatus};
type GitOutcome = GitSuccess | GitFailure;

type HistoryOutcome = {readonly ok: true; readonly value: GitHistory} | {readonly ok: false; readonly code: "git-missing" | "failed"; readonly detail: {reason: string; output: string}};

/** 一次 git 调用最多等这么久。拉取大仓库时比本地操作久，给宽一点。 */
const GIT_TIMEOUT_MS = 60_000;

/**
 * 跑一条 git 命令，不经 shell。
 *
 * `GIT_TERMINAL_PROMPT=0` 与 `GCM_INTERACTIVE=never` 让缺凭据时立刻失败、不弹窗：这个进程没有终端，
 * 弹出来的凭据对话框没人点，请求会一直挂着。要登录由用户自己先在命令行里推一次。
 */
function runGit(cwd: string, args: ReadonlyArray<string>): Promise<GitRun> {
    return new Promise((resolve) => {
        let stdout = "";
        let stderr = "";
        let settled = false;
        const finish = (result: GitRun): void => {
            if (settled) return;
            settled = true;
            resolve(result);
        };
        const child = spawn("git", [...args], {
            cwd,
            windowsHide: true,
            shell: false,
            env: {...process.env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never", LC_ALL: "C"},
        });
        const timer = setTimeout(() => {
            child.kill();
            finish({code: -1, stdout, stderr: `git 超时（${String(GIT_TIMEOUT_MS)} ms）`, missing: false});
        }, GIT_TIMEOUT_MS);
        child.stdout.setEncoding("utf8");
        child.stderr.setEncoding("utf8");
        child.stdout.on("data", (chunk: string) => { stdout += chunk; });
        child.stderr.on("data", (chunk: string) => { stderr += chunk; });
        child.on("error", (error: NodeJS.ErrnoException) => {
            clearTimeout(timer);
            finish({code: -1, stdout, stderr: error.code === "ENOENT" ? "找不到 git 命令" : error.message, missing: error.code === "ENOENT"});
        });
        child.on("close", (code: number | null) => {
            clearTimeout(timer);
            finish({code: code ?? -1, stdout, stderr, missing: false});
        });
    });
}

/** 一条 git 失败的原因：优先 stderr，其次 stdout，都没有时给状态码。 */
function describe(result: GitRun): string {
    const text = (result.stderr || result.stdout).trim();
    return text === "" ? `git 退出码 ${String(result.code)}` : text;
}

function failed(reason: string, output: string): GitFailure {
    return {ok: false, code: "failed", detail: {reason, output}};
}

/** 把一次失败的 git 调用翻成业务失败；`fallback` 是认不出时用的码。 */
function failureOf(result: GitRun, fallback: GitFailureCode = "failed"): GitFailure {
    const output = `${result.stdout}\n${result.stderr}`.trim();
    const code = classifyFailure(output);
    return {ok: false, code: code === "failed" ? fallback : code, detail: {reason: describe(result), output}};
}


/** 读一次命令的原始字节：diff 与 blob 要按字节判断是不是二进制。 */
function runGitBytes(cwd: string, args: ReadonlyArray<string>): Promise<{code: number; stdout: Buffer; stderr: string; missing: boolean}> {
    return new Promise((resolve) => {
        const chunks: Buffer[] = [];
        let stderr = "";
        let settled = false;
        const finish = (result: {code: number; stdout: Buffer; stderr: string; missing: boolean}): void => {
            if (settled) return;
            settled = true;
            resolve(result);
        };
        const child = spawn("git", [...args], {
            cwd,
            windowsHide: true,
            shell: false,
            env: {...process.env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never", LC_ALL: "C"},
        });
        const timer = setTimeout(() => {
            child.kill();
            finish({code: -1, stdout: Buffer.concat(chunks), stderr: "git 超时", missing: false});
        }, GIT_TIMEOUT_MS);
        child.stdout.on("data", (chunk: Buffer) => { chunks.push(chunk); });
        child.stderr.setEncoding("utf8");
        child.stderr.on("data", (chunk: string) => { stderr += chunk; });
        child.on("error", (error: NodeJS.ErrnoException) => {
            clearTimeout(timer);
            finish({code: -1, stdout: Buffer.concat(chunks), stderr: error.message, missing: error.code === "ENOENT"});
        });
        child.on("close", (code: number | null) => {
            clearTimeout(timer);
            finish({code: code ?? -1, stdout: Buffer.concat(chunks), stderr, missing: false});
        });
    });
}

/**
 * 二进制判断：前 8 KB 里有没有 NUL。git 自己也用这个判据（`--numstat` 里二进制显示成 `-\t-\t`），
 * 这里直接看字节，免得再跑一条命令。
 */
function looksBinary(bytes: Buffer): boolean {
    const head = bytes.subarray(0, 8192);
    return head.includes(0);
}

/** 交回给界面之前截断：超大的文本会让一次远程调用把窗口卡住。 */
const DIFF_TEXT_LIMIT = 400_000;

/** 路径必须是相对作品目录的、不带 `..` 的写法：防止 `fileHistory` 被拿来读作品目录之外的东西。 */
function safeRelativePath(value: string): string | null {
    const path = value.replace(/\\/gu, "/").trim();
    if (path === "" || path.startsWith("/") || /^[A-Za-z]:/u.test(path)) return null;
    if (path.split("/").some(segment => segment === "" || segment === "." || segment === "..")) return null;
    return path;
}

export const gitBackendPlugin = plugin.definition([plugin.entry({
    location: "project",
    // 不写激活事件：有 remoteProvides，第一次有调用到达这个项目实例时内核按 onRemote 激活它。
    dependencies: [{key: workspaceFilesKey}, {key: settingsKey}],
    remoteProvides: [repoContract],
    activate: (context) => {
        const files = context.services.require(workspaceFilesKey);
        const settings = context.services.require(settingsKey);
        const changed = eventSource<GitStatus>();

        /** 作品目录的本机路径；取不到时为 null。 */
        async function projectRoot(): Promise<string | null> {
            const result = await files.readPath("project://");
            return result.ok ? result.value.path : null;
        }

        /** 读一次状态。`root` 为空时把取路径的失败当普通失败交回。 */
        async function readStatus(root: string | null): Promise<GitOutcome> {
            if (root === null) return failed("取不到作品目录", "");
            const inside = await runGit(root, ["rev-parse", "--is-inside-work-tree"]);
            if (inside.missing) return {ok: false, code: "git-missing", detail: {reason: describe(inside), output: inside.stderr}};
            if (inside.code !== 0 || inside.stdout.trim() !== "true") {
                return {
                    ok: true,
                    value: {root, repository: false, branch: "", upstream: "", ahead: 0, behind: 0, remoteUrl: "", files: [], branches: []},
                };
            }
            // 作品目录可能嵌在别的仓库里（例如整本书放在一个 git 仓库的子目录）。命令仍在这个目录里跑
            // （`add -A` 因此只暂存这一层），但 `root` 交回仓库根，界面上的路径才对得上。
            const toplevel = await runGit(root, ["rev-parse", "--show-toplevel"]);
            const shown = toplevel.code === 0 && toplevel.stdout.trim() !== "" ? toplevel.stdout.trim() : root;
            const status = await runGit(root, ["status", "--porcelain=v1", "-z", "--branch"]);
            if (status.code !== 0) return failed(describe(status), status.stderr);
            const parsed = parseStatus(status.stdout);
            const listed = await runGit(root, ["for-each-ref", `--format=${BRANCH_FORMAT}`, "refs/heads"]);
            const branches = listed.code === 0 ? parseBranches(listed.stdout) : [];
            // 远端地址：有 `origin` 就用它，没有时取第一个远端。
            const named = await runGit(root, ["remote", "get-url", "origin"]);
            const origin = named.code === 0 ? named.stdout.trim() : "";
            let remoteUrl = origin;
            if (remoteUrl === "") {
                const remotes = await runGit(root, ["remote"]);
                const first = remotes.code === 0 ? (remotes.stdout.split("\n")[0] ?? "").trim() : "";
                if (first !== "") {
                    const url = await runGit(root, ["remote", "get-url", first]);
                    remoteUrl = url.code === 0 ? url.stdout.trim() : "";
                }
            }
            return {
                ok: true,
                value: {
                    root: shown,
                    repository: true,
                    branch: parsed.branch,
                    upstream: parsed.upstream,
                    ahead: parsed.ahead,
                    behind: parsed.behind,
                    remoteUrl: sanitizeRemoteUrl(remoteUrl),
                    files: parsed.files,
                    branches,
                },
            };
        }

        /** 操作之后读状态并推一次；读失败就按失败交回。 */
        async function settle(): Promise<GitOutcome> {
            const after = await readStatus(await projectRoot());
            if (after.ok) changed.emit(after.value);
            return after;
        }

        /** 有没有远端；没有时统一报 `no-remote`。 */
        async function hasRemote(root: string): Promise<boolean> {
            const listed = await runGit(root, ["remote"]);
            return listed.code === 0 && listed.stdout.trim() !== "";
        }

        return {
            remote: [
                provideRemote(repoContract, () => ({
                    methods: {
                        status: async (_input, io) => {
                            const result = await readStatus(await projectRoot());
                            if (result.ok) return io.ok(result.value);
                            if (result.code === "git-missing") return io.fail("git-missing", result.detail);
                            return io.fail("failed", result.detail);
                        },
                        history: async ({all}, io) => {
                            const root = await projectRoot();
                            if (root === null) return io.fail("failed", {reason: "取不到作品目录", output: ""});
                            const limit = settings.get(historyLimit);
                            const args = ["log", `--pretty=format:${LOG_FORMAT}`, "--date=iso-strict"];
                            if (all) args.push("--all");
                            if (limit > 0) args.push(`--max-count=${String(limit)}`);
                            const logged = await runGit(root, args);
                            if (logged.missing) return io.fail("git-missing", {reason: describe(logged), output: logged.stderr});
                            // 空仓库时 `git log` 以 128 退出、说没有提交：那不是错误，是还没开始。
                            if (logged.code !== 0) {
                                const text = `${logged.stdout}${logged.stderr}`.toLowerCase();
                                if (text.includes("does not have any commits") || text.includes("unknown revision") || text.includes("bad default revision")) {
                                    return io.ok({commits: [], width: 1, truncated: false});
                                }
                                return io.fail("failed", {reason: describe(logged), output: logged.stderr});
                            }
                            const parsed = parseLog(logged.stdout);
                            const rows = layoutGraph(parsed);
                            return io.ok({commits: rows, width: graphWidth(rows), truncated: limit > 0 && rows.length >= limit});
                        },
                        fileHistory: async ({path}, io) => {
                            const root = await projectRoot();
                            if (root === null) return io.fail("failed", {reason: "取不到作品目录", output: ""});
                            const safe = safeRelativePath(path);
                            if (safe === null) return io.fail("failed", {reason: "文件路径不合法", output: ""});
                            // --follow 让改名前的历史也跟过来；-z 与 log 用同一套字段。
                            const logged = await runGit(root, ["log", "--follow", `--pretty=format:${LOG_FORMAT}`, "--", safe]);
                            if (logged.missing) return io.fail("git-missing", {reason: describe(logged), output: logged.stderr});
                            if (logged.code !== 0) {
                                const message = `${logged.stdout}${logged.stderr}`.toLowerCase();
                                if (message.includes("does not have any commits")) return io.ok({path: safe, commits: [], width: 1});
                                return io.fail("failed", {reason: describe(logged), output: logged.stderr});
                            }
                            const rows = layoutGraph(parseLog(logged.stdout));
                            return io.ok({path: safe, commits: rows, width: graphWidth(rows)});
                        },
                        fileDiff: async ({hash, path}, io) => {
                            const root = await projectRoot();
                            if (root === null) return io.fail("failed", {reason: "取不到作品目录", output: ""});
                            const safe = safeRelativePath(path);
                            if (safe === null) return io.fail("failed", {reason: "文件路径不合法", output: ""});
                            // 改前：这次提交的父提交里的版本；根提交没有父，就是空文件。
                            const parent = await runGit(root, ["rev-parse", `${hash}^`]);
                            const before = parent.code === 0
                                ? await runGitBytes(root, ["show", `${hash}^:${safe}`])
                                : {code: 1, stdout: Buffer.alloc(0), stderr: "", missing: false};
                            const after = await runGitBytes(root, ["show", `${hash}:${safe}`]);
                            if (after.missing) return io.fail("git-missing", {reason: "找不到 git 命令", output: ""});
                            // 这次提交里没有这个文件（例如它在别的提交里）：两头都空，界面上说“没有内容”。
                            const beforeBytes = before.code === 0 ? before.stdout : Buffer.alloc(0);
                            const afterBytes = after.code === 0 ? after.stdout : Buffer.alloc(0);
                            const binary = looksBinary(beforeBytes) || looksBinary(afterBytes);
                            const beforeText = binary ? "" : beforeBytes.toString("utf8").slice(0, DIFF_TEXT_LIMIT);
                            const afterText = binary ? "" : afterBytes.toString("utf8").slice(0, DIFF_TEXT_LIMIT);
                            return io.ok({path: safe, hash, before: beforeText, after: afterText, binary});
                        },
                        stage: async ({paths, staged}, io) => {
                            const root = await projectRoot();
                            if (root === null) return io.fail("failed", {reason: "取不到作品目录", output: ""});
                            const safe: string[] = [];
                            for (const item of paths) {
                                const clean = safeRelativePath(item);
                                if (clean === null) return io.fail("failed", {reason: `文件路径不合法：${item}`, output: ""});
                                safe.push(clean);
                            }
                            // 加进暂存区用 git add；移出用 git restore --staged（新仓库还没有 HEAD 时它会失败，退回 rm --cached）。
                            const args = staged ? ["add", "--", ...safe] : ["restore", "--staged", "--", ...safe];
                            const applied = await runGit(root, args);
                            if (applied.missing) return io.fail("git-missing", {reason: describe(applied), output: applied.stderr});
                            if (applied.code !== 0) {
                                if (!staged) {
                                    const fallback = await runGit(root, ["rm", "--cached", "-r", "--quiet", "--", ...safe]);
                                    if (fallback.code === 0) {
                                        const settled = await settle();
                                        if (!settled.ok) {
                                            if (settled.code === "git-missing") return io.fail("git-missing", settled.detail);
                                            return io.fail("failed", settled.detail);
                                        }
                                        return io.ok(settled.value);
                                    }
                                }
                                return io.fail("failed", {reason: describe(applied), output: applied.stderr});
                            }
                            const after = await settle();
                            if (!after.ok) {
                                if (after.code === "git-missing") return io.fail("git-missing", after.detail);
                                return io.fail("failed", after.detail);
                            }
                            return io.ok(after.value);
                        },
                        commit: async ({message}, io) => {
                            const before = await readStatus(await projectRoot());
                            if (!before.ok) {
                                if (before.code === "git-missing") return io.fail("git-missing", before.detail);
                                return io.fail("failed", before.detail);
                            }
                            if (!before.value.repository) return io.fail("failed", {reason: "这个作品还不是 git 仓库，先初始化", output: ""});
                            // 在作品目录里跑，不用交回去给界面看的仓库根：作品嵌在别人的仓库里时只提交这一层。
                            const root = (await projectRoot()) ?? before.value.root;
                            // 暂存区里有东西时只提交暂存区（VS Code 的行为）；空的话把全部改动加进来再提交。
                            const hasStaged = before.value.files.some(file => file.staged);
                            if (!hasStaged) {
                                const added = await runGit(root, ["add", "-A"]);
                                if (added.missing) return io.fail("git-missing", {reason: describe(added), output: added.stderr});
                                if (added.code !== 0) return io.fail("failed", {reason: describe(added), output: added.stderr});
                            }
                            const args = ["commit", "-m", message];
                            // 设置里填了作者就用它；没填时交给 git 自己的 user.name / user.email。
                            const name = settings.get(authorName).trim();
                            const email = settings.get(authorEmail).trim();
                            if (name !== "" && email !== "") args.push("--author", `${name} <${email}>`);
                            const committed = await runGit(root, args);
                            if (committed.code !== 0) {
                                const text = `${committed.stdout}${committed.stderr}`.toLowerCase();
                                if (text.includes("nothing to commit") || text.includes("nothing added")) {
                                    return io.fail("nothing-to-commit", {reason: "没有要提交的改动", output: committed.stdout.trim()});
                                }
                                return io.fail("failed", {reason: describe(committed), output: committed.stderr});
                            }
                            const after = await settle();
                            if (!after.ok) {
                                if (after.code === "git-missing") return io.fail("git-missing", after.detail);
                                return io.fail("failed", after.detail);
                            }
                            return io.ok(after.value);
                        },
                        init: async (_input, io) => {
                            const root = await projectRoot();
                            if (root === null) return io.fail("failed", {reason: "取不到作品目录", output: ""});
                            // 显式 `-b main`：git 自己的缺省分支名随安装而变（老版本是 master），
                            // 作品这种新仓库没有历史包袱，统一从 main 开始。
                            const initialized = await runGit(root, ["init", "-b", "main"]);
                            if (initialized.missing) return io.fail("git-missing", {reason: describe(initialized), output: initialized.stderr});
                            if (initialized.code !== 0) return io.fail("failed", {reason: describe(initialized), output: initialized.stderr});
                            // 作品目录里的 .nbook 是应用自己的状态库（含 storage.sqlite），不该进版本库。
                            // 走文件服务写，写入来源记为这个插件；已经有了就不动。
                            const existing = await files.read("project://.gitignore");
                            if (!existing.ok) {
                                await files.write("project://.gitignore", ".nbook/\n", {expect: "absent"});
                            }
                            const after = await settle();
                            if (!after.ok) {
                                if (after.code === "git-missing") return io.fail("git-missing", after.detail);
                                return io.fail("failed", after.detail);
                            }
                            return io.ok(after.value);
                        },
                        switchBranch: async ({name}, io) => {
                            const root = await projectRoot();
                            if (root === null) return io.fail("failed", {reason: "取不到作品目录", output: ""});
                            // 不带 -f：工作区有冲突改动时 git 自己拒绝，不覆盖没提交的东西。
                            const switched = await runGit(root, ["switch", name]);
                            if (switched.missing) return io.fail("git-missing", {reason: describe(switched), output: switched.stderr});
                            if (switched.code !== 0) {
                                const text = `${switched.stdout}${switched.stderr}`.toLowerCase();
                                if (text.includes("did not match any file") || text.includes("no branch named") || text.includes("invalid reference")) {
                                    return io.fail("no-such-branch", {reason: `没有分支 ${name}`, output: switched.stderr.trim()});
                                }
                                return io.fail("failed", {reason: describe(switched), output: switched.stderr});
                            }
                            const after = await settle();
                            if (!after.ok) {
                                if (after.code === "git-missing") return io.fail("git-missing", after.detail);
                                return io.fail("failed", after.detail);
                            }
                            return io.ok(after.value);
                        },
                        renameBranch: async ({from, to}, io) => {
                            const root = await projectRoot();
                            if (root === null) return io.fail("failed", {reason: "取不到作品目录", output: ""});
                            // `git branch -m 旧名 新名`：重命名当前分支时 HEAD 自动跟过去。
                            const renamed = await runGit(root, ["branch", "-m", from, to]);
                            if (renamed.missing) return io.fail("git-missing", {reason: describe(renamed), output: renamed.stderr});
                            if (renamed.code !== 0) {
                                const message = `${renamed.stdout}${renamed.stderr}`.toLowerCase();
                                if (message.includes("already exists")) return io.fail("exists", {reason: `已经有分支 ${to}`, output: renamed.stderr.trim()});
                                if (message.includes("not a valid branch name")) return io.fail("invalid-name", {reason: `“${to}”不是合法的分支名`, output: renamed.stderr.trim()});
                                if (message.includes("no branch named") || message.includes("not found")) return io.fail("no-such-branch", {reason: `没有分支 ${from}`, output: renamed.stderr.trim()});
                                return io.fail("failed", {reason: describe(renamed), output: renamed.stderr});
                            }
                            const after = await settle();
                            if (!after.ok) {
                                if (after.code === "git-missing") return io.fail("git-missing", after.detail);
                                return io.fail("failed", after.detail);
                            }
                            return io.ok(after.value);
                        },
                        createBranch: async ({name, checkout}, io) => {
                            const root = await projectRoot();
                            if (root === null) return io.fail("failed", {reason: "取不到作品目录", output: ""});
                            // 分支名交给 git 自己校验：它认得比正则全（`..`、`~`、结尾的 `/` 之类）。
                            const args = checkout ? ["switch", "-c", name] : ["branch", name];
                            const created = await runGit(root, args);
                            if (created.missing) return io.fail("git-missing", {reason: describe(created), output: created.stderr});
                            if (created.code !== 0) {
                                const text = `${created.stdout}${created.stderr}`.toLowerCase();
                                if (text.includes("already exists")) return io.fail("exists", {reason: `分支 ${name} 已经存在`, output: created.stderr.trim()});
                                if (text.includes("not a valid branch name") || text.includes("not a valid object name")) {
                                    return io.fail("invalid-name", {reason: `“${name}”不是合法的分支名`, output: created.stderr.trim()});
                                }
                                return io.fail("failed", {reason: describe(created), output: created.stderr});
                            }
                            const after = await settle();
                            if (!after.ok) {
                                if (after.code === "git-missing") return io.fail("git-missing", after.detail);
                                return io.fail("failed", after.detail);
                            }
                            return io.ok(after.value);
                        },
                        setRemote: async ({url}, io) => {
                            const root = await projectRoot();
                            if (root === null) return io.fail("failed", {reason: "取不到作品目录", output: ""});
                            const status = await readStatus(root);
                            if (!status.ok) {
                                if (status.code === "git-missing") return io.fail("git-missing", status.detail);
                                return io.fail("failed", status.detail);
                            }
                            if (!status.value.repository) return io.fail("failed", {reason: "这个作品还不是 git 仓库，先初始化", output: ""});
                            // 地址先过一遍白名单：只认 http(s)、ssh、git 与 scp 形式的 host:path。
                            // 别的一律拒绝 —— `ext::sh -c ...` 这类 git 的传输协议能执行命令。
                            const clean = url.trim();
                            const allowed = /^(https?:\/\/|ssh:\/\/|git:\/\/|git@[^:/]+:)/iu.test(clean);
                            if (!allowed) {
                                return io.fail("failed", {reason: "只支持 http(s)://、ssh://、git:// 与 git@host:path 这几种远端地址", output: ""});
                            }
                            const named = await runGit(root, ["remote", "get-url", "origin"]);
                            const args = named.code === 0 ? ["remote", "set-url", "origin", clean] : ["remote", "add", "origin", clean];
                            const applied = await runGit(root, args);
                            if (applied.missing) return io.fail("git-missing", {reason: describe(applied), output: applied.stderr});
                            if (applied.code !== 0) return io.fail("failed", failureOf(applied).detail);
                            const after = await settle();
                            if (!after.ok) {
                                if (after.code === "git-missing") return io.fail("git-missing", after.detail);
                                return io.fail("failed", after.detail);
                            }
                            return io.ok(after.value);
                        },
                        fetch: async (_input, io) => {
                            const root = await projectRoot();
                            if (root === null) return io.fail("failed", {reason: "取不到作品目录", output: ""});
                            if (!(await hasRemote(root))) return io.fail("no-remote", {reason: "这个作品还没有远端仓库，先填一个地址", output: ""});
                            const fetched = await runGit(root, ["fetch", "--all", "--prune"]);
                            if (fetched.missing) return io.fail("git-missing", {reason: describe(fetched), output: fetched.stderr});
                            if (fetched.code !== 0) {
                                const failure = failureOf(fetched);
                                // 取回只区分“要登录”与“别的失败”：其余原因原样放在详情里给人看。
                                if (failure.code === "auth-failed") return io.fail("auth-failed", failure.detail);
                                return io.fail("failed", failure.detail);
                            }
                            const after = await settle();
                            if (!after.ok) {
                                if (after.code === "git-missing") return io.fail("git-missing", after.detail);
                                return io.fail("failed", after.detail);
                            }
                            return io.ok(after.value);
                        },
                        pull: async (_input, io) => {
                            const root = await projectRoot();
                            if (root === null) return io.fail("failed", {reason: "取不到作品目录", output: ""});
                            if (!(await hasRemote(root))) return io.fail("no-remote", {reason: "这个作品还没有远端仓库，先填一个地址", output: ""});
                            // 缺省只做快进：不能快进时 git 自己拒绝，不会替你合出一堆冲突。
                            const mode = settings.get(pullMode);
                            const args = mode === "rebase" ? ["pull", "--rebase", "--autostash"] : mode === "merge" ? ["pull", "--no-rebase"] : ["pull", "--ff-only"];
                            const pulled = await runGit(root, args);
                            if (pulled.missing) return io.fail("git-missing", {reason: describe(pulled), output: pulled.stderr});
                            if (pulled.code !== 0) {
                                const failure = failureOf(pulled, "conflict");
                                if (failure.code === "auth-failed") return io.fail("auth-failed", failure.detail);
                                if (failure.code === "no-upstream") return io.fail("no-upstream", failure.detail);
                                if (failure.code === "no-remote") return io.fail("no-remote", failure.detail);
                                if (failure.code === "conflict") return io.fail("conflict", failure.detail);
                                return io.fail("failed", failure.detail);
                            }
                            const after = await settle();
                            if (!after.ok) {
                                if (after.code === "git-missing") return io.fail("git-missing", after.detail);
                                return io.fail("failed", after.detail);
                            }
                            return io.ok(after.value);
                        },
                        push: async (_input, io) => {
                            const root = await projectRoot();
                            if (root === null) return io.fail("failed", {reason: "取不到作品目录", output: ""});
                            if (!(await hasRemote(root))) return io.fail("no-remote", {reason: "这个作品还没有远端仓库，先填一个地址", output: ""});
                            // 没有上游时把当前分支推上去并设上游；有上游就照 git 的配置推。
                            const upstream = await runGit(root, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}"]);
                            const args = upstream.code === 0 && upstream.stdout.trim() !== "" ? ["push"] : ["push", "-u", "origin", "HEAD"];
                            const pushed = await runGit(root, args);
                            if (pushed.missing) return io.fail("git-missing", {reason: describe(pushed), output: pushed.stderr});
                            if (pushed.code !== 0) {
                                const failure = failureOf(pushed, "rejected");
                                if (failure.code === "auth-failed") return io.fail("auth-failed", failure.detail);
                                if (failure.code === "rejected") return io.fail("rejected", failure.detail);
                                return io.fail("failed", failure.detail);
                            }
                            const after = await settle();
                            if (!after.ok) {
                                if (after.code === "git-missing") return io.fail("git-missing", after.detail);
                                return io.fail("failed", after.detail);
                            }
                            return io.ok(after.value);
                        },
                    },
                    events: {changed},
                })),
            ],
        };
    },
})]);