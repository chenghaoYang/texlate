// NumberFace —— 一个数字。后面有一组真实的数值时，台阶按数值剪，数字写在台阶上方的空处；
// 没有这样一组数就只剪数字。

import { createMemo, Show } from "solid-js";
import PaperArt from "../../art/PaperArt";
import type { Design } from "../../art/scene";
import { currentLang } from "../../i18n";
import PaperFace from "../../paper/PaperFace";
import { interfaceScheme } from "../../theme/preferences";
import Title from "../../ui/Title";
import { titleOf } from "../papers";
import { numeral, staircase } from "./cuts";
import type { FaceProps } from "./faces";
import { letterWidth, overStairs, setNumeral } from "./numeral";
import { createPlate, type Plate } from "./plate";
import { flightOf, groundOf, MARGIN, type Flight, type Place } from "./stairs";

const zh = currentLang() === "zh";

/** 印在纸上的话：这个数字说明什么，出自哪一篇 */
function Words(props: FaceProps & { plate?: Plate; beside?: boolean }) {
    return (
        <>
            <p class="story-kicker story-over">{props.story.kicker}</p>
            <h2 class="sr-only">{props.story.title}</h2>
            <div
                class="story-words"
                classList={{ beside: props.beside }}
                ref={(el) => props.plate?.words(el)}
            >
                <p class="story-claim">
                    <Title text={props.story.dek.replace(/。$/, "")} />
                </p>
                <Show when={props.papers[0]}>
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
        </>
    );
}

/** 只有一个数 */
function Lone(props: FaceProps) {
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
                side: "center",
            } as const;
            return numeral(
                setNumeral(title, letterWidth, box),
                [w / 2, box.y + box.h / 2],
                scheme,
            )(scene);
        };
    });
    return (
        <>
            <PaperArt art={props.story.art} design={design()} />
            <Show
                when={!props.bare}
                fallback={<span class="sr-only">{props.story.title}</span>}
            >
                <Words {...props} />
            </Show>
        </>
    );
}

/** 一组数 */
function Climb(props: FaceProps & { flight: Flight }) {
    const plate = createPlate();
    const place = (): Place =>
        props.bare ? "small" : props.span === "narrow" ? "over" : "beside";
    const title = () => (props.bare ? undefined : props.story.title);
    const design = createMemo((): Design => {
        const [flight, text, at] = [props.flight, title(), place()];
        return staircase(
            flight,
            (scene) => {
                const ground = groundOf(scene, at, flight.stairs.length);
                const left = Math.min(MARGIN, ground.left);
                return text
                    ? overStairs(text, flight, ground, left)
                    : { ground };
            },
            interfaceScheme(),
        );
    });
    return (
        <>
            <PaperArt
                art={props.story.art}
                plate={place() === "over" ? plate.share() : 0}
                design={design()}
            />
            <Show when={!props.bare}>
                <Words {...props} plate={plate} beside={place() === "beside"} />
            </Show>
        </>
    );
}

export default function NumberFace(props: FaceProps) {
    const flight = createMemo(() => flightOf(props.story));
    return (
        <Show when={flight()} fallback={<Lone {...props} />}>
            {(flight) => <Climb {...props} flight={flight()} />}
        </Show>
    );
}
