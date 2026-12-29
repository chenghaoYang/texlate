// 页码：读到第几页，点一下就能改，回车过去。没有 PDF 的译文按段落数。

import { createSignal, Show } from "solid-js";
import Icon from "../../components/Icon";
import { composing } from "../../ui/keys";
import { rc } from "../cmd/strings";
import type { NavController } from "../state/navController";
import type { ReaderStore } from "../state/readerStore";
import { s } from "./strings";

export default function PageBox(props: {
    store: ReaderStore;
    nav: NavController;
}) {
    /** 正在改、还没按回车的字 */
    const [draft, setDraft] = createSignal<string>();
    const page = () => props.nav.pageNums()[props.store.active()];
    const total = () => props.store.pageCounts()[props.store.active()];
    const label = () => (props.store.view() === "html" ? s.row : s.page);

    const settle = () => {
        const wanted = Number(draft());
        const typed = !!draft()?.trim();
        setDraft(undefined);
        if (!typed || !Number.isInteger(wanted) || wanted === page()) return;
        if (wanted >= 1 && wanted <= total()) props.nav.gotoPage(wanted);
    };
    const onKeyDown = (
        e: KeyboardEvent & { currentTarget: HTMLInputElement },
    ) => {
        if (composing(e)) return;
        if (e.key === "Escape") setDraft(undefined);
        else if (e.key !== "Enter") return;
        e.preventDefault();
        e.stopPropagation();
        e.currentTarget.blur();
    };
    const step = (by: 1 | -1) => (
        <button
            type="button"
            class="ui-icon"
            title={by < 0 ? rc.previous : rc.next}
            aria-label={by < 0 ? rc.previous : rc.next}
            disabled={by < 0 ? page() <= 1 : page() >= total()}
            onClick={() => props.nav.stepPage(by)}
        >
            <Icon name={by < 0 ? "chevronLeft" : "chevronRight"} size={13} />
        </button>
    );

    return (
        <div class="rd-page">
            {step(-1)}
            <label>
                <input
                    inputmode="numeric"
                    autocomplete="off"
                    aria-label={`${label()}${s.comma}${s.of(total())}`}
                    title={label()}
                    style={{ "--digits": String(total()).length }}
                    value={draft() ?? page()}
                    onInput={(e) => setDraft(e.currentTarget.value)}
                    onFocus={(e) => e.currentTarget.select()}
                    onKeyDown={onKeyDown}
                    onBlur={settle}
                />
                <Show when={total() > 0}>
                    <span aria-hidden="true">/ {total()}</span>
                </Show>
            </label>
            {step(1)}
        </div>
    );
}
