// 七种故事各有自己的版式。这里只排卡片正面：画面用剪纸，字印在最前一层纸上；
// 外框、点击与展开在 StoryCard。bare 时只留画面，给故事页左侧的封面用。

import { createMemo, For, Show, type JSX } from "solid-js";
import type { PaperCard, Story } from "../../api/client";
import PaperArt from "../../art/PaperArt";
import { matchOf, paperPalette } from "../../art/paper";
import { LETTER_FONT } from "../../art/press";
import { dice } from "../../art/random";
import type { Design } from "../../art/scene";
import { currentLang } from "../../i18n";
import { visualLength } from "../../paper/gist";
import PaperFace from "../../paper/PaperFace";
import { navigate } from "../../router";
import { interfaceScheme } from "../../theme/preferences";
import Title from "../../ui/Title";
import { shortOf, titleOf } from "../papers";
import type { Span } from "./arrange";
import {
    alcove,
    chasm,
    lineAt,
    numeral,
    peel,
    seam,
    seamReach,
    washline,
    type Numeral,
} from "./cuts";
import Headline from "./Headline";
import { splitName, strung } from "./names";
import { createPlate } from "./plate";
import { s } from "./strings";

export interface FaceProps {
    story: Story;
    papers: PaperCard[];
    span: Span;
    bare?: boolean;
}

const zh = currentLang() === "zh";

/** 标题越长字越小一级，长题目也不会挤到别的东西 */
const sizeOf = (title: string, [large, medium]: readonly [number, number]) => {
    const length = visualLength(title);
    return length <= large ? "l" : length <= medium ? "m" : "s";
};

function Words(props: {
    story: Story;
    papers: PaperCard[];
    ref?: (el: HTMLElement) => void;
    /** 摆在文字上面的东西 */
    children?: JSX.Element;
}) {
    return (
        <div
            class="story-words"
            data-size={
                splitName(props.story.title, props.papers)
                    ? "l"
                    : sizeOf(props.story.title, [14, 24])
            }
            ref={(el) => props.ref?.(el)}
        >
            {props.children}
            <p class="story-kicker">{props.story.kicker}</p>
            <h2>
                <Headline story={props.story} papers={props.papers} />
            </h2>
            <Show when={props.story.dek}>
                <p class="story-dek">
                    <Title text={props.story.dek} />
                </p>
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
    const plate = createPlate();
    const beside = () => props.span === "full" && !props.bare;
    const fan = () => (
        <Show when={props.span !== "narrow" && props.papers.length > 1}>
            <Fan papers={props.papers} />
        </Show>
    );
    return (
        <>
            <PaperArt
                art={props.story.art}
                plate={props.bare ? 0 : beside() ? 0.42 : plate.share()}
                plateAt={beside() ? "left" : "bottom"}
                drift={props.bare || props.span !== "narrow"}
            />
            <Show when={!props.bare}>
                {/* 整行时排在文字上面，字多了就让出地方；半行时在右下角 */}
                <Words
                    story={props.story}
                    papers={props.papers}
                    ref={plate.words}
                >
                    <Show when={beside()}>{fan()}</Show>
                </Words>
                <Show when={!beside()}>{fan()}</Show>
            </Show>
        </>
    );
}

/** 从远到近挂在一根线上；窄卡里改成一列 */
export function ThreadFace(props: FaceProps) {
    const FROM = 0.37;
    const SAG = 0.045;
    const plate = createPlate();
    const hung = createMemo(() => {
        const width = plate.width();
        const room = width >= 900 ? 5 : width && width < 560 ? 3 : 4;
        return strung(props.story, props.papers, room);
    });
    const swing = createMemo(() => {
        const roll = dice(props.story.art.seed);
        return hung().map(() => roll.between(-2.6, 2.6));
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
                        <Words story={props.story} papers={props.papers} />
                        <ol class="story-steps">
                            <For each={hung()}>
                                {(paper) => (
                                    <li>
                                        <PaperFace paper={paper} />
                                        <span>
                                            <b>
                                                <Title
                                                    text={shortOf(paper, zh)}
                                                />
                                            </b>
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
                <Words
                    story={props.story}
                    papers={props.papers}
                    ref={plate.words}
                />
                <For each={hung()}>
                    {(paper, i) => {
                        const u = () => (i() + 0.6) / (hung().length + 0.2);
                        return (
                            <figure
                                class="story-hung"
                                style={{
                                    left: `${u() * 100}%`,
                                    top: `${lineAt(u(), FROM, SAG) * 100}%`,
                                    "--turn": `${swing()[i()]}deg`,
                                    "--count": hung().length,
                                }}
                            >
                                <i class="paper-clip" />
                                <PaperFace paper={paper} />
                                <figcaption>
                                    <b>
                                        <Title text={shortOf(paper, zh)} />
                                    </b>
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
    const side = (paper: PaperCard | undefined) => (
        <Show when={paper}>
            {(one) => (
                <figure>
                    <PaperFace paper={one()} />
                    <Show when={!props.bare}>
                        <figcaption>
                            <b>
                                <Title text={shortOf(one(), zh)} />
                            </b>
                            <span>
                                <Title text={one().summary} />
                            </span>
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
                    matchOf(props.story.art.hue).partner,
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
                style={{ "--seam": `${seamReach(upright())}cqmin` }}
            >
                <div>
                    <Show when={!props.bare}>
                        <header>
                            <p class="story-kicker">{props.story.kicker}</p>
                            <h2>
                                <Title text={props.story.title} clauses />
                            </h2>
                        </header>
                    </Show>
                    {side(props.papers[0])}
                </div>
                <div>
                    <Show when={!props.bare}>
                        <p class="story-dek">
                            <Title text={props.story.dek} />
                        </p>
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
                        <p class="story-dek">
                            <Title text={props.story.dek} />
                        </p>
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
/** 数字与单位之间空出字号的几成 */
const APART = 0.05;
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
export function setNumeral(text: string, widthOf: Measure, box: Room): Numeral {
    const [digits, unit] = splitNumeral(text);
    const main = widthOf(digits);
    const total = main + (unit ? APART + widthOf(unit) * UNIT : 0);
    const size = Math.min(box.w / total, box.h / RISE);
    const x = box.x + (box.w - total * size) / 2;
    const y = box.y + (box.h + size * RISE) / 2;
    return {
        digits: [{ text: digits, size, at: [x, y] }],
        unit: unit
            ? [
                  {
                      text: unit,
                      size: size * UNIT,
                      at: [x + (main + APART) * size, y],
                  },
              ]
            : [],
    };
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
        const scheme = interfaceScheme();
        return (scene) => {
            const { w, h } = scene;
            const box = {
                x: w * 0.07,
                // 单独一张时放在略高于正中的地方，看着才居中
                y: h * (bare ? 0.14 : 0.12),
                w: w * 0.86,
                h: h * (bare ? 0.6 : 0.5),
            };
            const middle = [w / 2, box.y + box.h / 2] as const;
            const runs = setNumeral(title, letterWidth, box);
            return numeral(runs, middle, scheme)(scene);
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
                        <Title text={props.story.dek.replace(/。$/, "")} />
                    </p>
                    <Show when={source()}>
                        {(paper) => (
                            <p class="story-source">
                                <PaperFace paper={paper()} />
                                <span>
                                    <Title text={titleOf(paper(), zh)} />
                                </span>
                            </p>
                        )}
                    </Show>
                </div>
            </Show>
        </>
    );
}

export function QuestionFace(props: FaceProps) {
    return (
        <Show
            when={!props.bare}
            fallback={<PaperArt art={props.story.art} drift />}
        >
            <PaperArt art={props.story.art} design={peel(34, 32)} />
            <div
                class="story-poster"
                data-size={sizeOf(props.story.title, [15, 26])}
            >
                <p class="story-kicker">{props.story.kicker}</p>
                <h2>
                    <Title text={props.story.title} clauses />
                </h2>
                <p class="story-dek">
                    <Title text={props.story.dek} />
                </p>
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

/** 比这窄时书和文字左右摆不开，改成上下 */
const ABREAST = 620;

export function PrimerFace(props: FaceProps) {
    const plate = createPlate();
    const book = () => props.papers[0];
    const citing = () =>
        book()?.reasons.find(({ kind }) => kind === "cocited")?.papers.length ??
        0;
    const wide = () => plate.width() >= ABREAST && !props.bare;
    const base = () =>
        props.bare ? 0.8 : wide() ? 0.9 : 0.985 - plate.share();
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
                    wide() ? 0.72 : 0.5,
                )}
            />
            <div
                class="story-ledge"
                style={{
                    left: wide() ? "72%" : "50%",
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
                    ref={plate.words}
                >
                    <p class="story-kicker">{props.story.kicker}</p>
                    <h2>
                        <Headline story={props.story} papers={props.papers} />
                    </h2>
                    <p class="story-dek">
                        <Title
                            text={
                                citing() ? s.cited(citing()) : props.story.dek
                            }
                        />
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
