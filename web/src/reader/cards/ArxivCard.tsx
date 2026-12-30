// 别的论文的 arXiv 编号的卡片：打开原文、复制编号，或者翻译、打开它的译文。
// 卡片只用编号和本机的任务，打开时不联网。

import RefTaskChip from "../../components/RefTaskChip";
import { t } from "../../i18n";
import { toast } from "../../stores/toastStore";
import { copyText } from "../cite/copyLatex";
import type { ArxivShown } from "./arxivHover";
import { PopoverCard } from "./PopoverCard";
import { c } from "./strings";

export default function ArxivCard(props: {
    shown: ArxivShown;
    onClose(): void;
    onEnter(): void;
    onLeave(): void;
    onTranslate(): void | Promise<unknown>;
}) {
    const id = () => props.shown.id;
    const copy = async () => {
        if (await copyText(id())) toast.ok(t.reader.copied);
        else toast.err(t.reader.copyLatex.failed);
    };
    return (
        <PopoverCard
            rect={props.shown.rect}
            class="cite-card arxiv-card"
            ariaLabel={`arXiv ${id()}`}
            width={300}
            ignoreCloseSel=".pane a[href]"
            onClose={() => props.onClose()}
            onCardEnter={() => props.onEnter()}
            onCardLeave={() => props.onLeave()}
        >
            <div class="cite-card-inner">
                <div class="cite-card-label">{id()}</div>
                <div class="cite-card-foot">
                    <a
                        class="cite-card-ext"
                        href={`https://arxiv.org/abs/${id()}`}
                        target="_blank"
                        rel="noopener noreferrer"
                    >
                        arXiv ↗
                    </a>
                    <button
                        type="button"
                        class="cite-card-copy"
                        onClick={() => void copy()}
                    >
                        {c.copy}
                    </button>
                    <RefTaskChip
                        arxivId={id()}
                        onTranslate={() => props.onTranslate()}
                    />
                </div>
            </div>
        </PopoverCard>
    );
}
