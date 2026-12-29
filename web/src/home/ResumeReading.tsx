import { createMemo, Show } from "solid-js";
import type { TaskSnapshot } from "../api/client";
import Icon from "../components/Icon";
import Link from "../components/Link";
import { t } from "../i18n";
import { canRead, paperLabel } from "../library";
import { taskStore } from "../stores/tasks";

export default function ResumeReading() {
    // 同一论文的不同译本各有阅读位置，按阅读时间选取具体任务。
    const latest = createMemo(() => {
        let recent: TaskSnapshot | undefined;
        for (const task of taskStore.state.tasks) {
            if (
                (task.last_read_at ?? 0) > (recent?.last_read_at ?? 0) &&
                canRead(task)
            ) {
                recent = task;
            }
        }
        return recent;
    });

    return (
        <Show when={latest()}>
            {(task) => (
                <Link
                    class="home-resume"
                    to={{ page: "reader", taskId: task().task_id }}
                    title={paperLabel(task())}
                >
                    <Icon name="bookRefs" size={18} />
                    <strong>{t.home.resume}</strong>
                    <span>{paperLabel(task())}</span>
                    <Icon name="chevronRight" size={16} />
                </Link>
            )}
        </Show>
    );
}
