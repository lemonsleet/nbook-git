/**
 * 浏览器入口：侧栏里的“版本”视图。
 *
 * 视图的实现要等入口激活才交出，所以写 `activationEvents: ["onStartup"]`；组件本身用 `load` 在第一次显示时才加载。
 * 服务在入口激活时取得，经视图属性交给组件（组件里不能解析服务）。
 *
 * 图标用 Lucide 的 git-graph：git-branch 那个已经被宿主的内置插件与 Agent 会话面板占着。
 */

import {OPEN_VIEW_COMMAND, view} from "@notnotype/nb-plugin-sdk/workbench";
import {commandServiceKey} from "@notnotype/nb-plugin-sdk/commands";

import {ICON, plugin, repoContract} from "../shared/contracts";
import type {GitSource} from "./git-store";
import {createGitStore} from "./git-store";

/** 侧栏视图：默认宽约 240px，内容按窄宽写。 */
const git = view(plugin, {name: "git", icon: ICON, minimumSize: {width: 200}, load: () => import("./GitView.vue")});

/**
 * 差异视图：放在底部面板（宽），左右分栏显示改前与改后。
 *
 * 为什么不放到中间的编辑器区：NeuroBook 的插件 SDK 没有开放编辑器区的 diff —— `nbook.editor.*` 只有
 * `open`、`open-page`、`open-preview`，没有打开 diff 的命令，SDK 也没有 `/editor` 子路径。
 * 底部面板是插件能拿到的最宽的位置，分栏 diff 在这里才看得清。
 */
const diff = view(plugin, {name: "diff", icon: "i-lucide-file-diff", location: "panel", layout: "fill", minimumSize: {height: 160}, load: () => import("./GitDiff.vue")});

export const GIT_VIEW = git.id;
export const GIT_DIFF_VIEW = diff.id;

export const gitBrowserPlugin = plugin.definition([plugin.entry({
    location: "browser",
    activationEvents: ["onStartup"],
    dependencies: [{key: commandServiceKey}],
    contributions: {git, diff},
    activate: (context) => {
        const repo = context.remote.use(repoContract);
        const source: GitSource = {
            status: () => repo.status({}),
            history: (input) => repo.history(input),
            fileHistory: (input) => repo.fileHistory(input),
            fileDiff: (input) => repo.fileDiff(input),
            stage: (input) => repo.stage(input),
            commit: (input) => repo.commit(input),
            init: () => repo.init({}),
            switchBranch: (input) => repo.switchBranch(input),
            createBranch: (input) => repo.createBranch(input),
            renameBranch: (input) => repo.renameBranch(input),
            setRemote: (input) => repo.setRemote(input),
            fetch: () => repo.fetch({}),
            pull: () => repo.pull({}),
            push: () => repo.push({}),
            subscribe: (listener) => repo.events.changed.subscribe({}, listener),
        };
        /** 点文件时把差异视图开到面板里；失败不拦着主流程（视图没装好时照样能看侧栏）。 */
        let showDiffView = (): void => {};
        const store = createGitStore(source, {onDiff: () => showDiffView()});
        // 这一代收口时释放订阅。订阅随入口停止自动结束，重复释放无害。
        context.onStop(() => store.dispose());
        // 不等第一份状态：激活不被网络卡住，拿到之前视图显示“正在读取…”。
        void store.connect();
        // 视图实现：SDK 的 `implement()` 只交出 `{load, props}`，但宿主读的是实现对象上的 `badge()`
        // （WorkbenchShell 经 `views.badge(id)` 取，类型上是 ViewImplementation 的可选成员，SDK 没包这一层）。
        // 这里在实现对象上补一个 badge：待提交的文件数。它返回响应式的 ref 值，外壳每次渲染重新读。
        const gitImplementation = git.implement(() => ({store})) as unknown as {implementation: Record<string, unknown>};
        gitImplementation.implementation.badge = () => (store.view.value.files.length > 0 ? store.view.value.files.length : null);

        const commands = context.services.require(commandServiceKey);
        showDiffView = (): void => {
            void commands.execute(OPEN_VIEW_COMMAND, {viewId: GIT_DIFF_VIEW});
        };

        return {contributions: {
            git: gitImplementation as unknown as ReturnType<typeof git.implement>,
            diff: diff.implement(() => ({store, open: showDiffView})),
        }};
    },
})]);