/**
 * 插件描述：构建时读它生成清单。设置分区与设置项写在这里，插件还没激活，设置窗口就能列出它们。
 */

import {authorEmail, authorName, historyLimit, main, plugin, pullMode} from "./shared/contracts";

export const descriptor = plugin.descriptor([main, authorName, authorEmail, pullMode, historyLimit]);
