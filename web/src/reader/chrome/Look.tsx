// 「缩放与纸色」：页面放多大，纸是什么颜色。重排里的字号在「Aa」，这里只剩纸色。

import { createEffect, createSignal, onCleanup, Show } from "solid-js";
import Icon from "../../components/Icon";
import PaperPicker from "../../components/PaperPicker";
import Segmented from "../../components/Segmented";
import Popover from "../../ui/Popover";
import { rc } from "../cmd/strings";
import type { NavController } from "../state/navController";
import type { ReaderStore } from "../state/readerStore";
import { s } from "./strings";

type Fit = keyof typeof s.fits;
const FITS = (["page-width", "page-fit", "auto"] as Fit[]).map((value) => ({
    value,
    label: s.fits[value],
}));

function Zoom(props: { store: ReaderStore; nav: NavController }) {
    const [percent, setPercent] = createSignal<number>();
    // 换了比例，下一帧才量得到
    createEffect(() => {
        void props.store.zoom();
        void props.store.active();
        const read = () => setPercent(props.nav.scaleNow());
        read();
        const frame = requestAnimationFrame(read);
        onCleanup(() => cancelAnimationFrame(frame));
    });
    const text = () =>
        percent()
            ? `${percent()}%`
            : props.store.zoom().replace(/^page-.*/, "");
    return (
        <section>
            <h2>{s.zoom}</h2>
            <Show when={props.store.isPdf()}>
                <Segmented
                    ariaLabel={s.zoom}
                    options={FITS}
                    value={props.store.zoom() as Fit}
                    onChange={props.nav.applyZoom}
                />
            </Show>
            <div class="rd-zoom">
                <button
                    type="button"
                    class="ui-icon"
                    title={rc.zoomOut}
                    aria-label={rc.zoomOut}
                    onClick={() => props.nav.stepZoom(-1)}
                >
                    <Icon name="minus" size={14} />
                </button>
                <output aria-live="polite">{text()}</output>
                <button
                    type="button"
                    class="ui-icon"
                    title={rc.zoomIn}
                    aria-label={rc.zoomIn}
                    onClick={() => props.nav.stepZoom(1)}
                >
                    <Icon name="plus" size={14} />
                </button>
            </div>
        </section>
    );
}

export default function Look(props: {
    store: ReaderStore;
    nav: NavController;
}) {
    const [open, setOpen] = createSignal(false);
    let key!: HTMLButtonElement;
    return (
        <>
            <button
                ref={(el) => (key = el)}
                type="button"
                class="ui-icon"
                title={s.look}
                aria-label={s.look}
                aria-haspopup="dialog"
                aria-expanded={open()}
                onClick={() => setOpen((on) => !on)}
            >
                <Icon name="palette" size={17} />
            </button>
            <Popover
                open={open()}
                onClose={() => setOpen(false)}
                anchor={() => key}
                label={s.look}
                class="rd-look"
            >
                <Show when={props.store.mode() !== "reading"}>
                    <Zoom store={props.store} nav={props.nav} />
                </Show>
                <section>
                    <h2>{s.paper}</h2>
                    <PaperPicker />
                </section>
            </Popover>
        </>
    );
}
