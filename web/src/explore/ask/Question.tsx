// 点了就问的一个问题。首页的建议离开论文就看不懂，问题里没写出名字的，下面写明是哪几篇。

import { Show } from "solid-js";
import type { PaperCard } from "../../api/client";
import Icon from "../../components/Icon";
import { currentLang } from "../../i18n";
import Title from "../../ui/Title";
import { shortOf, titleOf } from "../papers";
import { isPicked } from "./draft";
import { s } from "./strings";

export default function Question(props: {
    text: string;
    papers?: readonly PaperCard[];
    onAsk(): void;
}) {
    const zh = currentLang() === "zh";
    const papers = () => props.papers ?? [];
    /** 写在问题里的，和已经选中的，看得出是哪篇 */
    const isPlain = (paper: PaperCard) =>
        isPicked(paper) || props.text.includes(shortOf(paper, zh));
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
                    <Show when={!papers().every(isPlain)}>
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
