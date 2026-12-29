// 有译稿可读、但没有完整译好时，工具栏下面的一行说明。关掉后这次打开不再出现。

import { Show } from "solid-js";
import Icon from "../../components/Icon";
import type { ReaderStore } from "../state/readerStore";
import Remedy, { troubleText } from "./Remedy";
import { s } from "./strings";
import "./panels.css";

/** 精读与译文无关，不占它的地方 */
export const noticeShown = (store: ReaderStore): string | undefined =>
    store.hasPaper() && store.mode() !== "insight" && !store.noticeShut()
        ? troubleText(store)
        : undefined;

export default function Notice(props: { store: ReaderStore }) {
    return (
        <Show when={noticeShown(props.store)}>
            {(text) => (
                <aside class="rd-notice" role="status">
                    <Icon name="info" size={15} />
                    <p>{text()}</p>
                    <Remedy store={props.store} class="ui-pill" />
                    <button
                        type="button"
                        class="ui-icon"
                        title={s.close}
                        aria-label={s.close}
                        onClick={() => props.store.setNoticeShut(true)}
                    >
                        <Icon name="close" size={13} />
                    </button>
                </aside>
            )}
        </Show>
    );
}
