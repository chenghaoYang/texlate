// 阅读器右侧的精读栏。点一处出处，左边原文翻到那一页并标出那句话，
// 栏里那一处保持选中，直到点别处、按 Esc 或收起。

import { createEffect, onCleanup, Show } from "solid-js";
import type { CiteTarget } from "../blocks/BlockView";
import Icon from "../components/Icon";
import { settingsStore } from "../stores/settings";
import { onPaper } from "../theme/onPaper";
import { provideCommands } from "../ui/commands";
import {
    columnOpen,
    LIMITS,
    resize,
    setColumnOpen,
    setSpot,
    turnTo,
    useSpot,
    width,
    type Spot,
} from "./column";
import "./column.css";
import Insight from "./Insight";
import { keepPlace } from "./place";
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

function Column(props: { id: string; title: string; spot?: Spot }) {
    // eslint-disable-next-line solid/reactivity -- 换一篇时整栏重新挂载
    const { id } = props;
    const reading = createReading(id);
    let scroller!: HTMLDivElement;
    keepPlace(reading, () => scroller);
    // 收起就不再指着；只换个视图时右栏还算开着
    onCleanup(() => {
        if (!columnOpen()) setSpot(undefined);
    });

    const look = (target: CiteTarget, also: CiteTarget[]) => {
        setSpot({ taskId: id, target, also });
        if (target.page && !pageInView(target.page)) turnTo(id, target.page);
    };

    return (
        <aside
            class="insight-column"
            {...onPaper()}
            aria-label={s.nameOf(props.title)}
            style={{ "--insight-width": `${width()}px` }}
        >
            <Grip />
            <header>
                <h2>{s.name}</h2>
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
                    active={props.spot?.target}
                />
            </div>
        </aside>
    );
}

/**
 * 放在阅读器主行的最后，看得见原文的视图里都要挂着：收起时不画出右栏，
 * 但原文上的标记仍归它画，从整页精读过来时才看得见那句话。
 */
export default function InsightColumn(props: { id?: string; title: string }) {
    const id = () => (settingsStore.serverMode() ? undefined : props.id);
    const here = useSpot(id, () => setColumnOpen(false));
    createEffect(() => {
        const at = here();
        if (at) onCleanup(spotlight(at));
    });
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
            {(id) => <Column id={id} title={props.title} spot={here()} />}
        </Show>
    );
}
