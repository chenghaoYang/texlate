import { createMemo, For, Show } from "solid-js";
import Icon from "../components/Icon";
import Link from "../components/Link";
import PaperCover from "../components/PaperCover";
import { t } from "../i18n";
import { canRead, groupPapers, paperLabel } from "../library";
import { settingsStore } from "../stores/settings";
import { taskStore } from "../stores/tasks";

export default function ResumeReading() {
    const papers = createMemo(() => {
        const rows = taskStore.state.tasks
            .filter(canRead)
            .sort(
                (a, b) =>
                    (b.last_read_at || 0) - (a.last_read_at || 0) ||
                    b.created_at - a.created_at,
            );
        return [...groupPapers(rows).values()]
            .slice(0, 4)
            .map((group) => group[0]);
    });
    const otherLang = (lang?: string) =>
        !!lang && lang !== (settingsStore.settings()?.target_lang ?? "zh-CN");
    return (
        <Show when={papers().length}>
            <section class="reading-history">
                <header>
                    <h2>
                        {papers()[0].last_read_at
                            ? t.workspace.history
                            : t.workspace.recent}
                    </h2>
                    <Link to={{ page: "tasks" }}>
                        {t.home.tasks} <Icon name="chevronRight" size={15} />
                    </Link>
                </header>
                <div class="reading-cards" data-count={papers().length}>
                    <For each={papers()}>
                        {(paper, i) => (
                            <Link
                                class="reading-card"
                                classList={{
                                    // 两篇时并排摊开，其余情况只突出首篇
                                    "reading-feature":
                                        i() === 0 || papers().length === 2,
                                    "home-resume":
                                        i() === 0 && !!paper.last_read_at,
                                }}
                                to={{ page: "reader", taskId: paper.task_id }}
                            >
                                <span class="reading-cover" aria-hidden="true">
                                    <PaperCover task={paper} />
                                </span>
                                <span class="reading-copy">
                                    <strong title={paperLabel(paper)}>
                                        {paperLabel(paper)}
                                    </strong>
                                    <small>
                                        {paper.arxiv_id
                                            ? "arXiv · " + paper.arxiv_id
                                            : t.kind[paper.kind]}
                                        <Show
                                            when={otherLang(paper.target_lang)}
                                        >
                                            {" "}
                                            · {paper.target_lang}
                                        </Show>
                                    </small>
                                </span>
                                <span class="reading-go">
                                    {paper.last_read_at
                                        ? t.home.resume
                                        : t.home.readNow}
                                    <Icon name="chevronRight" size={15} />
                                </span>
                            </Link>
                        )}
                    </For>
                </div>
            </section>
        </Show>
    );
}
