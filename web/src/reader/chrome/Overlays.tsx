// 盖在页面上的几样：右键菜单、选中文字后的浮条、参考文献与公式的卡片、参考文献清单。

import { Show } from "solid-js";
import { t } from "../../i18n";
import { keptRefs } from "../../stores/keptRefs";
import { settingsStore } from "../../stores/settings";
import { taskStore } from "../../stores/tasks";
import { toast } from "../../stores/toastStore";
import CiteCard, { CiteCardBody } from "../cards/CiteCard";
import LatexCard from "../cards/LatexCard";
import RefsPanel from "../cards/RefsPanel";
import type { CommandBus } from "../state/commandBus";
import type { ReaderStore } from "../state/readerStore";
import { FloatBar } from "./FloatBar";

type Shown = NonNullable<ReturnType<CommandBus["menuCard"]>>;

/** 从右键菜单打开的那张文献卡，一直留着直到点别处 */
function PinnedCite(props: {
    store: ReaderStore;
    cmd: CommandBus;
    shown: Shown;
}) {
    const cite = () => props.shown.hit.cite;
    const key = () => props.cmd.citeKeyOf(cite());
    const close = () => props.cmd.setMenuCard(null);
    return (
        <CiteCard rect={props.shown.rect} onClose={close}>
            <CiteCardBody
                entry={props.cmd.citeEntryOf(cite())}
                meta={() => props.store.citeMeta(key())}
                lookUp={() =>
                    props.store.citeLookUp({
                        ...props.cmd.citeEntryOf(cite()),
                        key: key(),
                    })
                }
                kept={keptRefs.isKept(key())}
                onToggleKeep={() =>
                    keptRefs.toggle(
                        props.store.taskId(),
                        key(),
                        props.cmd.citeKeepPayload(cite()),
                    )
                }
                onJump={() => {
                    const { hit } = props.shown;
                    close();
                    props.cmd.jumpToCite(hit);
                }}
                onTranslate={() =>
                    props.cmd.translateEntry({
                        key: key(),
                        arxivId: props.cmd.citeEntryOf(cite()).arxivId,
                    })
                }
                refTask={(id) => taskStore.taskByArxiv(id)}
            />
        </CiteCard>
    );
}

export default function Overlays(props: {
    store: ReaderStore;
    cmd: CommandBus;
}) {
    return (
        <>
            {props.cmd.ctxm.menu()}
            <Show when={settingsStore.floatbar()}>
                <FloatBar
                    itemsFor={props.cmd.barItemsFor}
                    onAction={props.cmd.barAction}
                    suppressed={props.cmd.barSuppressed}
                    observeEls={props.cmd.barObserveEls}
                    apiRef={props.cmd.barApiRef}
                />
            </Show>
            <Show when={props.cmd.refsOpen()}>
                <RefsPanel
                    {...props.cmd.refsPanelProps()}
                    onClose={() => props.cmd.setRefsOpen(false)}
                />
            </Show>
            <Show when={props.cmd.menuCard()} keyed>
                {(shown) => (
                    <PinnedCite
                        store={props.store}
                        cmd={props.cmd}
                        shown={shown}
                    />
                )}
            </Show>
            <Show when={props.cmd.latexCard()} keyed>
                {(card) => (
                    <LatexCard
                        rect={card.rect}
                        tex={card.tex}
                        load={card.load}
                        inline={card.inline}
                        onClose={() => props.cmd.setLatexCard(null)}
                        onCopied={(n, approx) =>
                            toast.ok(props.cmd.copiedCharsMsg(n, approx))
                        }
                        onCopyFail={() => toast.err(t.reader.copyLatex.failed)}
                    />
                )}
            </Show>
        </>
    );
}
