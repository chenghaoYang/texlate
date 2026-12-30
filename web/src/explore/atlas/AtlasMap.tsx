// 地图本体：画布、浮在上面的字、坐标轴与圈选，以及手势。
// 看什么由 model 决定，这里只管怎么画、怎么走。

import {
    batch,
    createEffect,
    createMemo,
    createSignal,
    on,
    onCleanup,
    onMount,
    Show,
} from "solid-js";
import Icon from "../../components/Icon";
import { calmMotion } from "../../motion/spring";
import { interfacePaper } from "../../theme/preferences";
import { createAxes, type Axes } from "./axes";
import type { View, Viewport } from "./camera";
import type { Rect } from "./cells";
import type { Isle, Paper } from "./chart";
import { createFit } from "./fit";
import { listen } from "./gestures";
import type { Box, Layout, Lens } from "./lenses";
import { TITLES } from "./levels";
import { readLook } from "./look";
import type { Choice, Model } from "./model";
import { createNames, type Names } from "./names";
import { farthest, follow, leaving, origins, type Left } from "./resume";
import { compose, gapLine } from "./scene";
import { createStage, type Stage } from "./stage";
import { s } from "./strings";
import { coastFor, type Survey } from "./survey";
import type { Target } from "./tags";
import { citation, time, type Sheet } from "./timeline";

export interface MapHandle {
    home(): void;
    zoom(factor: number): void;
    /** 让选中的东西进入视野；closer 时顺便推近到看得清题目 */
    reveal(choice: Choice, closer?: boolean): void;
    /** 从当前论文出发，沿方向走到最近的一篇 */
    step(dx: number, dy: number): Paper | undefined;
}

/** 离圆点多近算点中，像素 */
const TOUCH = 14;
/** 停多久才写出题目，毫秒；刚看过一个时下一个只等 NEXT，免得指针路过时闪个不停 */
const PAUSE = 300;
const NEXT = 150;
/** 选中的论文和它的邻里离左右、上下两边至少这么远，像素；名字写在点的旁边，也要留出来 */
const AIR = [84, 44] as const;
/** 可见区变了、排列没变时只是挪一挪，走得比换排列快几倍 */
const HASTE = 2.2;
/** 可见区的长宽变了一点点，不必重新分行 */
const alike = (a: number, b: number): boolean => Math.abs(a / b - 1) < 0.02;

let opened = false;
let left: Left | undefined;

const focusOf = (target: Target | undefined): unknown =>
    target && ("isle" in target ? target.isle : "gap" in target && target.gap);

export default function AtlasMap(props: {
    survey: Survey;
    model: Model;
    /** 四边被浮层挡住的宽度：上、右、下、左 */
    inset: Viewport["inset"];
    /** 左边挡住的部分里，行首占多宽；没有分行时为 0 */
    gutter: number;
    /** 画好以后给出，撤下时收回 */
    ready(handle: MapHandle | undefined): void;
    /** 画不出 WebGL，改用列表 */
    unable(): void;
    /** 是否已离开全貌；画面中央是哪座岛 */
    onView(away: boolean, here: Isle | undefined): void;
    onOpen(paper: Paper): void;
    onMenu(e: MouseEvent, target: Target | undefined): void;
    describedBy: string;
}) {
    let host!: HTMLDivElement;
    let canvas!: HTMLCanvasElement;
    let under!: HTMLDivElement;
    let over!: HTMLDivElement;
    let tags!: HTMLDivElement;
    let arrow!: HTMLButtonElement;
    let stage: Stage | undefined;
    let names: Names | undefined;
    let axes: Axes | undefined;
    /** 论文正在路上，或者还没有画过 */
    let away = true;
    let stale = true;
    /** 坐标轴是照哪个排列画的 */
    let marked: Layout | undefined;
    /** 正看着全图；放大以后可见区再变，也不重新分行 */
    const [whole, setWhole] = createSignal(true);
    const [loop, setLoop] = createSignal<[number, number][]>();
    /** 焦点是用键盘移进来的；点过地图再按键不算 */
    const [entered, setEntered] = createSignal(false);
    /** 指针停在岛或问号上；停在论文上的另记在 model.hover，与列表、搜索共用 */
    const [glance, setGlance] = createSignal<
        { target: Exclude<Target, { paper: Paper }>; land: boolean } | undefined
    >(undefined, {
        equals: (a, b) =>
            a?.land === b?.land && focusOf(a?.target) === focusOf(b?.target),
    });

    const { chart, home, bridges } = props.survey;
    const fit = createFit(() => host);
    const model = () => props.model;
    /** 没有被浮层挡住的区域 */
    const room = (): Rect => {
        const [top, right, bottom, leftSide] = props.inset;
        return {
            x: leftSide,
            y: top,
            w: host.clientWidth - leftSide - right,
            h: host.clientHeight - top - bottom,
        };
    };
    /** 哪种排列，照多大一块地方排 */
    const sheet = createMemo<Sheet & { lens: Lens }, undefined>(
        (was) => {
            const lens = model().lens();
            const measured = fit() && host;
            return was?.lens === lens && !whole()
                ? was
                : { ...(measured ? room() : { w: 1, h: 1 }), lens };
        },
        undefined,
        {
            equals: (a, b) =>
                a.lens === b.lens &&
                (a.lens === "meaning" || (alike(a.w, b.w) && alike(a.h, b.h))),
        },
    );
    const layout = createMemo((): Layout => {
        const { lens } = sheet();
        return lens === "meaning"
            ? home
            : lens === "time"
              ? time(chart, home, sheet())
              : citation(chart, sheet());
    });
    const coast = createMemo(() => coastFor(props.survey, model().present()));
    const picture = createMemo(() =>
        compose(
            chart,
            model(),
            model().lens() === "meaning" ? bridges : [],
            coast(),
        ),
    );

    /** 标签下一帧重排 */
    const rewrite = () => {
        stale = true;
        stage?.wake();
    };

    /** 选中的论文出了画面：在边上指个方向 */
    const pointAway = (area: Rect) => {
        const [paper, more] = model().chosen();
        const spot = paper && !more ? stage!.spot(paper) : undefined;
        const inside =
            !spot ||
            (spot.x > area.x &&
                spot.y > area.y &&
                spot.x < area.x + area.w &&
                spot.y < area.y + area.h);
        arrow.hidden = inside;
        if (inside) return;
        const cx = area.x + area.w / 2;
        const cy = area.y + area.h / 2;
        const dx = spot.x - cx;
        const dy = spot.y - cy;
        const reach = Math.min(
            (area.w / 2 - 22) / Math.max(1e-6, Math.abs(dx)),
            (area.h / 2 - 22) / Math.max(1e-6, Math.abs(dy)),
        );
        arrow.style.translate = `${cx + dx * reach - 14}px ${cy + dy * reach - 14}px`;
        arrow.style.rotate = `${Math.atan2(dy, dx)}rad`;
    };

    const onFrame = () => {
        if (!stage || !names || !axes) return;
        const { camera } = stage;
        const area = room();
        if (away !== stage.travelling()) {
            away = !away;
            for (const el of [over, under])
                el.toggleAttribute("data-away", away);
        }
        // 减少动态时论文不走路，直接就位，刻度也要跟着换
        if (!away && marked !== layout()) axes.show((marked = layout()));
        setWhole(camera.atHome());
        if (stale) {
            const { scene, ...what } = picture();
            names.write(
                {
                    ...what,
                    layout: layout(),
                    present: model().present(),
                    alpha: scene.alpha,
                },
                props.gutter,
            );
            stale = false;
        }
        // 名字在路上就开始安排，到了就能写
        if (names.follow(area, away)) stage.wake();
        if (away) return;
        axes.follow(area);
        pointAway(area);
        const { k } = camera.view;
        const closer = k > 1.05;
        /** 岛名已经退场，或者岛大得名字在画面外 */
        const lost =
            closer && (camera.scale() * layout().near > TITLES || k > 1.7);
        const here = lost
            ? stage.isleAt(area.x + area.w / 2, area.y + area.h / 2)
            : -1;
        props.onView(closer, chart.isles[here]);
    };

    const targetAt = (x: number, y: number): Target | undefined => {
        const tag = names?.at(x, y);
        if (tag) return tag;
        // 行首盖住的那一条不能点
        if (props.gutter && x < props.inset[3] - 8) return undefined;
        const paper = stage?.nearest(x, y, TOUCH);
        if (paper) return { paper };
        const isle = chart.isles[stage?.isleAt(x, y) ?? -1];
        return isle && { isle };
    };
    const within = (path: [number, number][]): Paper[] =>
        [...model().present()].filter((paper) => {
            const { x, y } = stage!.spot(paper);
            let inside = false;
            for (let i = 0, j = path.length - 1; i < path.length; j = i++) {
                const [ax, ay] = path[i];
                const [bx, by] = path[j];
                if (
                    ay > y !== by > y &&
                    x < ((bx - ax) * (y - ay)) / (by - ay) + ax
                )
                    inside = !inside;
            }
            return inside;
        });

    const boxOf = (papers: readonly Paper[], margin: number): Box => {
        const { x, y } = layout();
        const xs = papers.map(({ index }) => x[index]);
        const ys = papers.map(({ index }) => y[index]);
        return [
            Math.min(...xs) - margin,
            Math.min(...ys) - margin,
            Math.max(...xs) + margin,
            Math.max(...ys) + margin,
        ];
    };
    const go = (view: View) => {
        stage?.camera.fly(view, calmMotion());
        stage?.wake();
    };
    /** 用户自己放大到的比例。为了看全一篇的邻里而缩小过时记着，取消选择后放大回来 */
    let before: number | undefined;
    /** 让这些论文都进入视野。centred 时摆到正中，否则能不动就不动 */
    const gather = (
        papers: readonly Paper[],
        scale: number,
        centred = false,
    ) => {
        const { camera } = stage!;
        const { x, y, k } = camera.goal();
        const next = camera.holding(
            boxOf(papers, 0),
            AIR,
            scale / camera.base(),
            centred,
        );
        if (
            Math.abs(next.k / k - 1) > 1e-3 ||
            Math.hypot(next.x - x, next.y - y) * camera.base() * k > 1
        )
            go(next);
        return next.k * camera.base();
    };
    const handle: MapHandle = {
        home() {
            before = undefined;
            if (stage) go(stage.camera.home());
        },
        zoom(factor) {
            if (!stage) return;
            before = undefined;
            const { x, y, k } = stage.camera.goal();
            go({ x, y, k: k * factor });
        },
        reveal(choice, closer) {
            if (!stage) return;
            const { camera } = stage;
            const { reach, near } = layout();
            if (choice.kind !== "papers") {
                before = undefined;
                const isles =
                    choice.kind === "isle" ? [choice.isle] : choice.gap.isles;
                const papers = isles.flatMap((isle) => isle.papers);
                go(camera.framing(boxOf(papers, reach * 0.9)));
                return;
            }
            // 有关系的几篇一起看得见，光看见它自己没有用
            const ties = [...model().ties(), ...(model().path() ?? [])];
            const own = before ?? camera.base() * camera.goal().k;
            const got = gather(
                [
                    ...choice.papers,
                    ...ties.flatMap(({ from, to }) => [from, to]),
                ],
                // 推近时到题目放得下的那一档
                closer ? Math.max(own, (TITLES * 1.1) / near) : own,
                closer,
            );
            before = got < own * 0.99 ? own : undefined;
        },
        step(dx, dy) {
            if (!stage) return undefined;
            const now = model().chosen().at(-1);
            const area = room();
            const from = now
                ? stage.spot(now)
                : { x: area.x + area.w / 2, y: area.y + area.h / 2 };
            let best: Paper | undefined;
            let least = Infinity;
            for (const paper of model().present()) {
                if (paper === now) continue;
                const spot = stage.spot(paper);
                const x = spot.x - from.x;
                const y = spot.y - from.y;
                const along = now ? x * dx + y * dy : Math.hypot(x, y);
                const aside = now ? Math.abs(x * dy) + Math.abs(y * dx) : 0;
                if (now && along <= 2) continue;
                // 偏离方向的距离算得更重，先走正前方的
                const cost = along + aside * 2.4;
                if (cost < least) {
                    least = cost;
                    best = paper;
                }
            }
            return best;
        },
    };

    /**
     * 第一次摆上去：接着离开前看。图重画过时，论文从旧位置走到新位置。返回旧图里没有的
     * 那几篇，它们稍后再长出来。
     */
    const enter = (stage: Stage, next: Layout): Paper[] => {
        const from =
            left?.lens === next.lens ? origins(left, chart) : undefined;
        if (!left || !from?.size) {
            stage.arrange(next, true);
            return [];
        }
        const { camera } = stage;
        const travels = !calmMotion() && farthest(from, next) > next.near * 0.2;
        if (travels) {
            const [x, y] = [next.x.slice(), next.y.slice()];
            for (const [{ index }, spot] of from) [x[index], y[index]] = spot;
            stage.arrange({ ...next, x, y }, true);
            // 第一帧和离开前一模一样，越界也照旧
            const k = left.scale / camera.base();
            Object.assign(camera.view, left.view, { k });
        }
        stage.arrange(next, !travels);
        if (!left.home) {
            const [x, y] = follow(left.view, from, next);
            camera.fly({ x, y, k: left.scale / camera.base() }, !travels);
        }
        return chart.papers.filter((paper) => !from.has(paper));
    };

    onMount(() => {
        stage = createStage(canvas, chart, onFrame);
        if (!stage) {
            props.unable();
            return;
        }
        names = createNames(tags, stage, props.survey);
        axes = createAxes(under, over, stage);
        const { camera } = stage;
        const wake = () => stage?.wake();

        const resize = () => {
            stage?.resize(
                {
                    width: Math.max(1, host.clientWidth),
                    height: Math.max(1, host.clientHeight),
                    inset: props.inset,
                },
                calmMotion(),
            );
            rewrite();
        };
        resize();
        /** 窗口上一次改大小是什么时候 */
        let resized = -Infinity;
        createEffect(
            on(
                fit,
                () => {
                    resized = performance.now();
                    resize();
                },
                { defer: true },
            ),
        );
        // 信息栏开合会改变可见区，先量好再让选中的几篇进去，两件事放在一起才有先后
        createEffect(
            on(
                [() => props.inset, model().choice],
                ([inset, choice], was) => {
                    if (inset !== was?.[0]) resize();
                    const old = was?.[1];
                    if (choice === old) return;
                    if (choice?.kind === "papers") handle.reveal(choice);
                    else if (!choice && before && old?.kind === "papers")
                        gather(old.papers.slice(-1), before);
                    if (!choice) before = undefined;
                },
                { defer: true },
            ),
        );

        createEffect(() => {
            if (!interfacePaper()) return;
            names?.restyle();
            rewrite();
            stage?.dress(readLook(host));
        });
        let fresh: Paper[] = [];
        createEffect(
            on(layout, (next, old) => {
                before = undefined;
                rewrite();
                if (!stage) return;
                if (!old) fresh = enter(stage, next);
                else if (old.lens !== next.lens)
                    stage.arrange(next, calmMotion());
                else {
                    // 窗口正在变时一步到位，跟得上手
                    const now = performance.now() - resized < 100;
                    stage.arrange(next, calmMotion() || now, HASTE);
                }
            }),
        );
        let first = true;
        createEffect(() => {
            const { scene } = picture();
            if (first && fresh.length) {
                const present = scene.present.slice();
                for (const { index } of fresh) present[index] = 0;
                stage?.show({ ...scene, present }, true);
                first = false;
            }
            stage?.show(scene, first || calmMotion());
            // 本次会话第一次打开：一层一层把纸放下
            if (!opened && !calmMotion()) stage?.unfold();
            first = false;
            opened = true;
            rewrite();
        });

        let wait: ReturnType<typeof setTimeout> | undefined;
        /** 介绍是不是正写着；上一个是什么时候收起的 */
        let told = false;
        let closed = -Infinity;
        createEffect(
            on([model().hover, glance], ([paper, near]) => {
                clearTimeout(wait);
                const now = performance.now();
                if (told) closed = now;
                told = false;
                const { target, land } = near ?? {};
                stage?.point(
                    paper
                        ? { paper }
                        : !target
                          ? {}
                          : "isle" in target
                            ? { isles: [target.isle.index] }
                            : {
                                  isles: target.gap.isles.map(
                                      ({ index }) => index,
                                  ),
                                  line: gapLine(target.gap),
                              },
                );
                names?.point(undefined);
                wake();
                if (!paper && !target) return;
                wait = setTimeout(
                    () => {
                        told = true;
                        names?.point(paper ? { paper } : target, land);
                        wake();
                    },
                    now - closed < PAUSE ? NEXT : PAUSE,
                );
            }),
        );
        onCleanup(() => clearTimeout(wait));

        /** 上一次点按：双击的第一下可能已经让地图动了，第二下不再按新位置重认 */
        let struck: { paper?: Paper; flew: boolean } = { flew: false };
        const stop = listen(host, {
            pan(dx, dy) {
                if (dx || dy) before = undefined;
                camera.pan(dx, dy);
                wake();
            },
            zoom(factor, x, y) {
                before = undefined;
                camera.zoom(factor, x, y);
                wake();
            },
            release(vx, vy) {
                camera.release(vx, vy);
                wake();
            },
            hover(at) {
                const target = at && targetAt(...at);
                const paper = target && "paper" in target;
                batch(() => {
                    model().setHover(paper ? target.paper : undefined);
                    setGlance(
                        !target || paper
                            ? undefined
                            : { target, land: !names?.at(...at) },
                    );
                });
            },
            tap(x, y, e) {
                host.focus({ preventScroll: true });
                setEntered(false);
                if (e.detail > 1) return;
                const target = targetAt(x, y);
                struck = { flew: false };
                if (!target) {
                    if (!e.shiftKey) model().setChoice(undefined);
                    return;
                }
                if ("paper" in target) {
                    const { paper } = target;
                    struck.paper = paper;
                    if (e.shiftKey || e.metaKey) model().toggle(paper);
                    else model().choose([paper]);
                    return;
                }
                const choice: Choice =
                    "gap" in target
                        ? { kind: "gap", gap: target.gap }
                        : { kind: "isle", isle: target.isle };
                struck.flew = camera.view.k < 1.2 || "gap" in target;
                model().setChoice(choice);
                if (struck.flew) handle.reveal(choice);
            },
            twice(x, y) {
                if (struck.paper) props.onOpen(struck.paper);
                if (struck.paper || struck.flew) return;
                before = undefined;
                const [wx, wy] = camera.toWorld(x, y);
                const { view } = camera;
                go({
                    x: wx + (view.x - wx) / 2,
                    y: wy + (view.y - wy) / 2,
                    k: view.k * 2,
                });
            },
            lasso(path, done) {
                setLoop(done ? undefined : path && [...path]);
                if (!done || !path || path.length < 4) return;
                const caught = within(path);
                if (caught.length) model().choose(caught);
            },
        });
        props.ready(handle);
        onCleanup(() => {
            props.ready(undefined);
            left = leaving(chart, layout(), camera);
            stop();
            names?.dispose();
            stage?.dispose();
        });
    });

    return (
        <>
            <div
                ref={(el) => (host = el)}
                class="atlas-map"
                tabindex="0"
                role="application"
                aria-label={s.mapLabel}
                aria-describedby={props.describedBy}
                data-entered={entered() && !model().choice() ? "" : undefined}
                onFocus={() => setEntered(host.matches(":focus-visible"))}
                onBlur={() => setEntered(false)}
                onContextMenu={(e) => {
                    const box = host.getBoundingClientRect();
                    props.onMenu(
                        e,
                        targetAt(e.clientX - box.left, e.clientY - box.top),
                    );
                }}
            >
                <div ref={(el) => (under = el)} class="atlas-lines" />
                <canvas ref={(el) => (canvas = el)} />
                <div ref={(el) => (tags = el)} class="atlas-tags" />
                <div ref={(el) => (over = el)} class="atlas-ticks" />
                <Show when={loop()}>
                    {(path) => (
                        <svg class="atlas-lasso" aria-hidden="true">
                            <path
                                d={`M${path()
                                    .map(([x, y]) => `${x} ${y}`)
                                    .join("L")}Z`}
                            />
                        </svg>
                    )}
                </Show>
            </div>
            <button
                ref={(el) => (arrow = el)}
                type="button"
                class="atlas-away ui-glass"
                aria-label={s.backToChosen}
                hidden
                onClick={() => {
                    const choice = model().choice();
                    if (choice) handle.reveal(choice);
                }}
            >
                <Icon name="chevronRight" size={15} />
            </button>
        </>
    );
}
