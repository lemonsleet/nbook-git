<script setup lang="ts">
/**
 * 版本视图：照 VS Code 的源代码管理面板排。
 *
 * 结构（自上而下）：
 * 1. 分支下拉（点开第一项是「新建分支…」，后面是分支列表）
 * 2. 单行提交信息输入框
 * 3. 与输入框同高的「提交」按钮
 * 4. 「暂存的更改」与「更改」两个分组：左边文件名，右边一个「暂存 / 取消暂存」按钮与状态字母
 * 5. 提交图：悬停某一行显示这次提交的信息
 * 6. 远端与分支（可折叠）
 *
 * 样式只用 SDK 的组件与主题变量；不写死颜色与尺寸。
 */

import {computed, ref, watch} from "vue";

import type {ViewContext} from "@notnotype/nb-plugin-sdk/workbench";
import {Badge, Button, Collapsible, DropdownMenu, EmptyState, IconButton, Input, Tooltip} from "@notnotype/nb-plugin-sdk/components";
import type {DropdownMenuItemData} from "@notnotype/nb-plugin-sdk/components";
import {usePluginText} from "@notnotype/nb-plugin-sdk/text/browser";

import {plugin} from "../shared/contracts";
import GitGraph from "./GitGraph.vue";
import type {GitStore} from "./git-store";

const props = defineProps<{
    context: ViewContext;
    store: GitStore;
}>();

const text = usePluginText<typeof import("../locales/zh-CN.json")>(plugin.id);

const message = ref("");
const remoteDraft = ref("");
const editingRemote = ref(false);
const newBranch = ref("");
const creating = ref(false);
const showAllBranches = ref(false);
const renamingFrom = ref("");
const renameDraft = ref("");
const openStaged = ref(true);
const openChanges = ref(true);
const openHistory = ref(true);
const openRemote = ref(false);

watch(() => props.context.visible.value, (visible) => {
    if (!visible) return;
    void props.store.refresh();
    if (openHistory.value) void props.store.loadHistory(showAllBranches.value);
}, {immediate: true});

watch(openHistory, (open) => {
    if (open) void props.store.loadHistory(showAllBranches.value);
});

watch(() => props.store.view.value.remoteUrl, (url) => {
    if (!editingRemote.value) remoteDraft.value = url;
}, {immediate: true});

/** 按扩展名给一个文件图标。 */
const fileIcon = (path: string): string => {
    const lower = path.toLowerCase();
    if (lower.endsWith(".md")) return "i-lucide-file-text";
    if (lower.endsWith(".json") || lower.endsWith(".yaml") || lower.endsWith(".yml") || lower.endsWith(".toml")) return "i-lucide-braces";
    if (lower.endsWith(".png") || lower.endsWith(".jpg") || lower.endsWith(".jpeg") || lower.endsWith(".webp") || lower.endsWith(".gif")) return "i-lucide-image";
    if (lower.endsWith(".txt")) return "i-lucide-file-type";
    return "i-lucide-file";
};

/** 状态码翻成一句短语；git 的 XY 两列合成一个标记。 */
const markOf = (index: string, worktree: string): string => {
    if (index === "?" || worktree === "?") return "U";
    if (index === "A") return "A";
    if (index === "D" || worktree === "D") return "D";
    if (index === "R" || worktree === "R") return "R";
    return "M";
};

const toneOf = (index: string, worktree: string): "neutral" | "success" | "danger" | "accent" => {
    const mark = markOf(index, worktree);
    if (mark === "D") return "danger";
    if (mark === "A" || mark === "U") return "success";
    if (mark === "R") return "accent";
    return "neutral";
};

const shortDate = (iso: string): string => {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return iso;
    const pad = (n: number): string => String(n).padStart(2, "0");
    return `${String(date.getFullYear())}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

/** 提交图每一行悬停时显示的信息。 */
const commitTooltip = (commit: {short: string; author: string; date: string; subject: string; refs: string; hash: string}): string =>
    [
        commit.subject,
        "",
        `${commit.short} · ${commit.author}`,
        shortDate(commit.date),
        commit.refs === "" ? "" : commit.refs,
        commit.hash,
    ].filter(line => line !== "").join("\n");

const fileCount = computed(() => props.store.view.value.files.length);
const canCommit = computed(() => props.store.view.value.repository && fileCount.value > 0 && message.value.trim() !== "" && !props.store.view.value.busy);
const hasRemote = computed(() => props.store.view.value.remoteUrl !== "");
const canSync = computed(() => props.store.view.value.repository && hasRemote.value && !props.store.view.value.busy);
const isMaster = computed(() => props.store.view.value.branch === "master");

/** 分支菜单：第一项是「新建分支…」，后面是分支列表（当前分支打勾）。 */
const branchMenu = computed<DropdownMenuItemData[]>(() => {
    const items: DropdownMenuItemData[] = [
        {id: "new-branch", label: text("git.newBranch"), iconClass: "i-lucide-git-branch-plus"},
        {id: "sep", label: "", separator: true},
    ];
    for (const branch of props.store.view.value.branches) {
        items.push({
            id: `branch:${branch.name}`,
            label: branch.name,
            iconClass: branch.current ? "i-lucide-check" : undefined,
            disabled: branch.current,
            title: branch.upstream === "" ? undefined : `${branch.upstream}${branch.ahead > 0 ? ` ↑${String(branch.ahead)}` : ""}${branch.behind > 0 ? ` ↓${String(branch.behind)}` : ""}`,
        });
    }
    return items;
});

function onBranchAction(id: string): void {
    if (id === "new-branch") {
        creating.value = true;
        return;
    }
    if (id.startsWith("branch:")) switchBranch(id.slice("branch:".length));
}

/** 提交按钮右侧的下拉。 */
const submitActions = computed<DropdownMenuItemData[]>(() => [
    {id: "commit-push", label: text("git.commitAndPush"), iconClass: "i-lucide-cloud-upload", disabled: !canCommit.value},
    {id: "commit", label: text("git.commitOnly"), iconClass: "i-lucide-check", disabled: !canCommit.value},
    {id: "sep", label: "", separator: true},
    {id: "pull", label: text("git.pull"), iconClass: "i-lucide-cloud-download", disabled: !canSync.value},
    {id: "fetch", label: text("git.fetch"), iconClass: "i-lucide-refresh-cw", disabled: !canSync.value},
]);

function onSubmitAction(id: string): void {
    if (id === "commit-push") void submit(true);
    else if (id === "commit") void submit(false);
    else if (id === "pull") void props.store.pull();
    else if (id === "fetch") void props.store.fetch();
}

async function submit(andPush: boolean): Promise<void> {
    const body = message.value.trim();
    if (body === "") return;
    const done = andPush ? await props.store.commitAndPush(body) : await props.store.commit(body);
    if (done) message.value = "";
}

function openFile(path: string): void {
    if (props.store.file.value.path === path) {
        void props.store.openFile("");
        return;
    }
    void props.store.openFile(path);
}

/** 暂存 / 取消暂存一个文件。 */
function toggleStage(path: string, staged: boolean): void {
    void props.store.stage([path], !staged);
}

async function saveRemote(): Promise<void> {
    const url = remoteDraft.value.trim();
    if (url === "") return;
    await props.store.setRemote(url);
    editingRemote.value = false;
}

async function create(): Promise<void> {
    const name = newBranch.value.trim();
    if (name === "") return;
    await props.store.createBranch(name, true);
    newBranch.value = "";
    creating.value = false;
}

async function toggleAll(): Promise<void> {
    showAllBranches.value = !showAllBranches.value;
    await props.store.loadHistory(showAllBranches.value);
}

function startRename(name: string): void {
    renamingFrom.value = name;
    renameDraft.value = name === "master" ? "main" : name;
}

async function finishRename(): Promise<void> {
    const to = renameDraft.value.trim();
    if (to === "" || to === renamingFrom.value) {
        renamingFrom.value = "";
        return;
    }
    await props.store.renameBranch(renamingFrom.value, to);
    renamingFrom.value = "";
}

function switchBranch(name: string): void {
    if (name === props.store.view.value.branch) return;
    void props.store.switchBranch(name);
}
</script>

<template>
    <div class="git" data-git-view>
        <p v-if="!props.store.view.value.ready && props.store.view.value.problem === null" class="git__hint">{{ text("git.loading") }}</p>

        <template v-else-if="props.store.view.value.ready">
            <template v-if="props.store.view.value.repository">
                <!-- 1. 分支下拉：第一项新建分支，后面是分支列表 -->
                <div class="git__branchrow" data-git-branch>
                    <DropdownMenu :items="branchMenu" align="start" side="bottom" @select="onBranchAction">
                        <button type="button" class="git__branchbtn" :disabled="props.store.view.value.busy" data-git-branch-menu>
                            <span class="git__branchicon i-lucide-git-branch" aria-hidden="true" />
                            <span class="git__branchname">{{ props.store.view.value.branch === "" ? text("git.detached") : props.store.view.value.branch }}</span>
                            <span class="git__branchcaret i-lucide-chevron-down" aria-hidden="true" />
                        </button>
                    </DropdownMenu>
                    <Badge v-if="props.store.view.value.ahead > 0" size="sm" variant="soft" tone="accent" :title="text('git.ahead', {count: props.store.view.value.ahead})">↑{{ props.store.view.value.ahead }}</Badge>
                    <Badge v-if="props.store.view.value.behind > 0" size="sm" variant="soft" tone="warning" :title="text('git.behind', {count: props.store.view.value.behind})">↓{{ props.store.view.value.behind }}</Badge>
                    <IconButton
                        size="sm"
                        variant="default"
                        icon-class="i-lucide-refresh-cw"
                        :title="text('git.refresh')"
                        :aria-label="text('git.refresh')"
                        :disabled="props.store.view.value.busy"
                        data-git-refresh
                        @click="props.store.refresh()"
                    />
                </div>

                <template v-if="creating">
                    <Input v-model="newBranch" :placeholder="text('git.newBranchPlaceholder')" data-git-branch-input />
                    <div class="git__actions">
                        <Button size="sm" variant="primary" :disabled="newBranch.trim() === '' || props.store.view.value.busy" :loading="props.store.view.value.busy" data-git-branch-create @click="create()">
                            {{ text("git.createBranch") }}
                        </Button>
                        <Button size="sm" variant="secondary" @click="creating = false">{{ text("git.cancel") }}</Button>
                    </div>
                </template>

                <p v-if="isMaster" class="git__notice" data-git-master-notice>
                    {{ text("git.masterNotice") }}
                    <Button size="sm" variant="subtle" data-git-rename-to-main @click="startRename('master')">{{ text("git.renameToMain") }}</Button>
                </p>

                <!-- 2 + 3. 单行输入框，下面是与它同高的提交按钮 -->
                <Input
                    id="git-commit-message"
                    v-model="message"
                    class="git__message"
                    :placeholder="text('git.messagePlaceholder', {branch: props.store.view.value.branch})"
                    data-git-message
                    @keydown.ctrl.enter.prevent="submit(true)"
                    @keydown.meta.enter.prevent="submit(true)"
                />
                <div class="git__submitrow">
                    <Button
                        class="git__submit"
                        variant="primary"
                        block
                        :disabled="!canCommit"
                        :loading="props.store.view.value.busy"
                        data-git-commit
                        @click="submit(true)"
                    >
                        {{ text("git.commit") }}
                    </Button>
                    <DropdownMenu :items="submitActions" align="end" side="bottom" @select="onSubmitAction">
                        <IconButton
                            class="git__submitmore"
                            size="sm"
                            variant="accent"
                            icon-class="i-lucide-chevron-down"
                            :title="text('git.moreActions')"
                            :aria-label="text('git.moreActions')"
                            :disabled="props.store.view.value.busy"
                        />
                    </DropdownMenu>
                </div>

                <!-- 4. 暂存的更改 -->
                <Collapsible v-if="props.store.view.value.stagedFiles.length > 0" v-model:open="openStaged" class="git__group" data-git-staged-group>
                    <template #trigger>
                        <button type="button" class="git__grouphead">
                            <span class="git__chevron" :class="openStaged ? 'i-lucide-chevron-down' : 'i-lucide-chevron-right'" aria-hidden="true" />
                            <span class="git__grouptitle">{{ text("git.stagedChanges") }}</span>
                            <span class="git__count">{{ props.store.view.value.stagedFiles.length }}</span>
                        </button>
                    </template>
                    <ul class="git__files" data-git-staged-files>
                        <li v-for="file in props.store.view.value.stagedFiles" :key="file.path" class="git__file">
                            <button type="button" class="git__file-button" :title="file.path" :data-git-file="file.path" @click="openFile(file.path)">
                                <span class="git__fileicon" :class="fileIcon(file.path)" aria-hidden="true" />
                                <span class="git__path">{{ file.path }}</span>
                            </button>
                            <IconButton
                                size="2xs"
                                variant="default"
                                icon-class="i-lucide-minus"
                                :title="text('git.unstage')"
                                :aria-label="text('git.unstage')"
                                :data-git-unstage="file.path"
                                @click="toggleStage(file.path, true)"
                            />
                            <span class="git__mark" :data-tone="toneOf(file.index, file.worktree)">{{ markOf(file.index, file.worktree) }}</span>
                        </li>
                    </ul>
                </Collapsible>

                <!-- 4. 更改 -->
                <Collapsible v-model:open="openChanges" class="git__group" data-git-changes-group>
                    <template #trigger>
                        <button type="button" class="git__grouphead">
                            <span class="git__chevron" :class="openChanges ? 'i-lucide-chevron-down' : 'i-lucide-chevron-right'" aria-hidden="true" />
                            <span class="git__grouptitle">{{ text("git.changes") }}</span>
                            <span class="git__count">{{ props.store.view.value.unstagedFiles.length }}</span>
                        </button>
                    </template>
                    <p v-if="props.store.view.value.unstagedFiles.length === 0" class="git__hint git__groupbody" data-git-clean>{{ text("git.clean") }}</p>
                    <ul v-else class="git__files" data-git-files>
                        <li v-for="file in props.store.view.value.unstagedFiles" :key="file.path" class="git__file">
                            <button type="button" class="git__file-button" :title="file.path" :data-git-file="file.path" @click="openFile(file.path)">
                                <span class="git__fileicon" :class="fileIcon(file.path)" aria-hidden="true" />
                                <span class="git__path">{{ file.path }}</span>
                            </button>
                            <IconButton
                                size="2xs"
                                variant="default"
                                icon-class="i-lucide-plus"
                                :title="text('git.stage')"
                                :aria-label="text('git.stage')"
                                :data-git-stage="file.path"
                                @click="toggleStage(file.path, false)"
                            />
                            <span class="git__mark" :data-tone="toneOf(file.index, file.worktree)">{{ markOf(file.index, file.worktree) }}</span>
                        </li>
                    </ul>

                    <section v-if="props.store.file.value.path !== ''" class="git__filehistory" data-git-file-history>
                        <div class="git__filehead">
                            <span class="git__filepath" :title="props.store.file.value.path">{{ props.store.file.value.path }}</span>
                            <IconButton size="2xs" variant="default" icon-class="i-lucide-x" :title="text('git.close')" :aria-label="text('git.close')" data-git-file-close @click="props.store.openFile('')" />
                        </div>
                        <p v-if="props.store.file.value.loading" class="git__hint">{{ text("git.historyLoading") }}</p>
                        <p v-else-if="props.store.file.value.problem !== null" class="git__problem">{{ props.store.file.value.problem }}</p>
                        <p v-else-if="props.store.file.value.commits.length === 0" class="git__hint">{{ text("git.fileHistoryEmpty") }}</p>
                        <template v-else>
                            <div class="git__log">
                                <GitGraph class="git__graph" :commits="props.store.file.value.commits" :width="props.store.file.value.width" />
                                <ol class="git__commits">
                                    <li v-for="commit in props.store.file.value.commits" :key="commit.hash">
                                        <Tooltip :text="commitTooltip(commit)" side="right">
                                            <button
                                                type="button"
                                                class="git__commit git__commit--button"
                                                :data-git-file-commit="commit.hash"
                                                :aria-pressed="props.store.file.value.hash === commit.hash"
                                                @click="props.store.showDiff(commit.hash)"
                                            >
                                                <span class="git__commit-subject">{{ commit.subject }}</span>
                                                <span class="git__commit-meta">{{ commit.short }} · {{ shortDate(commit.date) }}</span>
                                            </button>
                                        </Tooltip>
                                    </li>
                                </ol>
                            </div>
                        </template>
                        <p v-if="props.store.file.value.hash !== ''" class="git__hint" data-git-diff-hint>{{ text("git.diffInPanel") }}</p>
                    </section>
                </Collapsible>

                <!-- 5. 提交图：悬停看提交信息 -->
                <Collapsible v-model:open="openHistory" class="git__group" data-git-history-group>
                    <template #trigger>
                        <button type="button" class="git__grouphead">
                            <span class="git__chevron" :class="openHistory ? 'i-lucide-chevron-down' : 'i-lucide-chevron-right'" aria-hidden="true" />
                            <span class="git__grouptitle">{{ text("git.tabHistory") }}</span>
                        </button>
                    </template>
                    <div class="git__groupbody">
                        <div class="git__actions">
                            <Button size="sm" variant="secondary" :disabled="props.store.history.value.loading" data-git-history-refresh @click="props.store.loadHistory(showAllBranches)">
                                {{ text("git.refresh") }}
                            </Button>
                            <Button size="sm" :variant="showAllBranches ? 'primary' : 'subtle'" data-git-history-all @click="toggleAll()">
                                {{ text("git.allBranches") }}
                            </Button>
                        </div>
                        <p v-if="props.store.history.value.loading" class="git__hint">{{ text("git.historyLoading") }}</p>
                        <p v-else-if="props.store.history.value.problem !== null" class="git__problem">{{ props.store.history.value.problem }}</p>
                        <p v-else-if="props.store.history.value.commits.length === 0" class="git__hint" data-git-history-empty>{{ text("git.historyEmpty") }}</p>
                        <template v-else>
                            <div class="git__log" data-git-history>
                                <GitGraph class="git__graph" :commits="props.store.history.value.commits" :width="props.store.history.value.width" />
                                <ol class="git__commits">
                                    <li v-for="commit in props.store.history.value.commits" :key="commit.hash">
                                        <Tooltip :text="commitTooltip(commit)" side="right">
                                            <div class="git__commit" :data-git-commit-row="commit.hash">
                                                <span class="git__commit-subject">{{ commit.subject }}</span>
                                                <span class="git__commit-meta">{{ commit.short }} · {{ commit.author }} · {{ shortDate(commit.date) }}</span>
                                                <span v-if="commit.refs !== ''" class="git__commit-refs">{{ commit.refs }}</span>
                                            </div>
                                        </Tooltip>
                                    </li>
                                </ol>
                            </div>
                            <p v-if="props.store.history.value.truncated" class="git__hint">{{ text("git.historyTruncated") }}</p>
                        </template>
                    </div>
                </Collapsible>

                <!-- 6. 远端与分支 -->
                <Collapsible v-model:open="openRemote" class="git__group" data-git-remote-group>
                    <template #trigger>
                        <button type="button" class="git__grouphead">
                            <span class="git__chevron" :class="openRemote ? 'i-lucide-chevron-down' : 'i-lucide-chevron-right'" aria-hidden="true" />
                            <span class="git__grouptitle">{{ text("git.tabRemote") }}</span>
                        </button>
                    </template>
                    <div class="git__groupbody">
                        <div class="git__actions">
                            <Button size="sm" variant="secondary" :disabled="!canSync" :loading="props.store.view.value.busy" data-git-push @click="props.store.push()">{{ text("git.push") }}</Button>
                            <Button size="sm" variant="secondary" :disabled="!canSync" :loading="props.store.view.value.busy" data-git-pull @click="props.store.pull()">{{ text("git.pull") }}</Button>
                            <Button size="sm" variant="subtle" :disabled="!canSync" :loading="props.store.view.value.busy" data-git-fetch @click="props.store.fetch()">{{ text("git.fetch") }}</Button>
                        </div>

                        <h4 class="git__subheading">{{ text("git.remote") }}</h4>
                        <template v-if="!editingRemote">
                            <p class="git__remote" :title="props.store.view.value.remoteUrl" data-git-remote>{{ hasRemote ? props.store.view.value.remoteUrl : text("git.noRemote") }}</p>
                            <Button size="sm" variant="subtle" data-git-remote-edit @click="editingRemote = true">{{ hasRemote ? text("git.changeRemote") : text("git.addRemote") }}</Button>
                        </template>
                        <template v-else>
                            <Input v-model="remoteDraft" :placeholder="text('git.remotePlaceholder')" data-git-remote-input />
                            <div class="git__actions">
                                <Button size="sm" variant="primary" :disabled="remoteDraft.trim() === '' || props.store.view.value.busy" :loading="props.store.view.value.busy" data-git-remote-save @click="saveRemote()">{{ text("git.saveRemote") }}</Button>
                                <Button size="sm" variant="secondary" @click="editingRemote = false">{{ text("git.cancel") }}</Button>
                            </div>
                        </template>

                        <h4 class="git__subheading">{{ text("git.branches") }}</h4>
                        <ul class="git__branches" data-git-branches>
                            <li v-for="branch in props.store.view.value.branches" :key="branch.name" class="git__branchrow">
                                <span class="git__path" :class="{ 'git__path--current': branch.current }" :title="branch.name">
                                    <span v-if="branch.current" class="i-lucide-check" aria-hidden="true" />
                                    {{ branch.name }}
                                </span>
                                <Badge v-if="branch.ahead > 0" size="sm" variant="soft" tone="accent">↑{{ branch.ahead }}</Badge>
                                <Badge v-if="branch.behind > 0" size="sm" variant="soft" tone="warning">↓{{ branch.behind }}</Badge>
                                <IconButton v-if="renamingFrom !== branch.name" size="2xs" variant="default" icon-class="i-lucide-pencil" :title="text('git.renameBranch')" :aria-label="text('git.renameBranch')" :data-git-rename="branch.name" @click="startRename(branch.name)" />
                            </li>
                            <li v-if="renamingFrom !== ''" class="git__branchrow">
                                <Input v-model="renameDraft" :placeholder="text('git.renameBranchPlaceholder')" data-git-rename-input />
                                <Button size="sm" variant="primary" :disabled="renameDraft.trim() === '' || props.store.view.value.busy" :loading="props.store.view.value.busy" data-git-rename-save @click="finishRename()">{{ text("git.saveRemote") }}</Button>
                                <Button size="sm" variant="secondary" @click="renamingFrom = ''">{{ text("git.cancel") }}</Button>
                            </li>
                        </ul>
                    </div>
                </Collapsible>
            </template>

            <template v-else>
                <EmptyState icon-class="i-lucide-git-graph" :title="text('git.notRepository')" :description="text('git.notRepositoryHint')" data-git-empty>
                    <template #action>
                        <Button variant="primary" :loading="props.store.view.value.busy" data-git-init @click="props.store.init()">{{ text("git.init") }}</Button>
                    </template>
                </EmptyState>
            </template>
        </template>

        <p v-if="props.store.view.value.problem !== null" class="git__problem" role="alert" data-git-problem>{{ props.store.view.value.problem }}</p>
        <p class="git__live" aria-live="polite" data-git-announcement>
            <span v-if="props.store.view.value.notice !== null">{{ props.store.view.value.notice }}</span>
        </p>
    </div>
</template>

<style scoped>
.git {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    position: relative;
}

/* 分支下拉按钮：占满整行，左边图标、中间名字、右边小箭头。 */
.git__branchrow {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-width: 0;
}

.git__branchbtn {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    flex: 1 1 auto;
    min-width: 0;
    height: var(--control-h-md);
    padding: 0 var(--space-3);
    border: var(--border-w) solid var(--border-color);
    border-radius: var(--radius-control);
    background: var(--bg-input);
    color: var(--text-main);
    font: inherit;
    font-size: var(--text-sm);
    text-align: start;
    cursor: pointer;
}

.git__branchbtn:hover {
    background: var(--bg-hover);
}

.git__branchbtn:focus-visible {
    outline: var(--focus-outline);
}

.git__branchicon,
.git__branchcaret {
    flex: none;
    color: var(--text-muted);
}

.git__branchname {
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

/* 单行输入框与按钮同高：都用 --control-h-md。 */
.git__message {
    flex: none;
    width: 100%;
}

.git__submitrow {
    display: flex;
    align-items: stretch;
    gap: 0;
}

.git__submit {
    flex: 1 1 auto;
    height: var(--control-h-md);
    border-start-end-radius: 0;
    border-end-end-radius: 0;
}

.git__submitmore {
    flex: none;
    height: var(--control-h-md);
    width: var(--control-h-md);
    border-start-start-radius: 0;
    border-end-start-radius: 0;
    border-inline-start: var(--border-w) solid color-mix(in srgb, var(--text-inverse) 30%, transparent);
}

.git__group {
    display: block;
}

.git__grouphead {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    width: 100%;
    padding: var(--space-1) var(--space-2);
    border: 0;
    border-radius: var(--radius-control);
    background: transparent;
    color: var(--text-secondary);
    font: inherit;
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
    text-align: start;
    cursor: pointer;
}

.git__grouphead:hover {
    background: var(--bg-hover);
}

.git__grouphead:focus-visible {
    outline: var(--focus-outline);
}

.git__grouptitle {
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.git__count {
    flex: none;
    min-width: 18px;
    padding: 0 var(--space-1);
    border-radius: var(--radius-pill);
    background: var(--bg-subtle);
    font-size: var(--text-2xs);
    line-height: 18px;
    text-align: center;
    color: var(--text-secondary);
}

.git__groupbody {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-2) 0 var(--space-2) var(--space-5);
}

.git__files {
    display: flex;
    flex-direction: column;
    gap: 1px;
    margin: 0;
    padding: 0 0 0 var(--space-4);
    list-style: none;
}

/* 文件行：左边名字占满，右边一个暂存按钮与状态字母。 */
.git__file {
    display: flex;
    align-items: center;
    gap: var(--space-1);
    min-width: 0;
}

.git__file-button {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    flex: 1 1 auto;
    min-height: var(--control-h-sm);
    min-width: 0;
    padding: 0 var(--space-2);
    border: 0;
    border-radius: var(--radius-control);
    background: transparent;
    color: inherit;
    font: inherit;
    text-align: start;
    cursor: pointer;
}

.git__file-button:hover {
    background: var(--bg-hover);
}

.git__file-button:focus-visible {
    outline: var(--focus-outline);
}

.git__fileicon {
    flex: none;
    font-size: var(--text-sm);
    color: var(--text-muted);
}

.git__mark {
    flex: none;
    min-width: 1.2em;
    padding-inline-end: var(--space-1);
    text-align: end;
    font-family: var(--font-mono);
    font-size: var(--text-xs);
    color: var(--text-muted);
}

.git__mark[data-tone="success"] { color: var(--status-success); }
.git__mark[data-tone="danger"] { color: var(--status-danger); }
.git__mark[data-tone="accent"] { color: var(--accent-main); }

.git__path {
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: var(--text-sm);
    color: var(--text-main);
}

.git__path--current {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    font-weight: var(--weight-medium);
}

.git__filehistory {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    margin: var(--space-2) 0 0 var(--space-4);
    padding: var(--space-3);
    border: var(--border-w) solid var(--border-color);
    border-radius: var(--radius-panel);
    background: var(--bg-subtle);
}

.git__filehead {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
}

.git__filepath {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: var(--text-xs);
    color: var(--text-muted);
}

.git__remote {
    margin: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: var(--text-xs);
    color: var(--text-main);
}

.git__branches {
    display: flex;
    flex-direction: column;
    gap: 1px;
    margin: 0;
    padding: 0;
    list-style: none;
}

.git__branchrow {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-height: var(--control-h-sm);
    min-width: 0;
}

.git__actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
}

.git__subheading {
    margin: var(--space-2) 0 0;
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
    color: var(--text-muted);
}

.git__hint {
    margin: 0;
    font-size: var(--text-sm);
    color: var(--text-muted);
}

.git__problem {
    margin: 0;
    font-size: var(--text-sm);
    color: var(--status-danger);
}

.git__notice {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
    margin: 0;
    padding: var(--space-1) var(--space-2);
    border: var(--border-w) solid var(--status-info-border);
    border-radius: var(--radius-control);
    background: var(--status-info-bg);
    font-size: var(--text-xs);
    line-height: var(--leading-tight);
    color: var(--text-secondary);
}

.git__notice > :last-child {
    flex: none;
}

.git__log {
    display: flex;
    align-items: flex-start;
    gap: var(--space-2);
    overflow-x: auto;
}

.git__graph {
    flex: none;
}

.git__commits {
    display: flex;
    flex-direction: column;
    flex: 1 1 auto;
    min-width: 0;
    margin: 0;
    padding: 0;
    list-style: none;
}

.git__commit {
    display: flex;
    flex-direction: column;
    justify-content: center;
    box-sizing: border-box;
    height: 26px;
    min-width: 0;
    border-bottom: var(--border-w) solid var(--border-color);
}

.git__commit--button {
    width: 100%;
    padding: 0;
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    text-align: start;
    cursor: pointer;
}

.git__commit--button:hover {
    background: var(--bg-hover);
}

.git__commit--button:focus-visible {
    outline: var(--focus-outline);
}

.git__commit--button[aria-pressed="true"] {
    background: var(--accent-bg);
}

.git__commit-subject {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: var(--text-sm);
    color: var(--text-main);
}

.git__commit-meta {
    font-size: var(--text-2xs);
    color: var(--text-muted);
}

.git__commit-refs {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: var(--text-2xs);
    color: var(--accent-main);
}

.git__live {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
}
</style>