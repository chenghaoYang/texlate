// News —— 「新功能」面板：一根线上挂四张海报，一张说一件事，说明写在各自的下面。

import { For } from "solid-js";
import type { Art } from "../../api/client";
import { CUTS } from "../../art/look";
import PaperArt from "../../art/PaperArt";
import { paperPalette } from "../../art/paper";
import type { Design } from "../../art/scene";
import { lineAt, washline } from "../../explore/today/cuts";
import { interfaceScheme } from "../../theme/preferences";
import Sheet from "../../ui/Sheet";
import Title from "../../ui/Title";
import { closeNews } from "./state";
import { n } from "./strings";
import "./news.css";

interface Poster {
    name: string;
    text: string;
    art: Art;
    design: Design;
    /** 挂得稍微歪一点，度 */
    turn: number;
}

/** 图案各有所指：山后的太阳、一座岛、两个交叠的圆、一行行字 */
const POSTERS: readonly Poster[] = [
    {
        ...n.today,
        art: { motif: "terrain", hue: 350, seed: 7 },
        design: CUTS.terrain[2],
        turn: -1.6,
    },
    {
        ...n.atlas,
        art: { motif: "terrain", hue: 165, seed: 23 },
        design: CUTS.terrain[0],
        turn: 1.1,
    },
    {
        ...n.ask,
        art: { motif: "bloom", hue: 295, seed: 5 },
        design: CUTS.bloom[2],
        turn: -0.7,
    },
    {
        ...n.reflow,
        art: { motif: "circuit", hue: 255, seed: 11 },
        design: CUTS.circuit[2],
        turn: 1.8,
    },
];

/** 线在画面多高处，中间垂下多少，都是画面高度的比例 */
const LINE = 0.26;
const SAG = 0.055;
const SCENE: Art = { motif: "wave", hue: 255, seed: 3 };
/** 海报上半张留给名字 */
const PLATE = 0.38;

export default function News() {
    let close!: () => void;
    const scene = () => paperPalette(SCENE.hue, interfaceScheme());
    return (
        <Sheet
            open
            onClose={closeNews}
            label={n.title}
            class="news"
            style={{ "--sheet-width": "840px" }}
            closer={(fn) => (close = fn)}
        >
            <div class="news-scene" data-stage>
                <PaperArt art={SCENE} design={washline(LINE, SAG)} />
                <h2 style={{ color: scene().ink }}>
                    <Title text={n.title} />
                </h2>
            </div>
            <ul class="news-posters">
                <For each={POSTERS}>
                    {(poster, i) => (
                        <li
                            style={{
                                "--drop": lineAt(
                                    (i() + 0.5) / POSTERS.length,
                                    LINE,
                                    SAG,
                                ),
                                "--turn": `${poster.turn}deg`,
                            }}
                        >
                            <div class="news-poster">
                                <PaperArt
                                    art={poster.art}
                                    design={poster.design}
                                    plate={PLATE}
                                    plateAt="top"
                                />
                                <h3
                                    style={{
                                        color: paperPalette(
                                            poster.art.hue,
                                            interfaceScheme(),
                                        ).ink,
                                    }}
                                >
                                    {poster.name}
                                </h3>
                            </div>
                            <p>
                                <Title text={poster.text} />
                            </p>
                        </li>
                    )}
                </For>
            </ul>
            <footer class="news-end">
                <button
                    type="button"
                    class="ui-pill solid lg"
                    autofocus
                    onClick={() => close()}
                >
                    {n.start}
                </button>
            </footer>
        </Sheet>
    );
}
