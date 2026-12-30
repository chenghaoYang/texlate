// Choose —— 第一次用时选方向。一整张还没染色的剪纸，点哪一块，哪一块就染上颜色；
// 染上的正是这个方向以后在各处的颜色。选好马上排出一期，也可以先跳过。

import {
    createMemo,
    createSignal,
    createUniqueId,
    For,
    onMount,
    Show,
} from "solid-js";
import type { Job } from "../../api/client";
import PaperArt from "../../art/PaperArt";
import Icon from "../../components/Icon";
import { paperPalette } from "../../art/paper";
import { currentLang } from "../../i18n";
import { HUES } from "../../library/shelf";
import { interfaceScheme } from "../../theme/preferences";
import Title from "../../ui/Title";
import { AREAS, type Area } from "../interests/areas";
import {
    alike,
    directionCalled,
    interests,
    nameOf,
    scarcest,
} from "../interests/directions";
import { s } from "./strings";
import "./choose.css";

/** 每一块下面印名字的地方有多高，像素。英文的话题常常要排两行 */
const PLATE = currentLang() === "zh" ? 66 : 82;
const plate = (_: number, height: number): number =>
    Math.min(0.6, PLATE / height);

function Face(props: { area: Area; hue?: number }) {
    const dyed = () => props.hue !== undefined;
    const ink = () => {
        if (!dyed()) return undefined;
        const paper = paperPalette(props.hue!, interfaceScheme(), "solid");
        return { "--name": paper.ink, "--note": paper.inkSoft };
    };
    return (
        <span
            class="choose-face"
            classList={{ dyed: dyed() }}
            aria-hidden={dyed()}
            style={ink()}
        >
            <PaperArt
                art={{ ...props.area.art, hue: props.hue ?? 255 }}
                tone={dyed() ? "solid" : "plain"}
                plate={plate}
            />
            <i>
                <Show when={dyed()}>
                    <Icon name="check" size={13} weight="bold" />
                </Show>
            </i>
            <span class="choose-plate">
                <b>
                    <Title text={props.area.name} />
                </b>
                <Title text={s.topics(props.area.topics)} />
            </span>
        </span>
    );
}

interface Pick {
    name: string;
    hue: number;
}

/** 后端按加上的先后分颜色：照这个次序加，分到的就是眼前染上的 */
function inTurn(picks: readonly Pick[]): string[] {
    const place = ({ hue }: Pick) => HUES.findIndex((one) => one === hue);
    const round = (pick: Pick) =>
        picks
            .slice(0, picks.indexOf(pick))
            .filter(({ hue }) => hue === pick.hue).length;
    return picks
        .toSorted((a, b) => round(a) - round(b) || place(a) - place(b))
        .map(({ name }) => name);
}

function Piece(props: {
    area: Area;
    /** 染上的颜色；没选时为空 */
    hue?: number;
    onToggle(): void;
}) {
    /** 颜色从指针落下的地方化开；用键盘时从正中 */
    const [from, setFrom] = createSignal("50% 50%");
    /** 褪色时还要接着画一会儿，所以记着上一次的颜色 */
    const hue = createMemo<number | undefined>((last) => props.hue ?? last);
    return (
        <button
            type="button"
            class="choose-piece"
            data-roam
            aria-label={s.area(props.area.name, props.area.topics)}
            aria-pressed={props.hue !== undefined}
            style={{ "--from": from() }}
            onPointerDown={(e) => {
                const box = e.currentTarget.getBoundingClientRect();
                setFrom(`${e.clientX - box.left}px ${e.clientY - box.top}px`);
            }}
            onKeyDown={() => setFrom("50% 50%")}
            onClick={() => props.onToggle()}
        >
            <Face area={props.area} />
            <Show when={hue() !== undefined}>
                <Face area={props.area} hue={hue()} />
            </Show>
        </button>
    );
}

export default function Choose(props: {
    /** 论文库里有论文，只是还排不出一期 */
    few?: boolean;
    /** 已经按选好的在排了 */
    busy: boolean;
    job: Job;
    onStart(names: string[]): void;
    onSkip(): void;
}) {
    let root!: HTMLElement;
    const title = createUniqueId();
    const [picks, setPicks] = createSignal<Pick[]>([]);
    onMount(() =>
        setPicks(
            AREAS.flatMap(({ name }) => {
                const known = directionCalled(name);
                return known && !known.muted ? [{ name, hue: known.hue }] : [];
            }),
        ),
    );
    const pickOf = (area: Area) =>
        picks().find(({ name }) => name === area.name);
    const toggle = (area: Area) => {
        if (props.busy) return;
        const rest = picks().filter(({ name }) => name !== area.name);
        if (rest.length < picks().length) return setPicks(rest);
        const own = interests.list.filter((direction) =>
            AREAS.every(({ name }) => !alike(name, nameOf(direction))),
        );
        const hue = scarcest([...own, ...rest].map(({ hue }) => hue));
        setPicks([...rest, { name: area.name, hue }]);
    };
    // 按下的那个按钮让给了进度，读屏接着从标题念起
    const start = () => {
        root.focus({ preventScroll: true });
        props.onStart(inTurn(picks()));
    };
    return (
        <section
            ref={(el) => (root = el)}
            class="choose"
            aria-labelledby={title}
            aria-busy={props.busy}
            tabindex={-1}
        >
            <header>
                <h2 id={title}>
                    <Title
                        text={
                            props.busy
                                ? s.composing
                                : props.few
                                  ? s.chooseFew
                                  : s.choose
                        }
                        clauses
                    />
                </h2>
                <p>
                    <Title
                        text={
                            props.busy
                                ? s.searchingText
                                : props.few
                                  ? s.chooseFewText
                                  : s.chooseText
                        }
                    />
                </p>
            </header>
            <div
                class="choose-board"
                role="group"
                aria-labelledby={title}
                style={{ "--plate": `${PLATE}px` }}
            >
                <For each={AREAS}>
                    {(area) => (
                        <Piece
                            area={area}
                            hue={pickOf(area)?.hue}
                            onToggle={() => toggle(area)}
                        />
                    )}
                </For>
            </div>
            <footer class="choose-bar">
                <Show
                    when={!props.busy}
                    fallback={
                        <div class="today-progress" role="status">
                            <progress max="1" value={props.job.progress} />
                            <span>
                                <Title text={props.job.stage || s.arranging} />
                            </span>
                        </div>
                    }
                >
                    <p role="status">
                        <Title
                            text={
                                picks().length
                                    ? s.chosen(picks().length)
                                    : s.chooseHint
                            }
                        />
                    </p>
                    <button
                        type="button"
                        class="ui-pill lg"
                        onClick={() => props.onSkip()}
                    >
                        {s.skip}
                    </button>
                    <button
                        type="button"
                        class="ui-pill solid lg"
                        disabled={!picks().length}
                        onClick={start}
                    >
                        {s.start}
                    </button>
                </Show>
            </footer>
        </section>
    );
}
