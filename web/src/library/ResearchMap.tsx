// 研究地图：两侧弧线是按研究方向排列的论文，中间是它们的关键词。
// 一条线只说明一件事：这篇论文的关键词里有这个词。坐标只为排版，不表示相似度。
import {
    createMemo,
    createSignal,
    Index,
    onCleanup,
    onMount,
    Show,
} from "solid-js";
import type { TaskSnapshot } from "../api/client";
import Link from "../components/Link";
import { currentLang } from "../i18n";
import { canRead, paperLabel, searchText } from "../library";
import { navigate, readerHrefWithFrom } from "../router";
import type { LibraryController } from "./controller";
import "../styles/atlas.css";

interface Field {
    id: string;
    name: string;
    tone: string;
    items: Item[];
}
interface Word {
    key: string;
    text: string;
    items: Item[];
}
interface Item {
    id: string;
    task: TaskSnapshot;
    title: string;
    gist: string;
    ready: boolean;
    field: Field;
    words: Word[];
}
interface Row {
    kind: "head" | "paper" | "more";
    field: Field;
    items: Item[];
    text: string;
    h: number;
    side: number;
    x: number;
    y: number;
    w: number;
}
interface Spot {
    kind: "paper" | "word" | "field";
    id: string;
}
interface Focus {
    item?: Item;
    tone: string;
    kicker: string;
    title: string;
    text: string;
    words: Word[];
    lit: Set<Item>;
    list: { item: Item; why: string }[];
    total: number;
}

const routeOf = (task: TaskSnapshot) => readerHrefWithFrom(task.task_id);
const CAP = 24; // 同时标注的论文上限，超出后各方向按比例分配，点选方向逐页查看
const HUES = [206, 18, 158, 268, 40, 330, 186, 92];
const PLAIN = "color-mix(in oklab, var(--ink) 55%, var(--panel))";
const ARROWS: Record<string, [number, number]> = {
    ArrowUp: [0, -1],
    ArrowDown: [0, 1],
    ArrowLeft: [-1, 0],
    ArrowRight: [1, 0],
};
const tr = (zh: string, en: string) => (currentLang() === "zh" ? zh : en);
const papers = (n: number) => `${n} paper${n === 1 ? "" : "s"}`;
const clamp = (n: number, min: number, max: number) =>
    Math.max(min, Math.min(max, n));
const same = (a: Spot | undefined, b: Spot) =>
    !!a && a.kind === b.kind && a.id === b.id;
const flag = (on: unknown) => (on ? "" : undefined);

export default function ResearchMap(props: {
    tasks: TaskSnapshot[];
    catalog: LibraryController;
}) {
    let root!: HTMLElement;
    let plate!: HTMLDivElement;
    let view!: HTMLDivElement;
    let dragged = false;
    const [width, setWidth] = createSignal(960);
    const [scale, setScale] = createSignal(1);
    const [pick, setPick] = createSignal<Spot>();
    const [hover, setHover] = createSignal<Spot>();
    const [opened, setOpened] = createSignal<{ id: string; page: number }>();

    const atlas = createMemo(() => {
        const items = new Map<string, Item>();
        const words = new Map<string, Word>();
        const fields = new Map<string, Field>();
        const loose: Field = {
            id: "",
            name: tr("未分组", "Ungrouped"),
            tone: PLAIN,
            items: [],
        };
        props.catalog.groups().forEach((g, i) => {
            const tone = `color-mix(in oklab, hsl(${HUES[i % HUES.length]} 48% 50%) 72%, var(--ink))`;
            fields.set(g.id, { id: g.id, name: g.name, tone, items: [] });
        });
        for (const task of props.tasks) {
            const info = props.catalog.paper(task.task_id);
            const field = fields.get(info?.group_id ?? "") ?? loose;
            const gist = info?.summary || info?.abstract || "";
            const item: Item = {
                id: task.task_id,
                task,
                title: paperLabel(task),
                gist,
                ready: canRead(task),
                field,
                words: [],
            };
            for (const raw of info?.keywords ?? []) {
                const text = raw.trim();
                const key = searchText(text);
                if (!key || item.words.some((w) => w.key === key)) continue;
                const word: Word = words.get(key) ?? { key, text, items: [] };
                words.set(key, word);
                word.items.push(item);
                item.words.push(word);
            }
            field.items.push(item);
            items.set(item.id, item);
        }
        // 跨方向的词排在前面；六成以上论文都有的词区分不出什么，排到最后。
        const rank = (w: Word) =>
            (w.items.length > items.size * 0.6 ? 0 : 1e6) +
            (w.items.some((i) => i.field !== w.items[0].field) ? 1e5 : 0) +
            w.items.length;
        const all = [...words.values()];
        const shared = all.filter((w) => w.items.length > 1);
        const ranked = (shared.length ? shared : all).sort(
            (a, b) => rank(b) - rank(a) || a.key.localeCompare(b.key),
        );
        return {
            items,
            words,
            ranked,
            shared: shared.length > 0,
            fields: [...fields.values(), loose].filter((f) => f.items.length),
        };
    });

    const read = (at?: Spot): Focus | undefined => {
        const { items, words, fields, ranked } = atlas();
        const item = at?.kind === "paper" ? items.get(at.id) : undefined;
        const word = at?.kind === "word" ? words.get(at.id) : undefined;
        const field =
            at?.kind === "field"
                ? fields.find((f) => f.id === at.id)
                : undefined;
        if (item) {
            const kin = new Map<Item, Word[]>();
            for (const w of item.words)
                for (const other of w.items)
                    if (other !== item)
                        kin.set(other, [...(kin.get(other) ?? []), w]);
            // 共有的词越少见，关联越具体，排得越靠前。
            const weight = (list: Word[]) =>
                list.reduce((n, w) => n + 1 / w.items.length, 0);
            const near = [...kin].sort((a, b) => weight(b[1]) - weight(a[1]));
            const list = near.slice(0, 6).map(([other, by]) => ({
                item: other,
                why: by.map((w) => w.text).join(" · "),
            }));
            return {
                item,
                list,
                tone: item.field.tone,
                title: item.title,
                words: item.words,
                total: near.length,
                kicker: [item.field.name, item.task.arxiv_id]
                    .filter(Boolean)
                    .join(" · "),
                text:
                    item.gist ||
                    tr(
                        "这篇论文还没有要点。",
                        "No summary for this paper yet.",
                    ),
                lit: new Set([item, ...list.map((k) => k.item)]),
            };
        }
        const from = word?.items ?? field?.items;
        if (!from) return undefined;
        const n = from.length;
        const tally = (w: Word) =>
            w.items.filter((i) => i.field === field).length;
        const terms = (i: Item) =>
            i.words
                .filter((w) => w.items.length > 1)
                .slice(0, 3)
                .map((w) => w.text)
                .join(" · ");
        return {
            tone: field?.tone ?? PLAIN,
            title: word?.text ?? field?.name ?? "",
            total: n,
            lit: new Set(from),
            kicker: word
                ? tr("关键词", "Keyword")
                : tr("研究方向", "Research group"),
            text: word
                ? tr(
                      `${n} 篇论文的关键词里有它。`,
                      `A keyword in ${papers(n)}.`,
                  )
                : tr(`共 ${n} 篇论文。`, `${papers(n)} in this group.`),
            words: word
                ? [word]
                : ranked
                      .filter((w) => tally(w) > 0)
                      .sort((a, b) => tally(b) - tally(a)),
            list: from
                .slice(0, 30)
                .map((i) => ({ item: i, why: word ? i.field.name : terms(i) })),
        };
    };
    const detail = createMemo(() => read(pick()));
    const focus = createMemo(() => read(hover()) ?? detail());

    // 每行独占一个固定高度的格子，节点与文字同高，因此任何宽度下文字都不会相互重叠。
    const plan = createMemo(() => {
        const { fields, items } = atlas();
        const W = width(),
            wide = W >= 620,
            line = wide ? 48 : 60,
            open = opened();
        const crowded = items.size > CAP;
        const solo = crowded
            ? fields.find((f) => f.id === open?.id)
            : undefined;
        const make = (
            kind: Row["kind"],
            field: Field,
            list: Item[],
            text: string,
        ): Row => ({
            kind,
            field,
            items: list,
            text,
            h: kind === "paper" ? line : kind === "head" ? 40 : 36,
            side: 1,
            x: 0,
            y: 0,
            w: 0,
        });
        let labelled = 0;
        const stacks = fields.map((field) => {
            const n = field.items.length;
            const start =
                field === solo
                    ? Math.min(open?.page ?? 0, Math.ceil(n / CAP) - 1) * CAP
                    : 0;
            const quota = !crowded
                ? n
                : !solo
                  ? Math.max(1, Math.round((CAP * n) / items.size))
                  : field === solo
                    ? CAP
                    : 0;
            const list = field.items.slice(start, start + quota);
            const rest = field.items.filter((i) => !list.includes(i));
            const rows = list.map((i) => make("paper", field, [i], i.title));
            const span = `${start + 1}–${start + list.length}`;
            const more =
                field === solo
                    ? tr(
                          `第 ${span} 篇，共 ${n} 篇 · 下一页`,
                          `${span} of ${n} · Next`,
                      )
                    : list.length
                      ? tr(`另有 ${rest.length} 篇`, `${rest.length} more`)
                      : tr(
                            `查看 ${rest.length} 篇`,
                            `Show ${papers(rest.length)}`,
                        );
            if (rest.length) rows.push(make("more", field, rest, more));
            labelled += list.length;
            return { field, rows };
        });
        const limit = wide
            ? Math.max(3, Math.ceil(labelled / 2) + 1)
            : Infinity;
        const blocks = stacks.flatMap(({ field, rows }) => {
            const cut =
                rows.length > limit ? Math.ceil(rows.length / 2) : rows.length;
            return [rows.slice(0, cut), rows.slice(cut)]
                .filter((part) => part.length)
                .map((part, i) => [
                    make(
                        "head",
                        field,
                        field.items,
                        i ? tr("续", "cont.") : String(field.items.length),
                    ),
                    ...part,
                ]);
        });
        const two = wide && blocks.length > 1;
        const tall = (list: Row[][]) =>
            list.flat().reduce((n, row) => n + row.h, 0);
        let split = 0;
        if (two)
            for (let i = 1, best = Infinity; i < blocks.length; i++) {
                const most = Math.max(
                    tall(blocks.slice(0, i)),
                    tall(blocks.slice(i)),
                );
                if (most < best) {
                    best = most;
                    split = i;
                }
            }
        const sides = two
            ? [blocks.slice(0, split), blocks.slice(split)]
            : [blocks];
        const H = Math.max(300, ...sides.map((list) => tall(list))) + 36;
        const F = two ? W : Math.min(W, 640),
            left = (W - F) / 2;
        const half = two ? clamp(W * 0.062, 52, 76) : clamp(F * 0.145, 44, 66);
        const cx = two ? W / 2 : left + half + 6;
        const room = two
            ? W / 2 - half - clamp(W * 0.25, 165, 330) - 22
            : F * 0.15;
        const ry = H / 2 + 14,
            bulge = room * 0.42;
        const edge = (side: number, y: number) =>
            cx +
            side *
                (half +
                    room * 0.58 +
                    bulge * Math.sqrt(1 - ((y - H / 2) / ry) ** 2));
        const bow = (side: number, a: number, b: number) =>
            `M${edge(side, a)} ${a}A${bulge} ${ry} 0 0 ${side > 0 ? 1 : 0} ${edge(side, b)} ${b}`;
        const arcs: { d: string; field?: Field }[] = [];
        sides.forEach((list, i) => {
            const side = two && i === 0 ? -1 : 1;
            let y = (H - tall(list)) / 2;
            arcs.push({ d: bow(side, 10, H - 10) });
            for (const block of list) {
                const top = y + block[0].h + 9;
                for (const row of block) {
                    row.side = side;
                    row.y = y + row.h / 2;
                    row.x = edge(side, row.y);
                    row.w = side > 0 ? left + F - row.x : row.x;
                    y += row.h;
                }
                arcs.push({ d: bow(side, top, y - 9), field: block[0].field });
            }
        });
        return {
            W,
            H,
            two,
            cx,
            half,
            arcs,
            labelled,
            line,
            clampTo: wide ? 2 : 3,
            rows: sides.flat(2),
        };
    });

    const spine = createMemo(() => {
        const { ranked } = atlas();
        const { rows, H, cx, half, two } = plan();
        const holds = (row: Row, word: Word) =>
            row.kind !== "head" &&
            row.items.some((i) => i.words.includes(word));
        const slots = Math.min(9, Math.floor((H - 30) / 52));
        const top = ranked.slice(0, slots);
        const level = new Map(
            top.map((word): [Word, number] => {
                const on = rows.filter((row) => holds(row, word));
                return [
                    word,
                    on.reduce((n, row) => n + row.y, 0) / (on.length || 1),
                ];
            }),
        );
        const list = [...top].sort(
            (a, b) => (level.get(a) ?? 0) - (level.get(b) ?? 0),
        );
        // 选中内容用到的词若不在图上，就地换下排名最低的词，其余词的位置不动。
        const want = (detail()?.words ?? [])
            .filter((w) => ranked.includes(w))
            .slice(0, slots);
        const add = want.filter((w) => !list.includes(w));
        for (const out of [...top].reverse()) {
            const next = want.includes(out) ? undefined : add.shift();
            if (next) list[list.indexOf(out)] = next;
        }
        const pitch = two
            ? Math.min(72, (H - 40) / list.length)
            : (H - 40) / list.length;
        const words = list.map((word, i) => ({
            word,
            y: H / 2 + (i - (list.length - 1) / 2) * pitch,
        }));
        const links = words.flatMap(({ word, y }) =>
            rows
                .filter((row) => holds(row, word))
                .map((row) => {
                    const end = cx + row.side * half,
                        mid = (row.x + end) / 2;
                    return {
                        word,
                        row,
                        d: `M${row.x} ${row.y}C${mid} ${row.y} ${mid} ${y} ${end} ${y}H${cx}`,
                    };
                }),
        );
        return { words, links };
    });

    // 与 atlas.css 中标题、要点的行高一致：格子放大到能容下两行要点时才显示要点。
    const lines = () =>
        Math.floor(
            (plan().line * scale() - plan().clampTo * (15 + 2 * scale()) - 5) /
                (15 + scale()),
        );
    const lit = (list: Item[], word?: Word) => {
        const f = focus();
        return (
            !!f &&
            (!word || f.words.includes(word)) &&
            list.some((i) => f.lit.has(i) && (!word || i.words.includes(word)))
        );
    };
    const own = (row: Row) => {
        const item = focus()?.item;
        return !!item && row.items.includes(item);
    };
    const target = () => {
        const item = detail()?.item;
        return item ? routeOf(item.task) : "#/";
    };

    const marked = () =>
        view.querySelector<HTMLElement>('[aria-pressed="true"]');
    const clear = () => {
        const el = marked();
        setPick(undefined);
        setOpened(undefined);
        el?.focus({ preventScroll: true });
        setHover(undefined);
    };
    const choose = (at: Spot) => {
        const item = at.kind === "paper" ? atlas().items.get(at.id) : undefined;
        setPick(at);
        if (at.kind === "field") setOpened({ id: at.id, page: 0 });
        if (
            item &&
            !plan().rows.some((r) => r.kind === "paper" && r.items[0] === item)
        )
            setOpened({
                id: item.field.id,
                page: Math.floor(item.field.items.indexOf(item) / CAP),
            });
        marked()?.focus({ preventScroll: true });
        // 等双击的时间窗过去再滚动，否则第二下会落在别的论文上。
        window.setTimeout(() => {
            const still = window.matchMedia?.(
                "(prefers-reduced-motion: reduce)",
            )?.matches;
            marked()?.scrollIntoView?.({
                block: "nearest",
                inline: "nearest",
                behavior: still ? "auto" : "smooth",
            });
        }, 260);
    };
    const turn = (field: Field) =>
        setOpened((o) => ({
            id: field.id,
            page:
                o?.id === field.id || atlas().fields.length === 1
                    ? ((o?.id === field.id ? o.page : 0) + 1) %
                      Math.ceil(field.items.length / CAP)
                    : 0,
        }));
    const aim = (el: HTMLElement, at: () => Spot) => {
        el.addEventListener("pointerenter", (e) => {
            if (e.pointerType === "mouse") setHover(at());
        });
        el.addEventListener("pointerleave", () => setHover(undefined));
        el.addEventListener("focus", () => setHover(at()));
        el.addEventListener("blur", () => setHover(undefined));
    };

    // 以指针为中心缩放；没有指针时以选中项为中心，其次是画面中央。
    const zoom = (value: number, x?: number, y?: number) => {
        const next = clamp(value, 1, 3),
            ratio = next / scale();
        const box = view.getBoundingClientRect(),
            at = (marked() ?? view).getBoundingClientRect();
        const px = (x ?? at.left + at.width / 2) - box.left,
            py = (y ?? at.top + at.height / 2) - box.top;
        const left = (view.scrollLeft + px) * ratio - px,
            top = (view.scrollTop + py) * ratio - py;
        setScale(next);
        view.scrollLeft = left;
        view.scrollTop = top;
    };
    const grab = (e: PointerEvent) => {
        dragged = false;
        if (e.pointerType !== "mouse" || e.button || scale() === 1) return;
        const x = view.scrollLeft + e.clientX,
            y = view.scrollTop + e.clientY,
            done = new AbortController();
        const move = (m: PointerEvent) => {
            if (
                !dragged &&
                Math.hypot(m.clientX - e.clientX, m.clientY - e.clientY) < 4
            )
                return;
            dragged = true;
            view.scrollLeft = x - m.clientX;
            view.scrollTop = y - m.clientY;
        };
        window.addEventListener("pointermove", move, { signal: done.signal });
        for (const end of ["pointerup", "pointercancel"])
            window.addEventListener(end, () => done.abort(), {
                signal: done.signal,
            });
    };
    const wire = (el: HTMLDivElement) => {
        view = el;
        let span = 0,
            base = 1;
        const touch = (e: TouchEvent) => {
            if (e.touches.length !== 2) {
                span = 0;
                return;
            }
            const [a, b] = Array.from(e.touches);
            const gap = Math.hypot(
                a.clientX - b.clientX,
                a.clientY - b.clientY,
            );
            if (e.cancelable) e.preventDefault();
            if (e.type === "touchstart" || !span) {
                span = gap;
                base = scale();
            } else
                zoom(
                    (base * gap) / span,
                    (a.clientX + b.clientX) / 2,
                    (a.clientY + b.clientY) / 2,
                );
        };
        // Safari 与 WKWebView 的触控板捏合走 GestureEvent，标准类型库里没有。
        const gesture = (e: Event) => {
            const g = e as Event & {
                scale: number;
                clientX?: number;
                clientY?: number;
            };
            e.preventDefault();
            if (e.type === "gesturestart") base = scale();
            else if (!span) zoom(base * g.scale, g.clientX, g.clientY);
        };
        const wheel = (e: WheelEvent) => {
            if (!e.ctrlKey && !e.metaKey) return;
            e.preventDefault();
            zoom(
                scale() * Math.exp(-clamp(e.deltaY, -24, 24) * 0.012),
                e.clientX,
                e.clientY,
            );
        };
        const active = { passive: false };
        el.addEventListener("touchstart", touch, active);
        el.addEventListener("touchmove", touch, active);
        el.addEventListener("touchend", touch);
        el.addEventListener("gesturestart", gesture, active);
        el.addEventListener("gesturechange", gesture, active);
        el.addEventListener("wheel", wheel, active);
        el.addEventListener(
            "click",
            (e) => {
                if (dragged && e.detail) e.stopPropagation();
            },
            true,
        );
    };
    // 方向键按画面上的位置移动，Esc 返回全图。
    const keys = (e: KeyboardEvent) => {
        if (e.key === "Escape" && (pick() || opened())) {
            e.preventDefault();
            clear();
            return;
        }
        const dir = ARROWS[e.key],
            from = (e.target as Element).closest<HTMLElement>("[data-spot]");
        if (!dir || !from || e.metaKey || e.ctrlKey || e.altKey) return;
        e.preventDefault();
        const s = from.getBoundingClientRect();
        let best = from,
            score = Infinity;
        for (const el of Array.from(
            view.querySelectorAll<HTMLElement>("[data-spot]"),
        )) {
            const r = el.getBoundingClientRect();
            const dx = (r.left + r.right - s.left - s.right) / 2,
                dy = (r.top + r.bottom - s.top - s.bottom) / 2;
            const along = dx * dir[0] + dy * dir[1];
            const cost =
                along +
                3 *
                    (dir[0]
                        ? Math.abs(dy)
                        : Math.max(0, r.left - s.right, s.left - r.right));
            if (along > 4 && cost < score) {
                best = el;
                score = cost;
            }
        }
        best.focus();
    };

    const caption = () => {
        const { items, shared, ranked } = atlas(),
            { labelled } = plan(),
            n = spine().words.length,
            m = ranked.length;
        return [
            !m
                ? tr(
                      "这些论文还没有关键词，因此没有连线。",
                      "These papers have no keywords yet, so nothing is linked.",
                  )
                : shared
                  ? tr(
                        `连线表示论文含有该关键词，显示共有关键词 ${n} / ${m} 个。`,
                        `A line means the paper carries that keyword. Showing ${n} of ${m} shared keywords.`,
                    )
                  : tr(
                        `没有两篇论文共有的关键词，图中是各篇自己的关键词 ${n} / ${m} 个。`,
                        `No keyword is shared here; showing ${n} of ${m} from individual papers.`,
                    ),
            tr(
                "位置只按研究方向排列，不表示相似程度。",
                "Position follows research groups, not similarity.",
            ),
            labelled < items.size
                ? tr(
                      `已标注 ${labelled} / ${items.size} 篇，点选方向查看其余。`,
                      `${labelled} of ${items.size} papers labelled; select a group for the rest.`,
                  )
                : "",
            [...items.values()].some((i) => !i.ready)
                ? tr(
                      "空心圆点尚不可阅读。",
                      "Hollow dots are not readable yet.",
                  )
                : "",
        ]
            .filter(Boolean)
            .join(currentLang() === "zh" ? "" : " ");
    };

    onMount(() => {
        const measure = () => setWidth(Math.max(280, plate.clientWidth || 960));
        measure();
        if (typeof ResizeObserver === "undefined") return;
        const observer = new ResizeObserver(measure);
        observer.observe(plate);
        onCleanup(() => observer.disconnect());
    });

    return (
        <section
            ref={(el) => {
                root = el;
            }}
            class="atlas"
            aria-label={tr("研究地图", "Research map")}
            data-focus={flag(focus())}
            data-narrow={flag(width() < 620)}
            onKeyDown={keys}
        >
            <div
                ref={(el) => {
                    plate = el;
                }}
                class="atlas-plate"
            >
                <Show
                    when={atlas().items.size}
                    fallback={
                        <div class="atlas-empty">
                            <svg viewBox="0 0 96 64" aria-hidden="true">
                                <path d="M30 6Q6 32 30 58M66 6Q90 32 66 58" />
                                <circle cx="48" cy="32" r="3" />
                            </svg>
                            <p>
                                {tr(
                                    "当前范围内没有论文",
                                    "No papers in this view",
                                )}
                            </p>
                            <small>
                                {tr(
                                    "调整搜索或筛选，地图会随之更新。",
                                    "Adjust the search or filters and the map will follow.",
                                )}
                            </small>
                        </div>
                    }
                >
                    <div
                        ref={wire}
                        class="atlas-view"
                        data-zoomed={flag(scale() > 1)}
                        style={{ height: `${plan().H}px` }}
                        onPointerDown={grab}
                    >
                        <div
                            class="atlas-stage"
                            style={{
                                width: `${plan().W * scale()}px`,
                                height: `${plan().H * scale()}px`,
                                "--k": scale(),
                                "--span": plan().W,
                                "--cx": plan().cx,
                                "--half": plan().half,
                                "--rows": plan().clampTo,
                                "--lines": lines(),
                            }}
                            onClick={(e) => {
                                if (
                                    !(e.target as Element).closest("button") &&
                                    (pick() || opened())
                                )
                                    clear();
                            }}
                            onDblClick={(e) => {
                                if (!(e.target as Element).closest("button"))
                                    zoom(
                                        scale() > 1 ? 1 : 2,
                                        e.clientX,
                                        e.clientY,
                                    );
                            }}
                        >
                            <svg
                                class="atlas-lines"
                                viewBox={`0 0 ${plan().W} ${plan().H}`}
                                preserveAspectRatio="none"
                                aria-hidden="true"
                            >
                                <Index each={spine().links}>
                                    {(link) => (
                                        <path
                                            class="atlas-link"
                                            d={link().d}
                                            style={{
                                                "--tone": link().row.field.tone,
                                            }}
                                            data-bulk={flag(
                                                link().row.kind === "more",
                                            )}
                                            data-on={flag(
                                                lit(
                                                    link().row.items,
                                                    link().word,
                                                ),
                                            )}
                                            data-own={flag(own(link().row))}
                                        />
                                    )}
                                </Index>
                                <Index each={plan().arcs}>
                                    {(arc) => (
                                        <path
                                            class="atlas-arc"
                                            d={arc().d}
                                            style={{
                                                "--tone": arc().field?.tone,
                                            }}
                                            data-rail={flag(!arc().field)}
                                            data-on={flag(
                                                lit(arc().field?.items ?? []),
                                            )}
                                        />
                                    )}
                                </Index>
                            </svg>
                            <Index each={plan().rows}>
                                {(row) => {
                                    const at = (): Spot =>
                                        row().kind === "paper"
                                            ? {
                                                  kind: "paper",
                                                  id: row().items[0].id,
                                              }
                                            : {
                                                  kind: "field",
                                                  id: row().field.id,
                                              };
                                    const hollow = () =>
                                        row().kind === "paper" &&
                                        !row().items[0].ready;
                                    const label = () =>
                                        row().kind === "more"
                                            ? `${row().field.name} · ${row().text}`
                                            : hollow()
                                              ? `${row().text} · ${tr("尚不可阅读", "not readable yet")}`
                                              : undefined;
                                    const press = (e: MouseEvent) => {
                                        if (row().kind === "more")
                                            turn(row().field);
                                        // 已选中时再按回车，焦点进入信息面板。
                                        else if (
                                            e.detail === 0 &&
                                            same(pick(), at())
                                        )
                                            root.querySelector<HTMLElement>(
                                                ".atlas-panel a, .atlas-panel button",
                                            )?.focus();
                                        else choose(at());
                                    };
                                    return (
                                        <button
                                            type="button"
                                            class="atlas-row"
                                            ref={(el) => aim(el, at)}
                                            data-spot=""
                                            data-kind={row().kind}
                                            data-left={flag(row().side < 0)}
                                            data-on={flag(lit(row().items))}
                                            data-hollow={flag(hollow())}
                                            aria-pressed={
                                                row().kind === "more"
                                                    ? undefined
                                                    : same(pick(), at())
                                            }
                                            aria-label={label()}
                                            title={
                                                row().kind === "paper"
                                                    ? row().text
                                                    : undefined
                                            }
                                            style={{
                                                "--x": row().x,
                                                "--y": row().y,
                                                "--w": row().w,
                                                "--h": row().h,
                                                "--tone": row().field.tone,
                                            }}
                                            onClick={press}
                                            onDblClick={() => {
                                                if (row().kind === "paper")
                                                    navigate(
                                                        routeOf(
                                                            row().items[0].task,
                                                        ),
                                                        { replace: false },
                                                    );
                                            }}
                                        >
                                            <Show
                                                when={row().kind === "head"}
                                                fallback={
                                                    <span class="atlas-title">
                                                        {row().text}
                                                    </span>
                                                }
                                            >
                                                <span class="atlas-name">
                                                    {row().field.name}
                                                </span>
                                                <small>{row().text}</small>
                                            </Show>
                                            <Show
                                                when={
                                                    row().kind === "paper" &&
                                                    lines() > 1 &&
                                                    row().items[0].gist
                                                }
                                            >
                                                <span class="atlas-gist">
                                                    {row().items[0].gist}
                                                </span>
                                            </Show>
                                        </button>
                                    );
                                }}
                            </Index>
                            <Index each={spine().words}>
                                {(slot) => {
                                    const at = (): Spot => ({
                                        kind: "word",
                                        id: slot().word.key,
                                    });
                                    const count = () =>
                                        slot().word.items.length;
                                    return (
                                        <div
                                            class="atlas-word"
                                            style={{ "--y": slot().y }}
                                            data-on={flag(
                                                focus()?.words.includes(
                                                    slot().word,
                                                ),
                                            )}
                                        >
                                            <button
                                                type="button"
                                                ref={(el) => aim(el, at)}
                                                data-spot=""
                                                aria-pressed={same(
                                                    pick(),
                                                    at(),
                                                )}
                                                aria-label={tr(
                                                    `关键词 ${slot().word.text}，${count()} 篇论文`,
                                                    `Keyword ${slot().word.text}, ${papers(count())}`,
                                                )}
                                                onClick={() => choose(at())}
                                            >
                                                <span class="atlas-term">
                                                    {slot().word.text}
                                                </span>
                                                <small>{count()}</small>
                                            </button>
                                        </div>
                                    );
                                }}
                            </Index>
                        </div>
                    </div>
                    <div class="atlas-bar">
                        <p>
                            {caption()}{" "}
                            <Show when={props.catalog.failure()}>
                                <button
                                    type="button"
                                    onClick={() => void props.catalog.load()}
                                >
                                    {tr(
                                        "分组与关键词读取失败，重试",
                                        "Groups and keywords failed to load. Retry",
                                    )}
                                </button>
                            </Show>
                        </p>
                        <div
                            class="atlas-zoom"
                            title={tr(
                                "放大后显示要点",
                                "Zoom in to read summaries",
                            )}
                        >
                            <input
                                type="range"
                                min="1"
                                max="3"
                                step="0.05"
                                aria-label={tr("缩放", "Zoom")}
                                value={scale()}
                                onInput={(e) =>
                                    zoom(Number(e.currentTarget.value))
                                }
                            />
                            <button
                                type="button"
                                disabled={scale() === 1}
                                aria-label={tr("恢复全图", "Fit the whole map")}
                                onClick={() => zoom(1)}
                            >
                                {Math.round(scale() * 100)}%
                            </button>
                        </div>
                    </div>
                </Show>
            </div>
            <Show when={detail()}>
                <aside
                    class="atlas-panel"
                    aria-label={tr("所选内容", "Selection")}
                    style={{ "--tone": detail()?.tone }}
                >
                    <div class="atlas-main">
                        <p class="atlas-kicker">{detail()?.kicker}</p>
                        <h3>{detail()?.title}</h3>
                        <div class="atlas-body">
                            <p>{detail()?.text}</p>
                            <Show
                                when={
                                    pick()?.kind !== "word" &&
                                    detail()?.words.length
                                }
                            >
                                <div class="atlas-chips">
                                    <Index each={detail()?.words.slice(0, 10)}>
                                        {(word) => (
                                            <Show
                                                when={word().items.length > 1}
                                                fallback={
                                                    <span>{word().text}</span>
                                                }
                                            >
                                                <button
                                                    type="button"
                                                    onClick={() =>
                                                        choose({
                                                            kind: "word",
                                                            id: word().key,
                                                        })
                                                    }
                                                >
                                                    {word().text}{" "}
                                                    <small>
                                                        {word().items.length}
                                                    </small>
                                                </button>
                                            </Show>
                                        )}
                                    </Index>
                                </div>
                            </Show>
                        </div>
                        <Show when={detail()?.item}>
                            <Link class="atlas-open" to={target()}>
                                {detail()?.item?.ready
                                    ? tr("阅读论文", "Read paper")
                                    : tr("查看进度", "View progress")}
                            </Link>
                        </Show>
                    </div>
                    <div class="atlas-kin">
                        <h4>
                            {pick()?.kind === "paper"
                                ? tr(
                                      "有共同关键词的论文",
                                      "Papers sharing keywords",
                                  )
                                : tr("论文", "Papers")}{" "}
                            <small>
                                {(detail()?.total ?? 0) >
                                (detail()?.list.length ?? 0)
                                    ? `${detail()?.list.length} / ${detail()?.total}`
                                    : detail()?.total}
                            </small>
                        </h4>
                        <Index
                            each={detail()?.list}
                            fallback={
                                <p>
                                    {tr(
                                        "当前范围内没有论文与它共有关键词。",
                                        "No paper in this view shares a keyword with it.",
                                    )}
                                </p>
                            }
                        >
                            {(kin) => (
                                <button
                                    type="button"
                                    style={{ "--tone": kin().item.field.tone }}
                                    onClick={() =>
                                        choose({
                                            kind: "paper",
                                            id: kin().item.id,
                                        })
                                    }
                                >
                                    <span class="atlas-title">
                                        {kin().item.title}
                                    </span>
                                    <small>{kin().why}</small>
                                </button>
                            )}
                        </Index>
                    </div>
                    <button
                        type="button"
                        class="atlas-close"
                        aria-label={tr("关闭", "Close")}
                        onClick={clear}
                    >
                        <svg viewBox="0 0 12 12" aria-hidden="true">
                            <path d="M2.5 2.5l7 7m0-7l-7 7" />
                        </svg>
                    </button>
                </aside>
            </Show>
        </section>
    );
}
