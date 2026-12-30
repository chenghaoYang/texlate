// 最近删除：三十天内都能放回；立即删除不能撤销，因此只有这里要确认。

import { createSignal, For, onMount, Show } from "solid-js";
import type { TaskSnapshot } from "../api/client";
import { ConfirmDialog } from "../components/Dialog";
import PaperFace from "../paper/PaperFace";
import { Empty } from "../ui/controls";
import Sheet from "../ui/Sheet";
import { paperLabel } from "../library";
import { cardOf } from "./card";
import { s } from "./strings";
import { erase, loadTrash, restore, trash } from "./trash";

const KEEP_DAYS = 30;
const DAY = 86_400;

const daysLeft = (task: TaskSnapshot): number => {
    const at = (task as { trashed_at?: number }).trashed_at ?? 0;
    return Math.max(0, Math.ceil(KEEP_DAYS - (Date.now() / 1000 - at) / DAY));
};

function Body() {
    const [marked, setMarked] = createSignal<readonly TaskSnapshot[]>([]);
    /** 等着确认时按了 ⌘Z 放回去的，不再算在里面 */
    const doomed = () => {
        const ids = new Set(marked().map((task) => task.task_id));
        return trash().filter((task) => ids.has(task.task_id));
    };
    const [busy, setBusy] = createSignal(false);
    onMount(() => void loadTrash().catch(() => {}));
    return (
        <div class="lib-trash">
            <header>
                <div>
                    <h1>{s.trash}</h1>
                    <Show when={trash().length}>
                        <p>{s.trashNote}</p>
                    </Show>
                </div>
            </header>
            <Show
                when={trash().length}
                fallback={
                    <Empty title={s.trashEmpty} text={s.trashEmptyNote} />
                }
            >
                <ul>
                    <For each={trash()}>
                        {(task) => (
                            <li>
                                <PaperFace
                                    paper={cardOf({
                                        id: task.task_id,
                                        task,
                                        editions: [task],
                                    })}
                                />
                                <span>
                                    <strong lang="en">
                                        {paperLabel(task)}
                                    </strong>
                                    <small>{s.daysLeft(daysLeft(task))}</small>
                                </span>
                                <button
                                    type="button"
                                    class="ui-pill"
                                    onClick={() => void restore([task])}
                                >
                                    {s.restore}
                                </button>
                                <button
                                    type="button"
                                    class="ui-link lib-erase"
                                    onClick={() => setMarked([task])}
                                >
                                    {s.erase}
                                </button>
                            </li>
                        )}
                    </For>
                </ul>
                <footer>
                    <button
                        type="button"
                        class="ui-link lib-erase"
                        onClick={() => setMarked(trash())}
                    >
                        {s.eraseAll}
                    </button>
                    <button
                        type="button"
                        class="btn-ghost"
                        onClick={() => void restore(trash())}
                    >
                        {s.restoreAll}
                    </button>
                </footer>
            </Show>
            <ConfirmDialog
                open={doomed().length > 0}
                title={
                    doomed().length
                        ? s.eraseTitle(doomed().length, paperLabel(doomed()[0]))
                        : ""
                }
                description={s.eraseWhy}
                confirmLabel={s.erase}
                cancelLabel={s.cancel}
                danger
                busy={busy()}
                onCancel={() => setMarked([])}
                onConfirm={() => {
                    setBusy(true);
                    void erase(doomed()).finally(() => {
                        setBusy(false);
                        setMarked([]);
                    });
                }}
            />
        </div>
    );
}

export default function RecentlyDeleted(props: {
    open: boolean;
    onClose(): void;
}) {
    return (
        <Sheet
            open={props.open}
            onClose={props.onClose}
            label={s.trash}
            size="card"
            class="lib-trash-sheet"
        >
            <Body />
        </Sheet>
    );
}
