// 地图本体：画布、浮在上面的字、坐标轴与圈选，以及手势。
// 看什么由 model 决定，这里只管怎么画、怎么走。

import {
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
import { bridgesOf } from "./bridges";
import type { View, Viewport } from "./camera";
import type { Rect } from "./cells";
import type { Chart, Isle, Paper } from "./chart";
import { listen } from "./gestures";
import { citation, meaning, time, type Box, type Lens } from "./lenses";
import { TITLES } from "./levels";
import { readLook } from "./look";
import type { Choice, Model } from "./model";
import { createNames, type Names, type Target } from "./names";
import { compose } from "./scene";
import { createStage, type Stage } from "./stage";
import { s } from "./strings";

export interface MapHandle {
    home(): void;
    zoom(factor: number): void;
    /** 让选中的东西进入视野；closer 时顺便推近到看得清题目 */
    reveal(choice: Choice, closer: boolean): void;
    /** 从当前论文出发，沿方向走到最近的一篇 */
    step(dx: number, dy: number): Paper | undefined;
}

/** 筛选连续变化时，标签最多隔这么久重排一次，毫秒 */
const BEAT = 120;
/** 离圆点多近算点中，像素 */
const TOUCH = 14;
/** 第一次停在论文上等一下再写出题目，免得指针路过时闪个不停，毫秒 */
const PAUSE = 120;

let opened = false;
/** 从阅读器回来时，仍看着离开前的那一处 */
let left: { built: number; lens: Lens; view: View } | undefined;

export default function AtlasMap(props: {
    chart: Chart;
    /** 数据的版本，换了就不再沿用离开前的视角 */
    built: number;
    model: Model;
    /** 四边被浮层挡住的宽度：上、右、下、左 */
    inset: Viewport["inset"];
    ready(handle: MapHandle): void;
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
    let arrived = false;
    let stale = true;
    let written = 0;
    const [loop, setLoop] = createSignal<[number, number][]>();

    const model = () => props.model;
    const layouts = createMemo(() => {
        const home = meaning(props.chart);
        return {
            meaning: home,
            time: time(props.chart, home),
            citation: citation(props.chart),
        };
    });
    const layout = () => layouts()[model().lens()];
    const bridges = createMemo(() => bridgesOf(props.chart, layouts().meaning));
    const picture = createMemo(() =>
        compose(
            props.chart,
            model(),
            model().lens() === "meaning" ? bridges() : [],
        ),
    );

    const room = (): Rect => {
        const [top, right, bottom, leftSide] = props.inset;
        return {
            x: leftSide,
            y: top,
            w: host.clientWidth - leftSide - right,
            h: host.clientHeight - top - bottom,
        };
    };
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
        if (stage.travelling()) {
            if (arrived) {
                arrived = false;
                names.hush();
                over.dataset.away = under.dataset.away = "";
            }
            names.follow(area);
            return;
        }
        if (!arrived) {
            arrived = true;
            stale = true;
            axes.show(layout());
            delete over.dataset.away;
            delete under.dataset.away;
        }
        const now = performance.now();
        if (stale && now - written > BEAT) {
            const { only, isles, bridges, captions } = picture();
            names.write({
                layout: layout(),
                present: model().present(),
                chosen: model().chosen(),
                only,
                isles,
                bridges,
                captions,
            });
            stale = false;
            written = now;
        }
        names.follow(area);
        axes.follow(area);
        pointAway(area);
        if (stale) stage.wake();
        const { k } = camera.view;
        const faded = camera.scale() * layout().near > TITLES || k > 1.7;
        const here = faded
            ? stage.isleAt(area.x + area.w / 2, area.y + area.h / 2)
            : -1;
        props.onView(k > 1.05, props.chart.isles[here]);
    };

    const paperAt = (x: number, y: number): Paper | undefined => {
        const tag = names?.at(x, y);
        if (tag) return "paper" in tag ? tag.paper : undefined;
        return stage?.nearest(x, y, TOUCH);
    };
    const targetAt = (x: number, y: number): Target | undefined => {
        const tag = names?.at(x, y);
        if (tag) return tag;
        const paper = stage?.nearest(x, y, TOUCH);
        if (paper) return { paper };
        const isle = props.chart.isles[stage?.isleAt(x, y) ?? -1];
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
    const handle: MapHandle = {
        home() {
            if (stage) go(stage.camera.framing(layout().box));
        },
        zoom(factor) {
            if (!stage) return;
            const { x, y, k } = stage.camera.view;
            go({ x, y, k: k * factor });
        },
        reveal(choice, closer) {
            if (!stage) return;
            const { camera } = stage;
            const { reach, x, y, near } = layout();
            if (choice.kind !== "papers") {
                const isles =
                    choice.kind === "isle" ? [choice.isle] : choice.gap.isles;
                const papers = isles.flatMap((isle) => isle.papers);
                go(camera.framing(boxOf(papers, reach * 0.9)));
                return;
            }
            const [paper, more] = choice.papers;
            if (more) {
                go(camera.framing(boxOf(choice.papers, reach * 0.5)));
                return;
            }
            const spot = stage.spot(paper);
            const area = room();
            const safe =
                spot.x > area.x + 70 &&
                spot.y > area.y + 40 &&
                spot.x < area.x + area.w - 70 &&
                spot.y < area.y + area.h - 40;
            // 题目放得下的那一档
            const readable = (TITLES * 1.1) / near / camera.base();
            if (safe && !(closer && camera.view.k < readable)) return;
            go({
                x: x[paper.index],
                y: y[paper.index],
                k: closer ? Math.max(camera.view.k, readable) : camera.view.k,
            });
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

    onMount(() => {
        stage = createStage(canvas, props.chart, onFrame);
        if (!stage) {
            props.unable();
            return;
        }
        names = createNames(tags, stage, props.chart);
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
        const watch = new ResizeObserver(resize);
        watch.observe(host);
        createEffect(on(() => props.inset, resize, { defer: true }));

        createEffect(() => {
            if (!interfacePaper()) return;
            names?.restyle();
            rewrite();
            stage?.dress(readLook(host));
        });
        createEffect(
            on(layout, (next, before) => {
                stage?.arrange(next, !before || calmMotion());
                if (
                    !before &&
                    left?.built === props.built &&
                    left.lens === next.lens
                )
                    camera.fly(left.view, true);
            }),
        );
        // 本次会话第一次打开：岛屿从水面升起来
        let first = !opened && !calmMotion();
        opened = true;
        createEffect(() => {
            const { scene } = picture();
            if (first)
                stage?.show(
                    {
                        ...scene,
                        present: new Float32Array(scene.present.length),
                    },
                    true,
                );
            stage?.show(scene, !first && calmMotion());
            first = false;
            rewrite();
        });

        let wait: ReturnType<typeof setTimeout> | undefined;
        let rested = 0;
        createEffect(
            on(model().hover, (paper) => {
                clearTimeout(wait);
                stage?.point(paper);
                const tell = () => {
                    names?.point(paper);
                    wake();
                };
                // 刚看过别的题目时立刻接着显示
                if (!paper || performance.now() - rested < 300) tell();
                else wait = setTimeout(tell, PAUSE);
                if (paper) rested = Infinity;
                else rested = performance.now();
            }),
        );
        onCleanup(() => clearTimeout(wait));

        const stop = listen(host, {
            pan(dx, dy) {
                camera.pan(dx, dy);
                wake();
            },
            zoom(factor, x, y) {
                camera.zoom(factor, x, y);
                wake();
            },
            release(vx, vy) {
                camera.release(vx, vy);
                wake();
            },
            hover: (at) => model().setHover(at && paperAt(...at)),
            tap(x, y, e) {
                host.focus({ preventScroll: true });
                const target = targetAt(x, y);
                if (!target) {
                    if (!e.shiftKey) model().setChoice(undefined);
                    return;
                }
                if ("paper" in target) {
                    const { paper } = target;
                    if (e.shiftKey || e.metaKey) model().toggle(paper);
                    else model().choose([paper]);
                    return;
                }
                const choice: Choice =
                    "gap" in target
                        ? { kind: "gap", gap: target.gap }
                        : { kind: "isle", isle: target.isle };
                const whole = camera.view.k < 1.2;
                model().setChoice(choice);
                if (whole || "gap" in target) handle.reveal(choice, false);
            },
            twice(x, y) {
                const paper = paperAt(x, y);
                if (paper) {
                    props.onOpen(paper);
                    return;
                }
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
            left = {
                built: props.built,
                lens: model().lens(),
                view: { ...camera.view },
            };
            stop();
            watch.disconnect();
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
                <div ref={(el) => (over = el)} class="atlas-ticks" />
                <div ref={(el) => (tags = el)} class="atlas-tags" />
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
                    if (choice) handle.reveal(choice, false);
                }}
            >
                <Icon name="chevronRight" size={15} />
            </button>
        </>
    );
}
