// 一张方向签：纸插在袋子里，抽出多高就是今日里多看还是少看它。拖动一比一跟手，松手才写，
// 甩一下会滑到头；上下键一点点调，停下来再写。

import { batch, createSignal, onCleanup, Show } from "solid-js";
import type { Art } from "../../api/client";
import PaperArt from "../../art/PaperArt";
import { play, spring } from "../../motion/spring";
import { tidySpaces, titleWords } from "../../text/typeset";
import { contextMenu, type MenuEntry } from "../../ui/menu";
import { Words } from "../../ui/Title";
import { mute, nameOf, weigh, type Direction } from "./directions";
import {
    amountOf,
    followed,
    gripped,
    heightOf,
    liftAt,
    nudged,
    thrown,
    type Lift,
} from "./lift";
import { s } from "./strings";

/** 指针走过这么远才算拖，不到就是点一下，像素 */
const SLACK = 3;
/** 按住方向键时一直在变，停这么久才写，毫秒 */
const PAUSE = 250;
/** 松手时的速度只看最后这么久，毫秒 */
const RECENT = 80;
const LANDING = spring(0.42, 0.22);
/** 下半截多半埋在袋子里，图案都剪在上面，抽得不高也看得到 */
const BURIED = 0.5;

/** 用一个词说有多少 */
export const amountText = ({ weight, muted }: Lift): string =>
    muted ? s.silent : s.amounts[amountOf(weight)];

interface Pull {
    y: number;
    /** 抓住时抽到多高 */
    from: number;
    /** 已经拖起来了 */
    moving: boolean;
    trail: { at: number; y: number }[];
}

export default function Slip(props: {
    direction: Direction;
    art: Art;
    selected: boolean;
    /** 已经移除，正沉下去 */
    gone: boolean;
    /** 第几个从袋子里升起来；不给就直接在原处 */
    turn?: number;
    menu(): MenuEntry[];
    onSelect(): void;
}) {
    let sheet!: HTMLDivElement;
    let pull: Pull | undefined;
    let pause: number | undefined;
    const [pulled, setPulled] = createSignal<number>();
    const [typed, setTyped] = createSignal<Lift>();
    const [landing, setLanding] = createSignal(false);
    /** 升起来只有一次。留着动画的话，签一换位置 WebKit 就会重放 */
    const [risen, setRisen] = createSignal(false);
    const name = () => nameOf(props.direction);

    const lift = (): Lift => {
        const { weight, muted } = props.direction;
        const at = pulled();
        return at === undefined
            ? (typed() ?? { weight, muted })
            : liftAt(at, weight);
    };
    const height = () => {
        if (props.gone) return 0;
        const at = pulled();
        return at === undefined ? heightOf(lift()) : followed(at);
    };
    const write = ({ weight, muted }: Lift) => {
        const now = props.direction;
        if (weight === now.weight && muted === now.muted) return;
        void (muted ? mute(now) : weigh(now, weight));
    };

    // ---------------------------------------------------------- 拖

    const sleeve = () => sheet.parentElement!.getBoundingClientRect();
    /** 眼前露出多高，动画走到一半时也对 */
    const shown = () => {
        const { bottom, height } = sleeve();
        return (bottom - sheet.getBoundingClientRect().top) / height;
    };
    const land = (from: number) => {
        const { height: reach } = sleeve();
        const at = (lifted: number) =>
            `translateY(${((1 - lifted) * reach).toFixed(2)}px)`;
        const run = play(
            sheet,
            [{ transform: at(from) }, { transform: at(height()) }],
            LANDING,
        );
        setLanding(!!run);
        void run?.finished.catch(() => {}).then(() => setLanding(false));
    };
    const grab = (e: PointerEvent & { currentTarget: HTMLElement }) => {
        if (e.button || e.ctrlKey || props.gone) return;
        props.onSelect();
        e.currentTarget.setPointerCapture?.(e.pointerId);
        pull = { y: e.clientY, from: 0, moving: false, trail: [] };
    };
    const move = (e: PointerEvent) => {
        if (!pull) return;
        const { clientY: y, timeStamp: at } = e;
        if (!pull.moving) {
            if (Math.abs(y - pull.y) < SLACK) return;
            Object.assign(pull, { moving: true, y, from: gripped(shown()) });
            for (const running of sheet.getAnimations?.() ?? [])
                running.cancel();
        }
        pull.trail = [
            ...pull.trail.filter((point) => at - point.at < RECENT),
            { at, y },
        ];
        setPulled(pull.from + (pull.y - y) / sleeve().height);
    };
    /** 松手时每秒走多少倍的高度，往上为正 */
    const speed = ({ trail }: Pull) => {
        const [first, last] = [trail[0], trail.at(-1)!];
        const time = last.at - first.at;
        return time ? ((first.y - last.y) / time / sleeve().height) * 1000 : 0;
    };
    const letGo = (e: PointerEvent) => {
        const was = pull;
        pull = undefined;
        const at = pulled();
        if (!was?.moving || at === undefined) return;
        const still = e.timeStamp - was.trail.at(-1)!.at > RECENT;
        const next = liftAt(
            still ? at : thrown(at, speed(was)),
            props.direction.weight,
        );
        batch(() => {
            setPulled(undefined);
            write(next);
        });
        land(followed(at));
    };
    /** 拖到一半反悔，回到抓住之前 */
    const abandon = () => {
        const at = pulled();
        pull = undefined;
        setPulled(undefined);
        if (at !== undefined) land(followed(at));
    };

    // ---------------------------------------------------------- 按键

    const settle = () => {
        window.clearTimeout(pause);
        const next = typed();
        if (!next) return;
        batch(() => {
            setTyped(undefined);
            write(next);
        });
    };
    onCleanup(settle);
    const press = (e: KeyboardEvent) => {
        if (e.key === "Escape" && pull) {
            e.preventDefault();
            return abandon();
        }
        // ⌘Z 撤的是刚按出来的这一下，先让它写下
        if (e.metaKey || e.ctrlKey || e.altKey) return settle();
        const next = nudged(e.key, lift());
        if (!next) return;
        e.preventDefault();
        setTyped(next);
        window.clearTimeout(pause);
        pause = window.setTimeout(settle, PAUSE);
    };

    return (
        <div
            class="slip hued"
            style={{ "--hue": props.art.hue, "--turn": props.turn }}
            data-seat={props.direction.key}
            data-moving={
                pulled() !== undefined || typed() || landing() ? "" : undefined
            }
            data-muted={lift().muted ? "" : undefined}
            data-gone={props.gone ? "" : undefined}
            data-rising={props.turn === undefined || risen() ? undefined : ""}
            role="slider"
            tabindex={props.selected ? 0 : -1}
            aria-orientation="vertical"
            aria-label={props.direction.pinned ? s.fixed(name()) : name()}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={lift().muted ? 0 : Math.round(lift().weight * 100)}
            aria-valuetext={amountText(lift())}
            aria-current={props.selected ? "true" : undefined}
            onPointerDown={grab}
            onPointerMove={move}
            onPointerUp={letGo}
            onPointerCancel={abandon}
            onKeyDown={press}
            onFocus={() => props.onSelect()}
            onBlur={settle}
            onContextMenu={(e) => {
                props.onSelect();
                contextMenu(props.menu)(e);
            }}
        >
            <div class="slip-sleeve">
                <div
                    ref={(el) => (sheet = el)}
                    class="slip-sheet"
                    style={{ "--height": height() }}
                    onAnimationEnd={() => setRisen(true)}
                >
                    <PaperArt art={props.art} tone="solid" plate={BURIED} />
                    <i class="slip-hole" />
                    <Show when={props.direction.pinned}>
                        <i class="paper-clip" />
                    </Show>
                </div>
            </div>
            <div class="slip-label">
                {/* 签很窄，末行只剩两个字也行，不能从词中间断开 */}
                <b class="ui-words">
                    <Words words={titleWords(tidySpaces(name()))} />
                </b>
                <span>{amountText(lift())}</span>
            </div>
        </div>
    );
}
