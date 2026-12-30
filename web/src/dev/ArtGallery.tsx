// 剪纸封面陈列：八种图案在卡片、故事页、书架与列表里的真实尺寸，以及每种图案的各种剪法
// 配上四种纸的样子。改图案时在这里核对。

import { For } from "solid-js";
import type { Art } from "../api/client";
import { CUTS } from "../art/look";
import PaperArt from "../art/PaperArt";
import { TONES } from "../art/paper";

/** 图案与它缺省的色相，与服务端 art.py 一致 */
const SET: readonly (readonly [Art["motif"], number])[] = [
    ["lattice", 255],
    ["orbit", 295],
    ["wave", 165],
    ["strata", 85],
    ["bloom", 350],
    ["circuit", 25],
    ["terrain", 145],
    ["field", 255],
];
const HUES = [255, 45, 165, 85, 350, 145, 295, 25];

const tile = (width: number, height: number, radius = 17) => ({
    width: `${width}px`,
    height: `${height}px`,
    flex: "none",
    overflow: "hidden",
    "border-radius": `${radius}px`,
    "box-shadow": "var(--lift-1)",
});
const row = {
    display: "flex",
    "flex-wrap": "wrap",
    gap: "16px",
    margin: "0 0 24px",
    "align-items": "end",
} as const;

export default function ArtGallery(props: { only?: string }) {
    const show = (id: string) => !props.only || props.only === id;
    const seed = () => Number(new URLSearchParams(location.search).get("seed"));
    const art = (motif: Art["motif"], hue: number, n = 0): Art => ({
        motif,
        hue,
        seed: (seed() || 7) + n * 9176,
    });
    return (
        <>
            {show("wide") && (
                <div style={row}>
                    <For each={SET}>
                        {([motif, hue]) => (
                            <div style={tile(730, 476)}>
                                <PaperArt art={art(motif, hue)} plate={0.36} />
                            </div>
                        )}
                    </For>
                </div>
            )}
            {show("beside") && (
                <div style={row}>
                    <For each={SET}>
                        {([motif, hue]) => (
                            <div style={tile(1128, 440)}>
                                <PaperArt
                                    art={art(motif, hue)}
                                    plate={0.4}
                                    plateAt="left"
                                />
                            </div>
                        )}
                    </For>
                </div>
            )}
            {show("narrow") && (
                <div style={row}>
                    <For each={SET}>
                        {([motif, hue]) => (
                            <div style={tile(357, 476)}>
                                <PaperArt art={art(motif, hue)} plate={0.42} />
                            </div>
                        )}
                    </For>
                </div>
            )}
            {show("tall") && (
                <div style={row}>
                    <For each={SET}>
                        {([motif, hue]) => (
                            <div style={tile(357, 476)}>
                                <PaperArt art={art(motif, hue)} />
                            </div>
                        )}
                    </For>
                </div>
            )}
            {show("cuts") && (
                <For each={SET}>
                    {([motif, hue]) => (
                        <div style={row}>
                            <For each={CUTS[motif]}>
                                {(design, i) => (
                                    <For each={TONES}>
                                        {(tone) => (
                                            <div style={tile(102, 132, 4)}>
                                                <PaperArt
                                                    art={art(motif, hue, i())}
                                                    design={design}
                                                    tone={tone}
                                                    plate={0.46}
                                                    plateAt="top"
                                                />
                                            </div>
                                        )}
                                    </For>
                                )}
                            </For>
                        </div>
                    )}
                </For>
            )}
            {show("seeds") && (
                <For each={SET}>
                    {([motif, hue]) => (
                        <div style={row}>
                            <For each={[0, 1, 2, 3, 4]}>
                                {(n) => (
                                    <div style={tile(270, 203)}>
                                        <PaperArt art={art(motif, hue, n)} />
                                    </div>
                                )}
                            </For>
                        </div>
                    )}
                </For>
            )}
            {show("hues") && (
                <For each={["orbit", "terrain", "wave"] as const}>
                    {(motif) => (
                        <div style={{ ...row, gap: "10px" }}>
                            <For each={HUES}>
                                {(hue) => (
                                    <div style={tile(170, 220)}>
                                        <PaperArt art={art(motif, hue)} />
                                    </div>
                                )}
                            </For>
                        </div>
                    )}
                </For>
            )}
            {show("small") && (
                <For each={[34, 46, 64, 96, 150]}>
                    {(width) => (
                        <div style={row}>
                            <For each={SET}>
                                {([motif, hue]) => (
                                    <div
                                        style={tile(
                                            width,
                                            Math.round((width * 22) / 17),
                                            4,
                                        )}
                                    >
                                        <PaperArt
                                            art={art(motif, hue)}
                                            plate={0.42}
                                            plateAt="top"
                                        />
                                    </div>
                                )}
                            </For>
                        </div>
                    )}
                </For>
            )}
        </>
    );
}
