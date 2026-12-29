// 一页纸。换内容时翻一个面：先转到侧边，换上新的，再转回来。

import { createEffect, createSignal, on, Show, type JSX } from "solid-js";
import { play, SNAPPY } from "../motion/spring";

const AWAY = { duration: 130, easing: "ease-in" };

export default function Leaf(props: {
    /** 内容的名字，变了才翻面 */
    face: string;
    /** 左右两页一先一后，毫秒 */
    delay?: number;
    label?: string;
    children: (face: string) => JSX.Element;
}) {
    let leaf!: HTMLDivElement;
    // eslint-disable-next-line solid/reactivity -- 只取第一次的内容，之后由下面的翻面来换
    const [shown, setShown] = createSignal(props.face);
    /** 翻到一半时又换了，直接换成最新的 */
    let latest = "";
    createEffect(
        on(
            () => props.face,
            (face) => {
                latest = face;
                if (face === shown()) return;
                const away = play(
                    leaf,
                    [{ transform: "none" }, { transform: "rotateY(90deg)" }],
                    AWAY,
                    { delay: props.delay, fill: "forwards" },
                );
                if (!away) return void setShown(face);
                void away.finished
                    .then(() => {
                        setShown(latest);
                        away.cancel();
                        play(
                            leaf,
                            [
                                { transform: "rotateY(-90deg)" },
                                { transform: "none" },
                            ],
                            SNAPPY,
                        );
                    })
                    .catch(() => {});
            },
            { defer: true },
        ),
    );
    return (
        <div
            ref={(el) => (leaf = el)}
            class="home-leaf"
            role={props.label ? "img" : undefined}
            aria-label={props.label}
        >
            <Show when={shown()} keyed>
                {(face) => props.children(face)}
            </Show>
        </div>
    );
}
