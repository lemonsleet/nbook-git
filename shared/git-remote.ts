/**
 * 远端地址与 git 失败原因的纯函数。入口只做接线，这两段用 `bun test` 直接测。
 */

/**
 * 抹掉 URL 里的凭据：`https://user:token@github.com/a/b.git` → `https://github.com/a/b.git`。
 *
 * 地址要显示在界面上，也可能进日志，令牌不能跟着出去。认不出形状的（本地路径、`git@host:x`）原样返回。
 */
export function sanitizeRemoteUrl(url: string): string {
    const trimmed = url.trim();
    const scheme = /^([a-z][a-z0-9+.-]*):\/\//iu.exec(trimmed);
    if (scheme === null) return trimmed;
    const rest = trimmed.slice(scheme[0].length);
    const slash = rest.indexOf("/");
    const authority = slash === -1 ? rest : rest.slice(0, slash);
    const tail = slash === -1 ? "" : rest.slice(slash);
    const at = authority.lastIndexOf("@");
    const clean = at === -1 ? authority : authority.slice(at + 1);
    return `${scheme[1] ?? "https"}://${clean}${tail}`;
}

/** 一次 git 失败该归到哪个业务码。按 git 的英文 stderr 判断，认不出就是 `failed`。 */
export type RemoteFailureCode = "auth-failed" | "rejected" | "conflict" | "no-upstream" | "no-remote" | "failed";

/**
 * 认几种常见的失败：
 * - 认证：`Authentication failed`、`could not read Username`、`Permission denied (publickey)`、`403`；
 * - 推送被拒：`[rejected]`、`non-fast-forward`、`fetch first`；
 * - 拉取冲突：`CONFLICT`、`could not apply`、`not possible to fast-forward`；
 * - 没有上游：`no upstream branch`、`has no upstream`。
 */
export function classifyFailure(output: string): RemoteFailureCode {
    const text = output.toLowerCase();
    if (/authentication failed|could not read username|could not read password|permission denied \(publickey\)|terminal prompts disabled|\b403\b|invalid username or password|bad credentials/u.test(text)) return "auth-failed";
    if (/\[rejected\]|non-fast-forward|fetch first|failed to push some refs|updates were rejected|\[remote rejected\]/u.test(text)) return "rejected";
    if (/\bconflict\b|could not apply|not possible to fast-forward|merge conflict/u.test(text)) return "conflict";
    if (/no upstream branch|has no upstream branch|no tracking information/u.test(text)) return "no-upstream";
    if (/does not appear to be a git repository|no such remote|'origin' does not appear/u.test(text)) return "no-remote";
    return "failed";
}
