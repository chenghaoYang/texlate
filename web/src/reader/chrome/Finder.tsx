// 两栏共用的一条查找条，画在两栏上面。译文的对照文件到了就两种语言一起查，点哪一段两栏都
// 翻到那一段；没有对照文件时，由正在看的那一栏 PDF 自己找。

import { createEffect, on } from "solid-js";
import { Portal } from "solid-js/web";
import { other, type DocId } from "../logic/alignment";
import FindBar, {
    highlightPdf,
    setPdfFindScrollSuppressed,
    type FindOptions,
} from "../panes/FindBar";
import type { CommandBus } from "../state/commandBus";
import type { NavController } from "../state/navController";
import type { ReaderStore } from "../state/readerStore";

const BOTH = ["original", "translated"] as const;

export default function Finder(props: {
    store: ReaderStore;
    nav: NavController;
    cmd: CommandBus;
    /** 两栏所在的那一行 */
    row: HTMLElement;
}) {
    const pdfOf = (side: DocId) => {
        const pane = props.store.paneVisible(side)
            ? props.store.handles()[side]
            : undefined;
        return pane && "session" in pane ? pane.session : undefined;
    };
    /** 正在看的那一栏，它不是 PDF 时用另一栏 */
    const pdf = () => {
        const side = props.store.active();
        return pdfOf(side) ?? pdfOf(other(side));
    };
    /** 正在标的词 */
    let marking: [query: string, options: FindOptions] | undefined;
    const highlight = (query: string, options: FindOptions) => {
        marking = query ? [query, options] : undefined;
        for (const session of BOTH.map(pdfOf))
            if (session) highlightPdf(session, query, options);
    };
    // 查找条开着时换了视图，后露出来的那一栏也标上
    createEffect(
        on(
            () => BOTH.map(pdfOf),
            (now, before) => {
                for (const session of now)
                    if (marking && session && !before?.includes(session))
                        highlightPdf(session, ...marking);
            },
        ),
    );
    return (
        <Portal
            mount={props.row}
            ref={(box) =>
                // 命中列表里的滚轮只滚列表，不带动后面的论文
                box.addEventListener("wheel", (e) => e.stopPropagation(), {
                    passive: true,
                })
            }
        >
            <FindBar
                open={props.cmd.findOpen()}
                querySeed={props.cmd.findSeed()}
                chunks={props.store.dual()?.chunks ?? []}
                seqpos={props.store.seqposMap()}
                activeSide={props.store.active()}
                eventBus={() => pdf()?.eventBus}
                inputRef={props.cmd.setFindInputRef}
                onJumpMatch={(match) =>
                    props.nav.jumpToSeq(match.seq, match.page)
                }
                onHighlightPdf={highlight}
                onBeforeFallbackFind={() =>
                    setPdfFindScrollSuppressed(pdf()?.findController, false)
                }
                onClose={props.cmd.closeFind}
            />
        </Portal>
    );
}
