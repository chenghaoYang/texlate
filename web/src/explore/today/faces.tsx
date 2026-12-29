// 七种故事各有自己的版式。这里只排卡片正面：画面用剪纸，字印在最前一层纸上；
// 外框、点击与展开在 StoryCard。bare 时只留画面，给故事页左侧的封面用。

import { createMemo, For, Show, type JSX } from "solid-js";
import type { PaperCard, Story } from "../../api/client";
import PaperArt from "../../art/PaperArt";
import { companionHue, paperPalette } from "../../art/paper";
import { LETTER_FONT } from "../../art/press";
import { dice } from "../../art/random";
import type { Design } from "../../art/scene";
import { shortName } from "../../blocks/context";
import { currentLang } from "../../i18n";
import PaperFace from "../../paper/PaperFace";
import { navigate } from "../../router";
import { interfaceScheme } from "../../theme/preferences";
import Title from "../../ui/Title";
import { titleOf } from "../papers";
import type { Span } from "./arrange";
import { alcove, chasm, lineAt, numeral, peel, seam, washline } from "./cuts";
import { createPlate } from "./plate";
import { s } from "./strings";

export interface FaceProps {
    story: Story;
    papers: PaperCard[];
    span: Span;
    bare?: boolean;
}

const zh = currentLang() === "zh";

function Words(props: {
    story: Story;
    ref?: (el: HTMLElement) => void;
    /** 标题另有画法时不重复 */
    untitled?: boolean;
}) {
    return (
        <div class="story-words" ref={(el) => props.ref?.(el)}>
            <p class="story-kicker">{props.story.kicker}</p>
            <Show when={!props.untitled}>
                <h2>
                    <Title text={props.story.title} clauses />
                </h2>
            </Show>
            <Show when={props.story.dek}>
                <p class="story-dek">{props.story.dek}</p>
            </Show>
        </div>
    );
}

/** 几篇论文像手里的牌一样展开 */
function Fan(props: { papers: PaperCard[] }) {
    const few = () => props.papers.slice(0, 3);
    return (
        <div class="story-fan" aria-hidden="true">
            <For each={few()}>
                {(paper, i) => (
                    <span
                        style={{
                            "--turn": `${(i() - (few().length - 1) / 2) * 7}deg`,
                        }}
                    >
                        <PaperFace paper={paper} />
                    </span>
                )}
            </For>
        </div>
    );
}

export function CoverFace(props: FaceProps) {
    const [plate, words] = createPlate();
    const beside = () => props.span === "full" && !props.bare;
    return (
        <>
            <PaperArt
                art={props.story.art}
                plate={props.bare ? 0 : beside() ? 0.42 : plate()}
                plateAt={beside() ? "left" : "bottom"}
                drift={props.bare || props.span !== "narrow"}
            />
            <Show when={!props.bare}>
                <Words story={props.story} ref={words} />
                <Show when={props.span !== "narrow" && props.papers.length > 1}>
                    <Fan papers={props.papers} />
                </Show>
            </Show>
        </>
    );
}

/** 从远到近挂在一根线上；窄卡里改成一列 */
export function ThreadFace(props: FaceProps) {
    const FROM = 0.37;
    const SAG = 0.045;
    const strung = () =>
        [...props.papers]
            .sort((a, b) => a.published.localeCompare(b.published))
            .slice(0, props.span === "full" ? 5 : 4);
    const swing = createMemo(() => {
        const roll = dice(props.story.art.seed);
        return strung().map(() => roll.between(-2.6, 2.6));
    });
    const design = washline(FROM, SAG);
    return (
        <Show
            when={!props.bare}
            fallback={<PaperArt art={props.story.art} drift />}
        >
            <Show
                when={props.span !== "narrow"}
                fallback={
                    <>
                        <PaperArt
                            art={props.story.art}
                            design={washline(-1, 0)}
                        />
                        <Words story={props.story} />
                        <ol class="story-steps">
                            <For each={strung()}>
                                {(paper) => (
                                    <li>
                                        <PaperFace paper={paper} />
                                        <span>
                                            <b>{shortName(paper)}</b>
                                            {paper.published.slice(0, 4)}
                                        </span>
                                    </li>
                                )}
                            </For>
                        </ol>
                    </>
                }
            >
                <PaperArt art={props.story.art} design={design} />
                <Words story={props.story} />
                <For each={strung()}>
                    {(paper, i) => {
                        const u = () => (i() + 0.6) / (strung().length + 0.2);
                        return (
                            <figure
                                class="story-hung"
                                style={{
                                    left: `${u() * 100}%`,
                                    top: `${lineAt(u(), FROM, SAG) * 100}%`,
                                    "--turn": `${swing()[i()]}deg`,
                                    "--count": strung().length,
                                }}
                            >
                                <PaperFace paper={paper} />
                                <figcaption>
                                    <b>{shortName(paper)}</b>
                                    {paper.published.slice(0, 4)}
                                </figcaption>
                            </figure>
                        );
                    }}
                </For>
            </Show>
        </Show>
    );
}

export function VersusFace(props: FaceProps) {
    const upright = () => props.span !== "narrow" && !props.bare;
    const other = () => companionHue(props.story.art.hue);
    const side = (paper: PaperCard | undefined) => (
        <Show when={paper}>
            {(one) => (
                <figure>
                    <PaperFace paper={one()} />
                    <Show when={!props.bare}>
                        <figcaption>
                            <b>{shortName(one())}</b>
                            {one().summary}
                        </figcaption>
                    </Show>
                </figure>
            )}
        </Show>
    );
    return (
        <>
            <PaperArt
                art={props.story.art}
                design={seam(
                    other(),
                    interfaceScheme(),
                    upright(),
                    upright() || props.bare ? 0.5 : 0.56,
                )}
            />
            <div
                class="story-spread"
                classList={{
                    stacked: !upright() && !props.bare,
                    bare: props.bare,
                }}
            >
                <div>
                    <Show when={!props.bare}>
                        <p class="story-kicker">{props.story.kicker}</p>
                        <h2>
                            <Title text={props.story.title} clauses />
                        </h2>
                    </Show>
                    {side(props.papers[0])}
                </div>
                <div>
                    <Show when={!props.bare}>
                        <p class="story-dek">{props.story.dek}</p>
                    </Show>
                    {side(props.papers[1])}
                </div>
            </div>
        </>
    );
}

export function GapFace(props: FaceProps) {
    const ask = (e: MouseEvent) => {
        e.stopPropagation();
        navigate({
            page: "ask",
            question: props.story.title,
            scope: props.story.papers,
        });
    };
    return (
        <>
            <PaperArt
                art={props.story.art}
                design={props.bare ? chasm(0.28, 0.74) : chasm(0.17, 0.665)}
            />
            <Show when={!props.bare}>
                <div class="story-chasm">
                    <p class="story-kicker">{props.story.kicker}</p>
                    <h2>
                        <Title text={props.story.title} clauses />
                    </h2>
                    <div>
                        <p class="story-dek">{props.story.dek}</p>
                        <p>
                            <button type="button" class="ui-pill" onClick={ask}>
                                {s.ask}
                            </button>
                            <For each={props.papers.slice(0, 4)}>
                                {(paper) => <PaperFace paper={paper} />}
                            </For>
                        </p>
                    </div>
                </div>
            </Show>
        </>
    );
}

/** 单位比数字小一号，数字才能更大 */
const UNIT = 0.56;
/** 大写字高占字号的比例 */
const RISE = 0.72;

type Measure = (text: string) => number;
interface Room {
    x: number;
    y: number;
    w: number;
    h: number;
}

const splitNumeral = (text: string): [digits: string, unit: string] => {
    const [, digits, unit] = /^([\d.,/:~<>+−-]*)(.*)$/.exec(text)!;
    return digits ? [digits, unit.trim()] : [text, ""];
};

/** 把「2.8×」分成数字与单位，按卡片能用的宽高定字号，整体居中 */
export function setNumeral(text: string, widthOf: Measure, box: Room) {
    const [digits, unit] = splitNumeral(text);
    const parts = [
        { text: digits, scale: 1 },
        { text: unit, scale: UNIT },
    ].filter((part) => part.text);
    const total = parts.reduce(
        (sum, part) => sum + widthOf(part.text) * part.scale,
        0,
    );
    const size = Math.min(box.w / total, box.h / RISE);
    const base = box.y + (box.h + size * RISE) / 2;
    let x = box.x + (box.w - total * size) / 2;
    return parts.map(({ text, scale }) => {
        const run = { text, size: size * scale, at: [x, base] as const };
        x += widthOf(text) * size * scale;
        return run;
    });
}

/** 竖长的画面里数字与单位各占一行，字才大得起来 */
export function stackNumeral(
    text: string,
    widthOf: Measure,
    { w, h }: Pick<Room, "w" | "h">,
) {
    const [digits, unit] = splitNumeral(text);
    const x = w * 0.08;
    const across = w - 2 * x;
    if (!unit) return setNumeral(digits, widthOf, { x, y: 0, w: across, h });
    const [upper] = setNumeral(digits, widthOf, {
        x,
        y: h * 0.12,
        w: across,
        h: h * 0.36,
    });
    const [lower] = setNumeral(unit, widthOf, {
        x,
        y: h * 0.52,
        w: across,
        h: Math.min(h * 0.3, upper.size * RISE),
    });
    return [upper, lower];
}

function letterWidth(text: string): number {
    const g = document.createElement("canvas").getContext("2d");
    if (!g) return text.length * 0.5;
    g.font = LETTER_FONT(100);
    return g.measureText(text).width / 100;
}

export function NumberFace(props: FaceProps) {
    const design = createMemo((): Design => {
        const { title } = props.story;
        const { bare } = props;
        return (scene) => {
            const { w, h } = scene;
            if (bare && h > w * 1.2)
                return numeral(stackNumeral(title, letterWidth, scene), [
                    w / 2,
                    h * 0.4,
                ])(scene);
            const box = {
                x: w * 0.07,
                y: h * (bare ? 0.2 : 0.12),
                w: w * 0.86,
                h: h * (bare ? 0.6 : 0.5),
            };
            return numeral(setNumeral(title, letterWidth, box), [
                w / 2,
                box.y + box.h / 2,
            ])(scene);
        };
    });
    const source = () => props.papers[0];
    return (
        <>
            <PaperArt art={props.story.art} design={design()} />
            <Show
                when={!props.bare}
                fallback={<span class="sr-only">{props.story.title}</span>}
            >
                <p class="story-kicker story-over">{props.story.kicker}</p>
                <h2 class="sr-only">{props.story.title}</h2>
                <div class="story-words">
                    <p class="story-claim">
                        {props.story.dek.replace(/。$/, "")}
                    </p>
                    <Show when={source()}>
                        {(paper) => (
                            <p class="story-source">
                                <PaperFace paper={paper()} />
                                <span>{titleOf(paper(), zh)}</span>
                            </p>
                        )}
                    </Show>
                </div>
            </Show>
        </>
    );
}

export function QuestionFace(props: FaceProps) {
    const length = () => [...props.story.title].length;
    return (
        <Show
            when={!props.bare}
            fallback={<PaperArt art={props.story.art} drift />}
        >
            <PaperArt art={props.story.art} design={peel(34, 32)} />
            <div
                class="story-poster"
                data-size={length() > 26 ? "s" : length() > 15 ? "m" : "l"}
            >
                <p class="story-kicker">{props.story.kicker}</p>
                <h2>
                    <Title text={props.story.title} clauses />
                </h2>
                <p class="story-dek">{props.story.dek}</p>
            </div>
        </Show>
    );
}

/** 立着的一本书，斜着看得见封面、书脊和书页的厚度 */
function Book(props: { paper: PaperCard }) {
    return (
        <span class="story-book" aria-hidden="true">
            <i class="spine" />
            <i class="pages" />
            <PaperFace paper={props.paper} />
        </span>
    );
}

export function PrimerFace(props: FaceProps) {
    const [plate, words] = createPlate();
    const book = () => props.papers[0];
    const citing = () =>
        book()?.reasons.find(({ kind }) => kind === "cocited")?.papers.length ??
        0;
    const wide = () => props.span !== "narrow" && !props.bare;
    const base = () => (props.bare ? 0.8 : wide() ? 0.9 : 0.985 - plate());
    /** 引用它的论文排在旁边，每篇一条书脊 */
    const spines = createMemo(() => {
        const roll = dice(props.story.art.seed);
        const hues = [255, 45, 165, 350, 145, 295];
        return Array.from({ length: Math.min(6, citing()) }, () => ({
            height: roll.between(0.5, 0.82),
            hue: roll.pick(hues),
        }));
    });
    return (
        <>
            <PaperArt
                art={props.story.art}
                design={alcove(
                    props.bare ? 0.16 : 0.07,
                    base(),
                    wide() ? 0.7 : 0.5,
                )}
            />
            <div
                class="story-ledge"
                style={{
                    left: wide() ? "70%" : "50%",
                    bottom: `${(1 - base()) * 100}%`,
                }}
            >
                <Show when={book()}>{(paper) => <Book paper={paper()} />}</Show>
                <For each={spines()}>
                    {(spine) => (
                        <i
                            class="story-spine"
                            style={{
                                height: `${spine.height * 100}%`,
                                background: paperPalette(
                                    spine.hue,
                                    interfaceScheme(),
                                ).block(),
                            }}
                        />
                    )}
                </For>
            </div>
            <Show when={!props.bare}>
                <div
                    class="story-words"
                    classList={{ beside: wide() }}
                    ref={words}
                >
                    <p class="story-kicker">{props.story.kicker}</p>
                    <h2>
                        <Title text={props.story.title} clauses />
                    </h2>
                    <p class="story-dek">
                        {citing() ? s.cited(citing()) : props.story.dek}
                    </p>
                </div>
            </Show>
        </>
    );
}

export const FACES: Record<Story["format"], (props: FaceProps) => JSX.Element> =
    {
        cover: CoverFace,
        thread: ThreadFace,
        versus: VersusFace,
        gap: GapFace,
        number: NumberFace,
        question: QuestionFace,
        primer: PrimerFace,
    };
