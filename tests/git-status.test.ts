/**
 * 状态解析与远端地址的测试。`bun test` 直接跑，不需要 NeuroBook。
 *
 * 带“真实输出”的几条用的是真机 `git status --porcelain=v1 -z --branch` 的结果（git 2.51 / Windows），原样粘进来，
 * 免得解析规则只是照着文档写的。
 */

import {expect, test} from "bun:test";

import {classifyFailure, sanitizeRemoteUrl} from "../shared/git-remote";
import {parseBranch, parseStatus} from "../shared/git-status";

test("空仓库：只有分支行", () => {
    expect(parseStatus("## No commits yet on main\0")).toEqual({
        branch: "main", upstream: "", ahead: 0, behind: 0, files: [],
    });
});

test("分支行与几处改动", () => {
    const raw = "## main...origin/main [ahead 1]\0 M 第一章.md\0?? 草稿/新章.md\0";
    const parsed = parseStatus(raw);
    expect(parsed.branch).toBe("main");
    expect(parsed.upstream).toBe("origin/main");
    expect(parsed.ahead).toBe(1);
    expect(parsed.behind).toBe(0);
    expect(parsed.files).toEqual([
        {path: "第一章.md", index: " ", worktree: "M", staged: false},
        {path: "草稿/新章.md", index: "?", worktree: "?", staged: false},
    ]);
});

test("改名只留新路径", () => {
    const raw = "## main\0R  新名.md\0旧名.md\0";
    expect(parseStatus(raw).files).toEqual([{path: "新名.md", index: "R", worktree: " ", staged: true}]);
});

test("空输出不炸", () => {
    expect(parseStatus("")).toEqual({branch: "", upstream: "", ahead: 0, behind: 0, files: []});
});

test("真实输出：还没提交过的仓库，中文路径不转义", () => {
    const raw = "## No commits yet on master\0?? .gitignore\0?? 第一章.md\0";
    expect(parseStatus(raw)).toEqual({
        branch: "master", upstream: "", ahead: 0, behind: 0,
        files: [
            {path: ".gitignore", index: "?", worktree: "?", staged: false},
            {path: "第一章.md", index: "?", worktree: "?", staged: false},
        ],
    });
});

test("真实输出：提交之后工作区干净", () => {
    expect(parseStatus("## master\0")).toEqual({branch: "master", upstream: "", ahead: 0, behind: 0, files: []});
});

test("有上游：ahead 与 behind 同时出现", () => {
    expect(parseBranch("main...origin/main [ahead 2, behind 3]")).toEqual({branch: "main", upstream: "origin/main", ahead: 2, behind: 3});
});

test("只有 behind", () => {
    expect(parseBranch("master...origin/master [behind 5]")).toEqual({branch: "master", upstream: "origin/master", ahead: 0, behind: 5});
});

test("上游被删（gone）按没有上游算", () => {
    expect(parseBranch("main...origin/main [gone]")).toEqual({branch: "main", upstream: "", ahead: 0, behind: 0});
});

test("游离 HEAD", () => {
    expect(parseBranch("HEAD (no branch)")).toEqual({branch: "", upstream: "", ahead: 0, behind: 0});
});

test("远端地址里的令牌被抹掉", () => {
    expect(sanitizeRemoteUrl("https://lemonsleet:ghp_secret@github.com/a/b.git")).toBe("https://github.com/a/b.git");
    expect(sanitizeRemoteUrl("https://user@github.com/a/b.git")).toBe("https://github.com/a/b.git");
    expect(sanitizeRemoteUrl("git@github.com:a/b.git")).toBe("git@github.com:a/b.git");
    expect(sanitizeRemoteUrl("https://github.com/a/b.git")).toBe("https://github.com/a/b.git");
    expect(sanitizeRemoteUrl("  https://github.com/a/b.git  ")).toBe("https://github.com/a/b.git");
    expect(sanitizeRemoteUrl("E:\\书\\某部作品")).toBe("E:\\书\\某部作品");
});

test("失败原因认得出认证、被拒、冲突与没有上游", () => {
    expect(classifyFailure("remote: Invalid username or password.\nfatal: Authentication failed for 'https://github.com/a/b.git/'")).toBe("auth-failed");
    expect(classifyFailure("fatal: could not read Username for 'https://github.com': terminal prompts disabled")).toBe("auth-failed");
    expect(classifyFailure("git@github.com: Permission denied (publickey).")).toBe("auth-failed");
    expect(classifyFailure(" ! [rejected]        main -> main (non-fast-forward)")).toBe("rejected");
    expect(classifyFailure("hint: Updates were rejected because the remote contains work that you do not have locally.")).toBe("rejected");
    expect(classifyFailure("CONFLICT (content): Merge conflict in 第一章.md")).toBe("conflict");
    expect(classifyFailure("fatal: Not possible to fast-forward, aborting.")).toBe("conflict");
    expect(classifyFailure("fatal: The current branch main has no upstream branch.")).toBe("no-upstream");
    expect(classifyFailure("fatal: 'origin' does not appear to be a git repository")).toBe("no-remote");
    expect(classifyFailure("fatal: 别的问题")).toBe("failed");
});