/**
 * `git status --porcelain=v1 -z --branch` 的解析。纯函数放在这里：入口只做接线，这一段用 `bun test` 直接测。
 */

import type {GitBranch, GitFile} from "./contracts";

export interface ParsedBranch {
    /** 当前分支名；游离 HEAD 时为空。 */
    readonly branch: string;
    /** 上游的短名，例如 `origin/main`；没有上游时为空。 */
    readonly upstream: string;
    readonly ahead: number;
    readonly behind: number;
}

export interface ParsedStatus extends ParsedBranch {
    readonly files: GitFile[];
}

/**
 * 分支行：`main...origin/main [ahead 1, behind 2]`。
 *
 * 空仓库是 `No commits yet on main`；游离 HEAD 是 `HEAD (no branch)`；没有上游时只有分支名（`main`）。
 * 方括号里只会有 `ahead`、`behind` 与 `gone`（上游被删），`gone` 按没有上游处理。
 */
export function parseBranch(line: string): ParsedBranch {
    const text = line.trim();
    const bracket = /\[([^\]]*)\]$/u.exec(text);
    const head = bracket === null ? text : text.slice(0, bracket.index).trim();
    const counts = bracket === null ? "" : (bracket[1] ?? "");
    const ahead = /ahead (\d+)/u.exec(counts);
    const behind = /behind (\d+)/u.exec(counts);
    const gone = /\bgone\b/u.test(counts);

    const dots = head.indexOf("...");
    if (dots === -1) {
        // 没有上游：要么只有分支名，要么是 "No commits yet on main" 这种说明句。
        const noCommits = /^No commits yet on (.+)$/u.exec(head);
        if (noCommits !== null) return {branch: noCommits[1] ?? "", upstream: "", ahead: 0, behind: 0};
        if (head.startsWith("HEAD (no branch)")) return {branch: "", upstream: "", ahead: 0, behind: 0};
        return {branch: head, upstream: "", ahead: 0, behind: 0};
    }
    return {
        branch: head.slice(0, dots),
        upstream: gone ? "" : head.slice(dots + 3),
        ahead: ahead === null ? 0 : Number(ahead[1]),
        behind: behind === null ? 0 : Number(behind[1]),
    };
}

/**
 * `-z` 让路径不带引号与转义，也免得中文路径被 core.quotepath 转成八进制；记录之间用 NUL 分隔。
 * 改名与复制在 `-z` 下把原路径作为下一条记录跟着来，跳过它、只留新路径。
 */
export function parseStatus(raw: string): ParsedStatus {
    const parts = raw.split("\0");
    const files: GitFile[] = [];
    let branchLine = "";
    for (let index = 0; index < parts.length; index += 1) {
        const entry = parts[index] ?? "";
        if (entry === "") continue;
        if (entry.startsWith("## ")) {
            branchLine = entry.slice(3);
            continue;
        }
        if (entry.length < 4) continue;
        const staged = entry.slice(0, 1);
        const unstaged = entry.slice(1, 2);
        const path = entry.slice(3);
        // X 列是空格（未跟踪是 ?）表示还没进暂存区；其余（A/M/D/R/C）都在暂存区里。
        files.push({path, index: staged, worktree: unstaged, staged: staged !== " " && staged !== "?"});
        if (staged === "R" || staged === "C" || unstaged === "R" || unstaged === "C") index += 1;
    }
    return {...parseBranch(branchLine), files};
}
/**
 * `git for-each-ref` 用的格式：本地分支名、上游短名、跟踪情况、是不是当前分支。
 *
 * **分隔符必须用 `%00`，不能用 `%x1f`**：`%x1f` 是 `git log --pretty` 的写法，`for-each-ref` 不认，
 * 会原样输出字面的 `%x1f`（实测 git 2.51 / Windows），于是整行被当成一个字段、分支表永远是空的。
 * `%00` 两种命令都认，而且 ref 名里不可能有 NUL。
 */
export const BRANCH_FORMAT = "%(refname:short)%00%(upstream:short)%00%(upstream:track)%00%(HEAD)";

/**
 * 解析 `git for-each-ref --format=<BRANCH_FORMAT> refs/heads`。
 *
 * 跟踪情况是 `[ahead 1, behind 2]` 这样的串，空串表示与上游一致，`[gone]` 表示上游被删（按没有上游算）。
 * `%(HEAD)` 在跟踪情况之后，是 `*`（当前分支）或空。
 */
export function parseBranches(raw: string): GitBranch[] {
    const branches: GitBranch[] = [];
    for (const line of raw.split("\n")) {
        if (line === "") continue;
        const parts = line.split("\u0000");
        if (parts.length < 4) continue;
        const name = parts[0] ?? "";
        if (name === "") continue;
        const upstream = parts[1] ?? "";
        const track = parts[2] ?? "";
        const ahead = /ahead (\d+)/u.exec(track);
        const behind = /behind (\d+)/u.exec(track);
        const gone = /\bgone\b/u.test(track);
        branches.push({
            name,
            current: (parts[3] ?? "").trim() === "*",
            upstream: gone ? "" : upstream,
            ahead: ahead === null ? 0 : Number(ahead[1]),
            behind: behind === null ? 0 : Number(behind[1]),
        });
    }
    // 当前分支排最前，其余按名字。
    return branches.sort((left, right) => (left.current === right.current ? left.name.localeCompare(right.name) : left.current ? -1 : 1));
}