// @vitest-environment jsdom
// 提示条停在底部常驻的一条上面；有几条时看最高的，撤走后按剩下的算。

import { createSignal, Show } from "solid-js";
import { render } from "solid-js/web";
import { afterEach, expect, it } from "vitest";
import { liftToasts } from "../ui/bottomBar";

/** jsdom 不排版，尺寸由用例给定 */
function sized(el: HTMLElement, size: Record<string, number>): HTMLElement {
    for (const [name, value] of Object.entries(size))
        Object.defineProperty(el, name, { value });
    return el;
}
const room = () =>
    document.documentElement.style.getPropertyValue("--bottom-bar");

function Bar(props: { height: number }) {
    let bar!: HTMLDivElement;
    liftToasts(() => bar);
    return (
        <div
            ref={(el) =>
                (bar = sized(el, {
                    offsetHeight: props.height,
                }) as HTMLDivElement)
            }
        />
    );
}

let dispose = () => {};
afterEach(() => {
    dispose();
    document.body.replaceChildren();
});

it("两条同时在时让到高的那条上面，它撤走后回到另一条，都没有了就不让", () => {
    const [asking, setAsking] = createSignal(true);
    const [picking, setPicking] = createSignal(true);
    dispose = render(
        () => (
            <>
                <Show when={picking()}>
                    <Bar height={44} />
                </Show>
                <Show when={asking()}>
                    <Bar height={90} />
                </Show>
            </>
        ),
        document.body,
    );
    expect(room()).toBe("102px");
    setAsking(false);
    expect(room()).toBe("56px");
    setPicking(false);
    expect(room()).toBe("");
});

it("在面板里的，连面板离窗口底边的距离也算上", () => {
    dispose = render(
        () => (
            <dialog
                ref={(el) =>
                    sized(el, {
                        offsetTop: 20,
                        offsetHeight: innerHeight - 40,
                    })
                }
            >
                <Bar height={40} />
            </dialog>
        ),
        document.body,
    );
    expect(room()).toBe("72px");
});
