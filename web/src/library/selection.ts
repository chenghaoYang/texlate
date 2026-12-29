// 选中的状态机：单击、⌘ 单击、⇧ 单击、方向键与框选都落到这里，不碰界面。
// cursor 是键盘所在的一项，一直画得出来；anchor 是 ⇧ 扩选的起点，base 是扩选前就
// 已选中的那些。

export interface Selection {
    cursor?: string;
    anchor?: string;
    picked: ReadonlySet<string>;
    base: ReadonlySet<string>;
}

const EMPTY: ReadonlySet<string> = new Set();

export const NOTHING: Selection = { picked: EMPTY, base: EMPTY };

/** 单击或方向键：只选这一项 */
export const pickOne = (id: string): Selection => ({
    cursor: id,
    anchor: id,
    picked: new Set([id]),
    base: EMPTY,
});

/** ⌘ 单击：加上或去掉这一项，其余不变 */
export function toggle(now: Selection, id: string): Selection {
    const picked = new Set(now.picked);
    if (!picked.delete(id)) picked.add(id);
    return { cursor: id, anchor: id, picked, base: picked };
}

/** ⇧ 单击或 ⇧ 方向键：选到这一项为止，起点不动 */
export function extendTo(
    now: Selection,
    id: string,
    order: readonly string[],
): Selection {
    const from = now.anchor === undefined ? -1 : order.indexOf(now.anchor);
    const to = order.indexOf(id);
    if (from < 0 || to < 0) return pickOne(id);
    const run = order.slice(Math.min(from, to), Math.max(from, to) + 1);
    return { ...now, cursor: id, picked: new Set([...now.base, ...run]) };
}

/** X：切换光标那一项，光标不动 */
export function toggleCursor(now: Selection): Selection {
    return now.cursor === undefined ? now : toggle(now, now.cursor);
}

/** ⌘A：选中当前能看到的全部 */
export const pickAll = (
    now: Selection,
    order: readonly string[],
): Selection => ({
    cursor: now.cursor ?? order[0],
    anchor: now.anchor ?? order[0],
    picked: new Set(order),
    base: EMPTY,
});

/** 框选：keep 是按住 ⇧ 或 ⌘ 时原有的选中 */
export const pickBoxed = (
    boxed: readonly string[],
    keep: ReadonlySet<string>,
): Selection => ({
    cursor: boxed.at(-1),
    anchor: boxed[0],
    picked: new Set([...keep, ...boxed]),
    base: keep,
});

/** Esc：全部取消，光标留在原处，快捷键与方向键都从那里继续 */
export const release = (now: Selection): Selection => ({
    ...NOTHING,
    cursor: now.cursor,
    anchor: now.cursor,
});

/** 点空白处：连当前项也没有了，快捷键没有对象；方向键仍从原来的位置继续 */
export const leave = (now: Selection): Selection => ({
    ...NOTHING,
    anchor: now.cursor ?? now.anchor,
});

/**
 * 列表变化之后校正：看不见的项不再算选中。光标所在的项没了，就落到它原来
 * 位置之后的第一项，后面没有再取前一项。
 */
export function settle(
    now: Selection,
    before: readonly string[],
    after: readonly string[],
): Selection {
    const left = new Set(after);
    const keep = (ids: ReadonlySet<string>) =>
        new Set([...ids].filter((id) => left.has(id)));
    const next = (id: string | undefined) => {
        if (id === undefined || left.has(id)) return id;
        const at = before.indexOf(id);
        return (
            before.slice(at + 1).find((other) => left.has(other)) ??
            before
                .slice(0, Math.max(0, at))
                .filter((other) => left.has(other))
                .at(-1)
        );
    };
    return {
        cursor: next(now.cursor),
        anchor: next(now.anchor),
        picked: keep(now.picked),
        base: keep(now.base),
    };
}
