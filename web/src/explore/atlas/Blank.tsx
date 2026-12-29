// 还没有地图可看时：正在画、没有画成、在等第一篇论文译好，或者库里还没有论文。

import { Match, Switch } from "solid-js";
import Link from "../../components/Link";
import { Empty } from "../../ui/controls";
import Shoal from "./Shoal";
import { s } from "./strings";

export type Blankness = "drawing" | "failed" | "soon" | "bare";

const TITLE = {
    drawing: s.drawing,
    failed: s.failed,
    soon: s.soon,
    bare: s.bare,
};
const TEXT = {
    drawing: s.drawingText,
    failed: undefined,
    soon: s.soonText,
    bare: s.bareText,
};

export default function Blank(props: {
    why: Blankness;
    /** 代替标题与正文的话：正在做的这一步，或没有画成的原因 */
    title?: string;
    text?: string;
    progress?: number;
    onRetry(): void;
}) {
    const is = (why: Blankness) => props.why === why;
    // Empty 读两次 art，先建好才不会多出一块画布
    const art = <Shoal laying={is("drawing")} />;
    return (
        <Empty
            title={props.title || TITLE[props.why]}
            text={props.text || TEXT[props.why]}
            art={art}
        >
            <Switch>
                <Match when={is("drawing") && props.progress}>
                    {(progress) => (
                        <progress value={progress()} aria-label={s.drawing} />
                    )}
                </Match>
                <Match when={is("failed")}>
                    <button
                        type="button"
                        class="btn-primary"
                        onClick={() => props.onRetry()}
                    >
                        {s.retry}
                    </button>
                </Match>
                <Match when={is("soon")}>
                    <Link class="btn-ghost" to={{ page: "tasks" }}>
                        {s.soonGo}
                    </Link>
                </Match>
                <Match when={is("bare")}>
                    <Link class="btn-primary" to={{ page: "home" }}>
                        {s.addPaper}
                    </Link>
                </Match>
            </Switch>
        </Empty>
    );
}
