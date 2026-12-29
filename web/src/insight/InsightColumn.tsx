// 阅读器右侧的精读栏。点一处出处，左边原文翻到那一页并标出那句话，
// 栏里那一处保持选中，直到点别处、按 Esc 或收起。

import { createEffect, onCleanup, onMount, Show } from "solid-js";
import type { CiteTarget } from "../blocks/BlockView";
import Icon from "../components/Icon";
import { navigate, route } from "../router";
import { settingsStore } from "../stores/settings";
import { provideCommands } from "../ui/commands";
import { composing, overlayOpen } from "../ui/keys";
import {
    columnOpen,
    LIMITS,
    places,
    resize,
    setColumnOpen,
    setSpot,
    spot,
    width,
} from "./column";
import "./column.css";
import Insight from "./Insight";
import More from "./More";
import { createReading } from "./reading";
import { pageInView, spotlight } from "./spotlight";
import { s } from "./strings";

const STEP = 16;

/** 左缘的分界线：拖动或用方向键改宽度，双击复原 */
function Grip() {
    const drag = (e: PointerEvent & { currentTarget: HTMLElement }) => {
        if (e.button) return;
        const grip = e.currentTarget;
        const start = width() + e.clientX;
        const move = (e: PointerEvent) => resize(start - e.clientX);
        grip.setPointerCapture(e.pointerId);
        grip.addEventListener("pointermove", move);
        grip.addEventListener(
            "lostpointercapture",
            () => grip.removeEventListener("pointermove", move),
            { once: true },
        );
    };
    return (
        <div
            class="insight-grip"
            role="separator"
            tabindex="0"
            aria-orientation="vertical"
            aria-label={s.resize}
            aria-valuenow={width()}
            aria-valuemin={LIMITS.min}
            aria-valuemax={LIMITS.max}
            onPointerDown={drag}
            onDblClick={() => resize(LIMITS.usual)}
            onKeyDown={(e) => {
                const step = { ArrowLeft: STEP, ArrowRight: -STEP }[e.key];
                if (!step) return;
                e.preventDefault();
                e.stopPropagation();
                resize(width() + step);
            }}
        />
    );
}

function Column(props: { id: string; title: string }) {
    // eslint-disable-next-line solid/reactivity -- 换一篇时整栏重新挂载
    const { id } = props;
    const reading = createReading(id);
    let scroller!: HTMLDivElement;
    const here = () => (spot()?.taskId === id ? spot() : undefined);

    createEffect(() => {
        const at = here();
        if (at) onCleanup(spotlight(at));
    });

    const look = (target: CiteTarget, also: CiteTarget[]) => {
        setSpot({ taskId: id, target, also });
        if (!target.page || pageInView(target.page)) return;
        const now = route();
        navigate(
            {
                page: "reader",
                taskId: id,
                originalPage: target.page,
                from: now.page === "reader" ? now.from : undefined,
            },
            { replace: true },
        );
    };

    // 带着一处出处过来时停在那一处，否则回到上次读到的地方
    createEffect<boolean>((ready) => {
        if (ready || !reading.view()) return ready;
        requestAnimationFrame(() => {
            const chip = scroller.querySelector(".bk-cite[aria-current]");
            if (chip) chip.scrollIntoView({ block: "center" });
            else scroller.scrollTop = places.get(id) ?? 0;
        });
        return true;
    }, false);

    onMount(() => {
        // 阅读器自己的浮层先收，轮到这里时先撤标记，再收起整栏
        const onKey = (e: KeyboardEvent) => {
            if (e.key !== "Escape" || e.defaultPrevented) return;
            if (composing(e) || overlayOpen()) return;
            if (here()) setSpot(undefined);
            else setColumnOpen(false);
        };
        window.addEventListener("keydown", onKey);
        onCleanup(() => window.removeEventListener("keydown", onKey));
    });
    onCleanup(() => {
        places.set(id, scroller.scrollTop);
        if (here()) setSpot(undefined);
    });

    return (
        <aside
            class="insight-column"
            aria-label={s.nameOf(props.title)}
            style={{ "--insight-width": `${width()}px` }}
        >
            <Grip />
            <header>
                <h2>{s.name}</h2>
                <More reading={reading} />
                <button
                    type="button"
                    class="ui-icon"
                    aria-label={s.closeColumn}
                    title={s.closeColumn}
                    onClick={() => setColumnOpen(false)}
                >
                    <Icon name="close" size={15} />
                </button>
            </header>
            <div
                ref={(el) => (scroller = el)}
                class="insight-scroll"
                tabindex="-1"
            >
                <Insight
                    reading={reading}
                    onCite={look}
                    active={here()?.target}
                />
            </div>
        </aside>
    );
}

/** 放在阅读器主行的最后；收起时什么也不渲染 */
export default function InsightColumn(props: { id?: string; title: string }) {
    const id = () => (settingsStore.serverMode() ? undefined : props.id);
    provideCommands(() => ({
        commands: id()
            ? [
                  {
                      id: "insight.column",
                      label: columnOpen() ? s.closeColumn : s.openColumn,
                      icon: "sparkle",
                      keys: "I",
                      run: () => void setColumnOpen((open) => !open),
                  },
              ]
            : [],
    }));
    return (
        <Show when={columnOpen() && id()} keyed>
            {(id) => <Column id={id} title={props.title} />}
        </Show>
    );
}
