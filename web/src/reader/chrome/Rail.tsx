// 最左边那一条：缩略图、目录、批注。左右对照时也只有一条，作用于正在看的那一栏。

import { Show } from "solid-js";
import Icon, { type IconName } from "../../components/Icon";
import PdfDrawer from "../panes/PdfDrawer";
import type { NavController } from "../state/navController";
import type { ReaderStore } from "../state/readerStore";
import type { Drawer, PdfTools } from "./pdfTools";
import { s } from "./strings";
import "./rail.css";

export default function Rail(props: {
    store: ReaderStore;
    nav: NavController;
    tools: PdfTools;
}) {
    const opener = (drawer: Drawer, icon: IconName, label: string) => (
        <button
            type="button"
            class="ui-icon"
            title={label}
            aria-label={label}
            aria-pressed={props.tools.drawer() === drawer}
            onClick={() => props.tools.toggleDrawer(drawer)}
        >
            <Icon name={icon} size={17} />
        </button>
    );
    const session = () => props.tools.pane()?.session;
    const marked = () => props.tools.annotated().length > 0;

    return (
        <>
            <nav class="rd-rail" aria-label={s.tools}>
                {opener("thumbs", "grid", s.thumbs)}
                {opener("outline", "list", s.outline)}
                <button
                    type="button"
                    class="ui-icon"
                    classList={{ marked: marked() }}
                    title={
                        props.tools.annotating()
                            ? s.annotateOff
                            : marked()
                              ? s.unsaved
                              : s.annotateTip
                    }
                    aria-label={s.annotate}
                    aria-pressed={props.tools.annotating()}
                    onClick={() => props.tools.toggleAnnotating()}
                >
                    <Icon name="highlight" size={17} />
                </button>
            </nav>
            <Show when={props.tools.drawer()}>
                {(drawer) => (
                    <Show when={session()} keyed>
                        {(shown) => (
                            <PdfDrawer
                                session={shown}
                                drawer={drawer()}
                                side={props.store.active()}
                                page={
                                    props.nav.pageNums()[props.store.active()]
                                }
                                onSide={
                                    props.store.mode() === "split"
                                        ? props.store.setActive
                                        : undefined
                                }
                                onJump={(dest) =>
                                    props.tools.pane()?.goToDest(dest)
                                }
                                ref={props.tools.drawerRef}
                                onYield={props.tools.yieldDrawer}
                                onClose={props.tools.closeDrawer}
                            />
                        )}
                    </Show>
                )}
            </Show>
        </>
    );
}
