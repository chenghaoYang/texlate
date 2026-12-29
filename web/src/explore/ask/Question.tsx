// 点了就问的一个问题。首页的建议离开论文就看不懂，下面写明问的是哪几篇。

import { Show } from "solid-js";
import type { PaperCard } from "../../api/client";
import Icon from "../../components/Icon";
import { currentLang } from "../../i18n";
import Title from "../../ui/Title";
import { shortOf, titleOf } from "../papers";
import { s } from "./strings";

export default function Question(props: {
    text: string;
    papers?: readonly PaperCard[];
    onAsk(): void;
}) {
    const zh = currentLang() === "zh";
    const papers = () => props.papers ?? [];
    return (
        <li>
            <button
                type="button"
                title={papers()
                    .map((paper) => titleOf(paper, zh))
                    .join("\n")}
                onClick={() => props.onAsk()}
            >
                <span>
                    <Title text={props.text} />
                    <Show when={papers().length}>
                        <small>
                            {s.among(
                                papers().map((paper) => shortOf(paper, zh)),
                            )}
                        </small>
                    </Show>
                </span>
                <Icon name="arrowUp" size={13} />
            </button>
        </li>
    );
}
