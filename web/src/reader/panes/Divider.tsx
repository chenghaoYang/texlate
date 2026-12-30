// 两栏之间的分界线：拖动、方向键改比例，双击或 Home 键回到一半，比例记在这台电脑上。

import { t } from "../../i18n";
import { clamp } from "../logic/paneUtils";
import {
    SPLIT_PCT_MAX,
    SPLIT_PCT_MIN,
    type NavController,
} from "../state/navController";
import type { ReaderStore } from "../state/readerStore";

const KEPT = "texlate.reader.splitPct";
const STEP = { small: 0.02, large: 0.05 };

const within = (share: number) => clamp(share, SPLIT_PCT_MIN, SPLIT_PCT_MAX);

function saved(): number | undefined {
    try {
        const share = Number(localStorage.getItem(KEPT) ?? NaN);
        return Number.isFinite(share) ? within(share) : undefined;
    } catch {
        return undefined;
    }
}

/** 松手、按键之后才记，拖着的时候不反复写 */
function keep(share: number): void {
    try {
        localStorage.setItem(KEPT, String(within(share)));
    } catch {
        /* 存不了就只在这次有效 */
    }
}

/** 取回上次的比例 */
export function recallSplit(nav: NavController): void {
    const share = saved();
    if (share !== undefined) nav.setSplitPct(share);
}

export default function Divider(props: {
    store: ReaderStore;
    nav: NavController;
    /** 两栏所在的那一行，按它的宽度换算比例 */
    row(): HTMLDivElement;
}) {
    const percent = (share: number) => Math.round(share * 100);
    const set = (share: number) => {
        props.nav.setSplitPct(within(share));
        keep(share);
    };
    const onKeyDown = (e: KeyboardEvent) => {
        const toward = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
        if (!toward && e.key !== "Home") return;
        e.preventDefault();
        if (!toward) return set(0.5);
        const by = toward * (e.shiftKey ? STEP.large : STEP.small);
        set(props.nav.splitPct() + (props.store.swapped() ? -by : by));
    };
    return (
        <div
            class="pane-divider"
            role="separator"
            tabindex="0"
            aria-orientation="vertical"
            aria-label={t.reader.splitDivider}
            aria-valuenow={percent(props.nav.splitPct())}
            aria-valuemin={percent(SPLIT_PCT_MIN)}
            aria-valuemax={percent(SPLIT_PCT_MAX)}
            title={t.reader.splitDividerTip}
            onPointerDown={(e) => props.nav.onDividerDown(e, props.row(), keep)}
            onKeyDown={onKeyDown}
            onDblClick={() => set(0.5)}
        />
    );
}
