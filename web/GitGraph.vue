<script setup lang="ts">
/**
 * 提交图：每行一个提交，左边是车道上的线，右边是提交信息。
 *
 * 车道来自服务端的 `layoutGraph`：`lanesAbove` / `lanesBelow` 是这一行上下各自哪些车道是活的，
 * `lane` 是圆点所在的列，`parentLanes` 是父提交的列。这里只负责把坐标画成 SVG，不做任何图算法。
 *
 * 画法：先画“上下都活”的竖线（穿过去），再画“上面活、下面死”的收口线，最后画圆点与到父提交的连线。
 *
 * **颜色必须走 `:style`，不能写成 `stroke="var(--x)"` 属性**：SVG 的呈现属性只认字面颜色，
 * 属性里写 `var()` 是无效值，整条线会被丢掉、图上什么都不显示。行内样式经 CSSOM，认 `var()`，
 * 所以颜色跟着主题变。
 */

import {computed} from "vue";

import type {GitCommit} from "../shared/contracts";

const props = defineProps<{
    commits: GitCommit[];
    width: number;
}>();

/** 一行的像素高度：与右边的文字行高对齐。 */
const ROW = 26;
/** 一条车道的宽度。 */
const COL = 14;
/** 圆点半径。 */
const DOT = 3.6;

const height = computed(() => Math.max(props.commits.length, 1) * ROW);
const svgWidth = computed(() => Math.max(props.width, 1) * COL + COL / 2);

/** 车道中心线。 */
const x = (lane: number): number => COL / 2 + lane * COL;
/** 一行的中线。 */
const y = (row: number): number => row * ROW + ROW / 2;

/** 每条车道的颜色：前几条用主题的状态色，之后按色相轮换（都在主题色上做，不写死颜色）。 */
const laneColor = (lane: number): string => {
    const palette = ["var(--accent-main)", "var(--status-info)", "var(--status-success)", "var(--status-warning)", "var(--status-danger)"];
    return palette[lane % palette.length] ?? "var(--accent-main)";
};

interface Segment {
    readonly key: string;
    readonly d: string;
    readonly color: string;
    readonly dashed: boolean;
}

/** 把整张图算成一组路径：直线与斜线都是普通 path。 */
const segments = computed<Segment[]>(() => {
    const out: Segment[] = [];
    props.commits.forEach((commit, row) => {
        const above = commit.lanesAbove;
        const below = commit.lanesBelow;
        const lanes = Math.max(above.length, below.length);
        for (let lane = 0; lane < lanes; lane += 1) {
            const isAbove = above[lane] === true;
            const isBelow = below[lane] === true;
            if (isAbove && isBelow) {
                // 穿过去：一条竖线。
                out.push({key: `v${String(row)}-${String(lane)}`, d: `M ${String(x(lane))} ${String(row * ROW)} L ${String(x(lane))} ${String((row + 1) * ROW)}`, color: laneColor(lane), dashed: false});
                continue;
            }
            if (isAbove) {
                // 收口：从上方到这一行的圆点或斜向父车道。
                const target = lane === commit.lane ? x(lane) : x(lane);
                out.push({key: `c${String(row)}-${String(lane)}`, d: `M ${String(x(lane))} ${String(row * ROW)} L ${String(target)} ${String(y(row))}`, color: laneColor(lane), dashed: false});
            }
        }
        // 圆点到父提交：父车道在这一行下方是活的，从圆点斜过去。
        for (const parentLane of commit.parentLanes) {
            const fromX = x(commit.lane);
            const toX = x(parentLane);
            const start = y(row);
            const end = (row + 1) * ROW;
            const d = fromX === toX
                ? `M ${String(fromX)} ${String(start)} L ${String(toX)} ${String(end)}`
                : `M ${String(fromX)} ${String(start)} C ${String(fromX)} ${String(start + ROW / 3)}, ${String(toX)} ${String(end - ROW / 3)}, ${String(toX)} ${String(end)}`;
            out.push({key: `p${String(row)}-${String(parentLane)}`, d, color: laneColor(parentLane), dashed: false});
        }
    });
    return out;
});
</script>

<template>
    <svg class="graph" :width="svgWidth" :height="height" :viewBox="`0 0 ${String(svgWidth)} ${String(height)}`" aria-hidden="true" data-git-graph>
        <path
            v-for="segment in segments"
            :key="segment.key"
            :d="segment.d"
            :style="{stroke: segment.color}"
            fill="none"
            stroke-width="1.5"
            stroke-linecap="round"
        />
        <circle
            v-for="(commit, row) in props.commits"
            :key="commit.hash"
            :cx="x(commit.lane)"
            :cy="y(row)"
            :r="DOT"
            :style="{fill: laneColor(commit.lane)}"
        />
    </svg>
</template>

<style scoped>
.graph {
    display: block;
    flex: none;
}
</style>