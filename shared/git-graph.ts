/**
 * `git log` 的解析与提交图的排版。纯函数放在这里：入口只做接线，这一段用 `bun test` 直接测。
 *
 * 排版照 git 自己的思路：维护一组“车道”，每条车道记着它下一个等着的提交哈希。遇到一个提交时，它要么在已有车道里
 * （说明它就是那条车道等的那个），要么新开一条。它的第一个父提交接管这条车道（所以主干是一条直线往下），其余父提交
 * 各占一条新车道 —— 这就是合并处出现的分叉。
 *
 * 车道数组里的空位不压缩：压缩会让同一行在“上方”与“下方”的坐标系里错位，画出来的线会歪。只把末尾的空车道剪掉。
 */

export interface RawCommit {
    readonly hash: string;
    readonly short: string;
    readonly author: string;
    readonly date: string;
    readonly parents: readonly string[];
    readonly refs: string;
    readonly subject: string;
}

/** 排好版的一行：字段与清单里的 `CommitSchema` 一一对应（数组写成可变的，清单里没有 readonly）。 */
export interface GraphRow {
    readonly hash: string;
    readonly short: string;
    readonly author: string;
    readonly date: string;
    readonly subject: string;
    readonly refs: string;
    readonly parents: string[];
    /** 这个提交的圆点在第几条车道。 */
    readonly lane: number;
    /** 这一行上方哪些车道是活的。 */
    readonly lanesAbove: boolean[];
    /** 这一行下方哪些车道是活的。 */
    readonly lanesBelow: boolean[];
    /** 每个父提交所在的车道（找不到的父提交不在里面：浅克隆时常见）。 */
    readonly parentLanes: number[];
}

/** `git log` 用的格式：字段用 US（0x1f）分隔，每条提交一行。 */
export const LOG_FORMAT = "%H%x1f%h%x1f%an%x1f%aI%x1f%P%x1f%D%x1f%s";

/** 解析 `git log --pretty=format:<LOG_FORMAT>` 的输出。空行跳过；字段不全的行跳过（不认识的格式）。 */
export function parseLog(raw: string): RawCommit[] {
    const commits: RawCommit[] = [];
    for (const line of raw.split("\n")) {
        if (line === "") continue;
        const parts = line.split("\u001f");
        if (parts.length < 7) continue;
        commits.push({
            hash: parts[0] ?? "",
            short: parts[1] ?? "",
            author: parts[2] ?? "",
            date: parts[3] ?? "",
            parents: (parts[4] ?? "").split(" ").filter(part => part !== ""),
            refs: parts[5] ?? "",
            subject: parts[6] ?? "",
        });
    }
    return commits;
}

/**
 * 把一串提交排成图。
 *
 * 输入按 git log 的顺序（新的在前）；`parentLanes` 与两条车道数组都是这一行**处理完之后**的坐标系，所以前端可以直接
 * 用同一套列宽画竖线与斜线。
 */
export function layoutGraph(commits: ReadonlyArray<RawCommit>): GraphRow[] {
    const lanes: (string | null)[] = [];
    const rows: GraphRow[] = [];

    for (const commit of commits) {
        let lane = lanes.indexOf(commit.hash);
        if (lane === -1) {
            // 这个提交不在任何车道里：新开一条（`--all` 时另一个分支的顶端就是这样出现的）。
            lane = lanes.length;
            lanes.push(commit.hash);
        }
        const lanesAbove = lanes.map(entry => entry !== null);

        const first = commit.parents[0] ?? null;
        if (first === null) {
            // 根提交：这条车道到这里为止。
            lanes[lane] = null;
        } else {
            // 第一个父提交接管这条车道；它已经在别的车道上时（合并进来的那条），这里收口。
            const elsewhere = lanes.findIndex((entry, index) => entry === first && index !== lane);
            lanes[lane] = elsewhere === -1 ? first : null;
        }
        // 其余父提交各占一条新车道（已经在跟踪的不重复开）。
        for (const parent of commit.parents.slice(1)) {
            if (!lanes.includes(parent)) lanes.push(parent);
        }
        // 只剪末尾的空车道，中间的空位留着，坐标才稳定。
        while (lanes.length > 0 && lanes[lanes.length - 1] === null) lanes.pop();

        const lanesBelow = lanes.map(entry => entry !== null);
        const parentLanes: number[] = [];
        for (const parent of commit.parents) {
            const index = lanes.indexOf(parent);
            if (index !== -1 && !parentLanes.includes(index)) parentLanes.push(index);
        }
        rows.push({...commit, parents: [...commit.parents], lane, lanesAbove, lanesBelow, parentLanes});
    }
    return rows;
}

/** 图最宽有几条车道：前端据此定列宽。 */
export function graphWidth(rows: ReadonlyArray<GraphRow>): number {
    let width = 1;
    for (const row of rows) {
        width = Math.max(width, row.lane + 1, row.lanesAbove.length, row.lanesBelow.length);
        for (const lane of row.parentLanes) width = Math.max(width, lane + 1);
    }
    return width;
}