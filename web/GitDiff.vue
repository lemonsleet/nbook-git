<script setup lang="ts">
/**
 * 差异视图：左右分栏显示某个文件某次提交的改前与改后（VS Code 的 diff 视图）。
 *
 * - 放在底部面板（`location: "panel"`），这是插件能拿到的最宽的位置；中间编辑器区的 diff 没有开放给插件。
 * - `DiffView` 的 `mode="split"` 就是左右两栏；左栏是改前、右栏是改后。
 * - 文件与提交由侧栏视图选：两边读同一个 store，所以点侧栏里的文件，这里跟着换。
 */

import {computed, ref} from "vue";

import type {ViewContext} from "@notnotype/nb-plugin-sdk/workbench";
import {Button, DiffView, EmptyState, SegmentedControl} from "@notnotype/nb-plugin-sdk/components";
import {usePluginText} from "@notnotype/nb-plugin-sdk/text/browser";

import {plugin} from "../shared/contracts";
import type {GitStore} from "./git-store";

const props = defineProps<{
    context: ViewContext;
    store: GitStore;
    /** 打开这个视图（侧栏点文件时调）。 */
    open: () => void;
}>();

const text = usePluginText<typeof import("../locales/zh-CN.json")>(plugin.id);

/** 左右分栏 / 行内；缺省分栏，和 VS Code 一致。 */
const mode = ref("split");

const current = computed(() => props.store.file.value);
const hasDiff = computed(() => current.value.diff !== null && !current.value.diff.binary);

const title = computed(() => {
    if (current.value.path === "") return text("git.diffNoFile");
    const commit = current.value.commits.find(item => item.hash === current.value.hash);
    const short = commit?.short ?? current.value.hash.slice(0, 7);
    return `${current.value.path} · ${short}`;
});

function close(): void {
    props.store.closeDiff();
}
</script>

<template>
    <div class="diff" data-git-diff-view>
        <header class="diff__head">
            <span class="diff__title" :title="title">{{ title }}</span>
            <span class="diff__spacer" />
            <SegmentedControl
                v-model="mode"
                size="sm"
                :options="[
                    {value: 'split', label: text('git.diffSplit')},
                    {value: 'inline', label: text('git.diffInline')},
                ]"
                data-git-diff-mode
            />
            <Button v-if="current.diff !== null" size="sm" variant="subtle" data-git-diff-close @click="close()">
                {{ text("git.close") }}
            </Button>
        </header>

        <div class="diff__body">
            <p v-if="current.path === ''" class="diff__hint" data-git-diff-empty>
                {{ text("git.diffNoFile") }}
            </p>
            <p v-else-if="current.diffLoading" class="diff__hint">{{ text("git.diffLoading") }}</p>
            <p v-else-if="current.diffProblem !== null" class="diff__problem">{{ current.diffProblem }}</p>
            <EmptyState
                v-else-if="current.diff !== null && current.diff.binary"
                icon-class="i-lucide-file"
                :title="text('git.diffBinary')"
                data-git-diff-binary
            />
            <DiffView
                v-else-if="hasDiff && current.diff !== null"
                class="diff__view"
                :before="current.diff.before"
                :after="current.diff.after"
                :label="current.diff.path"
                :fold-context="3"
                :mode="mode === 'inline' ? 'inline' : 'split'"
                data-git-diff
            />
            <p v-else class="diff__hint">{{ text("git.diffPick") }}</p>
        </div>
    </div>
</template>

<style scoped>
/* 面板视图占满高度，自己管滚动：标题固定，下面滚动。 */
.diff {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
    gap: var(--space-2);
}

.diff__head {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    padding: 0 var(--space-2);
    min-width: 0;
}

.diff__title {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: var(--text-xs);
    color: var(--text-secondary);
}

.diff__spacer {
    flex: 1 1 auto;
}

.diff__body {
    flex: 1 1 auto;
    min-height: 0;
    overflow: auto;
    padding: 0 var(--space-2) var(--space-2);
}

.diff__view {
    min-height: 0;
}

.diff__hint {
    margin: 0;
    font-size: var(--text-sm);
    color: var(--text-muted);
}

.diff__problem {
    margin: 0;
    font-size: var(--text-sm);
    color: var(--status-danger);
}
</style>