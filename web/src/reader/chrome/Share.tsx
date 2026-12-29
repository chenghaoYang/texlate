// 「分享译文」：打成一个包，下载下来发给别人。

import { createSignal, Show } from "solid-js";
import { toast } from "../../stores/toastStore";
import { fmtBytes } from "../../taskFiles";
import Popover from "../../ui/Popover";
import type { ReaderStore } from "../state/readerStore";
import { s } from "./strings";
import "./panels.css";

export default function Share(props: {
    store: ReaderStore;
    open: boolean;
    anchor(): Element;
    onClose(): void;
}) {
    const share = () => props.store.share;
    const [copied, setCopied] = createSignal(false);
    const copy = (key: string) =>
        void navigator.clipboard.writeText(key).then(
            () => setCopied(true),
            () => toast.err(s.copyFailed),
        );
    return (
        <Popover
            open={props.open}
            onClose={props.onClose}
            anchor={props.anchor}
            label={s.shareTitle}
            class="rd-share"
        >
            <h2>{s.shareTitle}</h2>
            <p>{s.shareText}</p>
            <Show
                when={share().result()}
                fallback={
                    <button
                        type="button"
                        class="btn-primary"
                        disabled={share().busy()}
                        onClick={() => void share().pack()}
                    >
                        {share().busy() ? s.packing : s.pack}
                    </button>
                }
            >
                {(pack) => (
                    <>
                        <p role="status">{s.packed(fmtBytes(pack().bytes))}</p>
                        <div class="rd-share-keys">
                            <a
                                class="btn-primary"
                                href={pack().url}
                                download=""
                            >
                                {s.getPack}
                            </a>
                            <button
                                type="button"
                                class="btn-ghost"
                                title={pack().share_key}
                                onClick={() => copy(pack().share_key)}
                            >
                                {copied() ? s.copied : s.copyKey}
                            </button>
                        </div>
                    </>
                )}
            </Show>
            <Show when={share().error()}>
                {(error) => (
                    <p class="rd-failure" role="alert">
                        {error().message}
                    </p>
                )}
            </Show>
        </Popover>
    );
}
