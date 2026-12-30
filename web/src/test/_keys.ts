// 设置里列的快捷键是另写的一份（shell/pageKeys.ts），各页的测试用这里的两个函数和真实
// 登记的命令核对：改了一页的按键而没有改那份表，这一页的测试就会失败。

import { PAGE_KEYS } from "../shell/pageKeys";
import { bindingsOf, commandSets, type KeyHint } from "../ui/commands";

const bound = (): Set<string> =>
    new Set(
        commandSets().flatMap(({ commands }) => commands.flatMap(bindingsOf)),
    );
const keysOf = (rows: readonly KeyHint[]) => rows.flatMap((row) => row.keys);

/** 眼前有命令响应，设置里却没有列给这一页的按键 */
export function unlisted(page: keyof typeof PAGE_KEYS): string[] {
    const { commands, hints } = PAGE_KEYS[page];
    const listed = new Set(keysOf([...commands, ...hints]));
    return [...bound()].filter((key) => !listed.has(key));
}

/** 设置里列着，眼前却没有命令响应的按键 */
export const unbound = (rows: readonly KeyHint[]): string[] => {
    const now = bound();
    return keysOf(rows).filter((key) => !now.has(key));
};
