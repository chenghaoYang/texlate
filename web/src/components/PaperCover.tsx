import { createSignal, Show, untrack } from "solid-js";
import type { TaskSnapshot } from "../api/client";
import { paperLabel } from "../library";
import { isDocKind } from "../taskFiles";
import "../styles/paper-cover.css";

const FORMAT: Record<TaskSnapshot["kind"], string> = {
    arxiv: "arXiv",
    arxiv_html: "arXiv",
    upload_tex: "LaTeX",
    upload_pdf: "PDF",
    docx: "Word",
    epub: "EPUB",
    share: "TeXlate",
};
/** 本次会话显示过的首页及版式。列表刷新重建节点时直接呈现，不闪回排版封面。 */
const seen = new Map<string, "page" | "slide">();

function FirstPage(props: { url: string; onBroken: () => void }) {
    const [shape, setShape] = createSignal(untrack(() => seen.get(props.url)));
    return (
        <img
            class="paper-cover-page"
            data-shape={shape()}
            src={props.url}
            alt=""
            loading="lazy"
            decoding="async"
            draggable="false"
            onLoad={({ currentTarget: page }) => {
                const next =
                    page.naturalWidth > page.naturalHeight ? "slide" : "page";
                seen.set(props.url, next);
                setShape(next);
            }}
            onError={() => props.onBroken()}
        />
    );
}

export default function PaperCover(props: { task: TaskSnapshot }) {
    const [broken, setBroken] = createSignal("");
    const title = () => paperLabel(props.task);
    const note = () => props.task.arxiv_id || props.task.source_name;
    const src = () => {
        const { kind, published_rev, task_id } = props.task;
        if (!published_rev || isDocKind(kind)) return "";
        const url = `/api/task/${encodeURIComponent(task_id)}/cover?rev=${published_rev}`;
        return url === broken() ? "" : url;
    };
    // 文字经 CSS attr() 呈现：旁边已有真标题，封面不该在朗读、页内查找和文本选择里重复一遍。
    return (
        <span class="paper-cover" aria-hidden="true">
            <span
                class="paper-cover-face"
                data-text={
                    title()
                        .match(/[\p{L}\p{N}]/u)?.[0]
                        ?.toUpperCase() ?? "¶"
                }
            >
                <span
                    class="paper-cover-kind"
                    data-text={
                        props.task.arxiv_id ? "arXiv" : FORMAT[props.task.kind]
                    }
                />
                <span class="paper-cover-title" data-text={title()} />
                <span
                    class="paper-cover-note"
                    data-text={note() === title() ? "" : note()}
                />
            </span>
            <Show when={src()} keyed>
                {(url) => (
                    <FirstPage url={url} onBroken={() => setBroken(url)} />
                )}
            </Show>
        </span>
    );
}
