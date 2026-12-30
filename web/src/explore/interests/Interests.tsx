// 我的兴趣 —— 整张面板是一只口袋：上半截插着方向签，抽得越高今日里看得越多；下半截是正面，
// 写着每张签叫什么，和选中那个方向的来历。改动马上生效，都能撤销。

import {
    createEffect,
    createMemo,
    createSignal,
    For,
    Match,
    on,
    Show,
    Switch,
} from "solid-js";
import type { Edition } from "../../api/client";
import { groupOf } from "../../library/shelf";
import { roam } from "../../paper/roam";
import { navigate } from "../../router";
import type { MenuEntry } from "../../ui/menu";
import Sheet from "../../ui/Sheet";
import Title from "../../ui/Title";
import { AREAS } from "./areas";
import Detail from "./Detail";
import {
    alike,
    directionCalled,
    follow,
    interests,
    loadDirections,
    mute,
    nameOf,
    pin,
    unfollow,
    unweigh,
    type Direction,
} from "./directions";
import { focusOn, ringing } from "./focus";
import Follow from "./Follow";
import { createLooks } from "./look";
import Rack from "./Rack";
import { createSeats } from "./seats";
import { s } from "./strings";
import "./interests.css";

function Body(props: {
    first: string | undefined;
    edition: Edition | undefined;
    still: boolean;
}) {
    let root!: HTMLDivElement;
    let front!: HTMLDivElement;
    const seats = createSeats();
    const looks = createLooks(() => interests.papers);
    const [selected, select] = createSignal<string>();
    const [renaming, setRenaming] = createSignal(false);
    const [adding, setAdding] = createSignal<HTMLElement>();
    const list = createMemo(() =>
        seats.list().filter((direction) => !seats.gone(direction)),
    );
    const current = createMemo(
        () =>
            list().find(({ key }) => key === selected()) ??
            list().find((one) => alike(nameOf(one), props.first ?? "")) ??
            list().at(0),
    );
    /** 选中它，焦点也过去：上下键调的总是选中的那一张 */
    const goTo = (key: string | undefined, ring: boolean) => {
        select(key);
        const slips = root.querySelectorAll<HTMLElement>("[data-seat]");
        focusOn(
            [...slips].find((el) => el.dataset.seat === key),
            ring,
        );
    };

    void loadDirections();
    // 刚加上的、撤销以后回来的，都选中给人看
    let typed = false;
    createEffect(
        on(
            () => interests.list.map(({ key }) => key),
            (now, before) => {
                const fresh = now.findLast((key) => !before?.includes(key));
                if (!before?.length || !fresh) return;
                goTo(fresh, typed || ringing());
                typed = false;
            },
        ),
    );
    /** byKey 说明是用键盘加的。已经有了的，带去看它 */
    const add = (name: string, byKey: boolean) => {
        const known = directionCalled(name);
        if (known) goTo(known.key, byKey);
        else typed = byKey;
        void follow(name);
    };
    // 换一个方向从头看起，没改完的名字不带过去
    createEffect(
        on(
            () => current()?.key,
            () => {
                setRenaming(false);
                front.scrollTop = 0;
            },
        ),
    );
    /** 打开后方向键马上能用；读到之前先等着 */
    let waiting = true;
    createEffect(() => {
        const first = current()?.key;
        if (!waiting || !first) return;
        waiting = false;
        queueMicrotask(() => goTo(first, props.still));
    });

    const remove = (direction: Direction) => {
        const all = list();
        const at = all.indexOf(direction);
        const next = (all[at + 1] ?? all[at - 1])?.key;
        goTo(next, ringing());
        void unfollow(direction);
    };
    const renameOf = (direction: Direction) => {
        select(direction.key);
        setRenaming(true);
    };
    const menuOf = (direction: Direction): MenuEntry[] => {
        const { id, pinned, muted, tuned } = direction;
        return [
            {
                label: pinned ? s.unpin : s.pin,
                icon: "pin",
                run: () => void pin(direction, !pinned),
            },
            {
                label: muted ? s.unmute : s.mute,
                icon: muted ? "eye" : "eyeOff",
                run: () => void mute(direction, !muted),
            },
            {
                label: s.unweigh,
                icon: "retry",
                disabled: !tuned,
                run: () => void unweigh(direction),
            },
            "-",
            {
                label: s.rename,
                icon: "edit",
                keys: "F2",
                run: () => renameOf(direction),
            },
            {
                label: s.openGroup,
                icon: "library",
                disabled: !groupOf(id),
                run: () => navigate({ page: "tasks", group: id }),
            },
            "-",
            {
                label: s.remove,
                icon: "trash",
                keys: "⌫",
                danger: true,
                run: () => remove(direction),
            },
        ];
    };
    const basis = () => {
        const { papers, groups } = interests.signals ?? {};
        return papers && list().length ? s.basis(papers, groups ?? 0) : "";
    };
    /** 一张签都没有时，怎么拨也就不用说了 */
    const bare = () => (interests.loaded ? !list().length : interests.failed);
    /** 和 Mac 应用一样，鼠标点按钮时焦点留在签上，接着按上下键调的还是它 */
    const keepFocus = (e: MouseEvent) => {
        if ((e.target as Element).closest("button")) e.preventDefault();
    };
    return (
        <div class="pocket" ref={(el) => (root = el)} onMouseDown={keepFocus}>
            <header class="pocket-head">
                <h2>{s.title}</h2>
                <Show when={!bare()}>
                    <p>
                        <Title text={s.hint} />
                    </p>
                </Show>
            </header>
            <Show
                when={interests.loaded}
                fallback={<div class="pocket-rack pocket-bare" />}
            >
                <Rack
                    seats={seats}
                    selected={current()?.key}
                    looks={looks}
                    rising={!props.still}
                    adding={!!adding()}
                    menuOf={menuOf}
                    onSelect={select}
                    onRemove={remove}
                    onRename={renameOf}
                    onAdd={setAdding}
                />
            </Show>
            <div
                class="pocket-front"
                ref={(el) => (front = el)}
                onKeyDown={roam}
            >
                <Switch>
                    <Match when={current()} keyed>
                        {(direction) => (
                            <div class="interest">
                                <Detail
                                    direction={direction}
                                    edition={props.edition}
                                    renaming={renaming()}
                                    onRename={setRenaming}
                                    onRemove={() => remove(direction)}
                                />
                            </div>
                        )}
                    </Match>
                    <Match when={interests.loaded}>
                        <div class="interest-none">
                            <h3>{s.emptyTitle}</h3>
                            <p>
                                <Title text={s.emptyText} />
                            </p>
                            <div>
                                <For each={AREAS}>
                                    {({ name, topics }) => (
                                        <button
                                            type="button"
                                            class="ui-pill"
                                            title={s.topics(topics)}
                                            aria-label={s.area(name, topics)}
                                            onClick={() => void follow(name)}
                                        >
                                            {name}
                                        </button>
                                    )}
                                </For>
                            </div>
                        </div>
                    </Match>
                    <Match when={interests.failed}>
                        <div class="interest-none">
                            <h3>{s.failed}</h3>
                            <p>
                                <Title text={s.failedText} />
                            </p>
                            <div>
                                <button
                                    type="button"
                                    class="ui-pill"
                                    onClick={() => void loadDirections()}
                                >
                                    {s.retry}
                                </button>
                            </div>
                        </div>
                    </Match>
                </Switch>
                <Show when={interests.loaded}>
                    <p class="pocket-colophon">
                        <Title text={`${basis()}${s.sent}`} />
                    </p>
                </Show>
            </div>
            <Follow
                at={adding()}
                onClose={() => setAdding(undefined)}
                onPick={add}
            />
        </div>
    );
}

export default function Interests(props: {
    open: boolean;
    /** 从哪里打开的，面板由此展开 */
    origin(): Element | undefined;
    /** 先看叫这个名字的方向 */
    first?: string;
    /** 今天这一期；在看往期时没有 */
    edition: Edition | undefined;
    /** 键盘打开的，签直接在原处 */
    still: boolean;
    onClose(): void;
}) {
    return (
        <Sheet
            open={props.open}
            onClose={() => props.onClose()}
            origin={props.origin}
            label={s.title}
            class="interests"
        >
            <Body
                first={props.first}
                edition={props.edition}
                still={props.still}
            />
        </Sheet>
    );
}
