/**
 * 提交图排版与分支解析的测试。`bun test` 直接跑，不需要 NeuroBook。
 */

import {expect, test} from "bun:test";

import {graphWidth, layoutGraph, parseLog} from "../shared/git-graph";
import {parseBranches} from "../shared/git-status";

const US = "\u001f";
const commit = (hash: string, parents: string[], subject = hash): string =>
    [hash, hash.slice(0, 7), "lemonsleet", "2026-12-10T16:00:00+08:00", parents.join(" "), "", subject].join(US);

test("线性历史：一直只有一条车道", () => {
    const rows = layoutGraph(parseLog([commit("c3", ["c2"]), commit("c2", ["c1"]), commit("c1", [])].join("\n")));
    expect(rows.map(r => r.lane)).toEqual([0, 0, 0]);
    expect(rows.map(r => r.lanesBelow.length)).toEqual([1, 1, 0]);
    expect(graphWidth(rows)).toBe(1);
});

test("合并：第二个父提交开出一条新车道，之后各走各的", () => {
    // m 合并了 a 与 b；a 那条继续往下，b 那条在下一行出现。
    const log = [
        commit("m", ["a", "b"]),
        commit("a", ["a0"]),
        commit("b", ["b0"]),
        commit("a0", []),
        commit("b0", []),
    ].join("\n");
    const rows = layoutGraph(parseLog(log));
    expect(rows[0]?.lane).toBe(0);
    expect(rows[0]?.parentLanes).toEqual([0, 1]);
    // b 在第二条车道上
    expect(rows[2]?.lane).toBe(1);
    expect(graphWidth(rows)).toBe(2);
});

test("根提交之后车道收口", () => {
    const rows = layoutGraph(parseLog(commit("only", [])));
    expect(rows[0]?.lanesBelow).toEqual([]);
    expect(rows[0]?.parentLanes).toEqual([]);
});

test("--all 时另一条分支的顶端单独开一条车道", () => {
    // 两个互不相干的顶端：第一个占车道 0，第二个不在任何车道里，新开一条。
    const log = [commit("x", ["x0"]), commit("y", ["y0"]), commit("x0", []), commit("y0", [])].join("\n");
    const rows = layoutGraph(parseLog(log));
    expect(rows[0]?.lane).toBe(0);
    expect(rows[1]?.lane).toBe(1);
});

test("解析：字段不全的行跳过", () => {
    expect(parseLog("只\u001f两个")).toEqual([]);
    expect(parseLog("")).toEqual([]);
});

test("解析：父提交为空表示根提交", () => {
    const parsed = parseLog(commit("abc", []));
    expect(parsed[0]?.parents).toEqual([]);
    expect(parsed[0]?.subject).toBe("abc");
});

test("解析：合并提交有多个父", () => {
    const parsed = parseLog(commit("m", ["a", "b"]));
    expect(parsed[0]?.parents).toEqual(["a", "b"]);
});

test("分支：当前分支排最前，跟踪情况解析成领先/落后", () => {
    // 分支表用 NUL 分隔（for-each-ref 不认 %x1f，见 BRANCH_FORMAT 的注释）。
    const NUL = "\u0000";
    const raw = [
        "main" + NUL + "origin/main" + NUL + "[ahead 2]" + NUL + "*",
        "feature" + NUL + "" + NUL + "" + NUL + "",
        "old" + NUL + "origin/old" + NUL + "[gone]" + NUL + "",
    ].join("\n");
    const branches = parseBranches(raw);
    expect(branches[0]).toEqual({name: "main", current: true, upstream: "origin/main", ahead: 2, behind: 0});
    expect(branches[1]).toEqual({name: "feature", current: false, upstream: "", ahead: 0, behind: 0});
    // 上游被删：按没有上游算
    expect(branches[2]).toEqual({name: "old", current: false, upstream: "", ahead: 0, behind: 0});
});

test("分支：没有分支时给空表", () => {
    expect(parseBranches("")).toEqual([]);
});

test("分支：真实输出（NUL 分隔，取自本机 git 2.51）", () => {
    // git for-each-ref --format="%(refname:short)%00%(upstream:short)%00%(upstream:track)%00%(HEAD)" refs/heads
    const raw = "master\u0000origin/master\u0000\u0000*\n";
    expect(parseBranches(raw)).toEqual([
        {name: "master", current: true, upstream: "origin/master", ahead: 0, behind: 0},
    ]);
});

test("分支：字面量 %x1f 不会被当成分隔符", () => {
    // for-each-ref 不认 %x1f，会原样输出；整行只有一个字段，必须被跳过，
    // 而不是解析出一个叫 "master%x1forigin/master" 的分支。
    expect(parseBranches("master%x1forigin/master%x1f%x1f*")).toEqual([]);
});