// Invite —— 卡片流里的说明卡：要不要每天由本机助手撰写。
// 写清楚用哪家、会读什么、不会做什么，再让人决定。

import { createSignal, For, Show } from "solid-js";
import type { AgentName, Art } from "../../api/client";
import PaperArt from "../../art/PaperArt";
import { assistantName } from "../../stores/assistants";
import { showMenu } from "../../ui/menu";
import Title from "../../ui/Title";
import type { Span } from "./arrange";
import { manuscript } from "./cuts";
import { createPlate } from "./plate";
import { printed } from "./StoryCard";
import { s } from "./strings";

const ART: Art = { motif: "field", hue: 295, seed: 20261229 };

export default function Invite(props: {
    span: Span;
    /** 这台电脑上装了的，排在最前的是缺省的那一家 */
    agents: readonly AgentName[];
    /** 答应下来、或没答应成时兑现 */
    onAccept(agent: AgentName): Promise<unknown>;
    onDecline(): void;
}) {
    const [picked, setPicked] = createSignal<AgentName>();
    const [asking, setAsking] = createSignal(false);
    const plate = createPlate();
    const beside = () => props.span !== "narrow";
    const agent = () => picked() ?? props.agents[0];
    const accept = async () => {
        setAsking(true);
        await props.onAccept(agent());
        setAsking(false);
    };
    const choose = (e: MouseEvent & { currentTarget: Element }) =>
        showMenu(
            e.currentTarget,
            props.agents.map((id) => ({
                label: assistantName(id),
                checked: id === agent(),
                run: () => setPicked(id),
            })),
        );
    return (
        <section
            class={`story story-invite ${props.span}`}
            data-stage
            style={printed(ART.hue)}
        >
            <PaperArt
                art={ART}
                design={manuscript}
                plate={beside() ? 0.46 : plate.share()}
                plateAt={beside() ? "left" : "bottom"}
            />
            <div
                class="story-words"
                classList={{ beside: beside() }}
                ref={plate.words}
            >
                <p class="story-kicker">{s.inviteKicker}</p>
                <h2>
                    <Title
                        text={s.inviteTitle(assistantName(agent()))}
                        clauses
                    />
                </h2>
                <For
                    each={[
                        s.inviteWho(assistantName(agent())),
                        s.inviteReads,
                        s.inviteNever,
                    ]}
                >
                    {(line) => (
                        <p class="story-dek">
                            <Title text={line} />
                        </p>
                    )}
                </For>
                <div class="today-actions">
                    <button
                        type="button"
                        class="ui-pill solid lg"
                        disabled={asking()}
                        onClick={() => void accept()}
                    >
                        {s.inviteYes}
                    </button>
                    <button
                        type="button"
                        class="ui-pill lg"
                        onClick={() => props.onDecline()}
                    >
                        {s.inviteNo}
                    </button>
                    <Show when={props.agents.length > 1}>
                        <button type="button" class="ui-link" onClick={choose}>
                            {s.inviteOther}
                        </button>
                    </Show>
                </div>
            </div>
        </section>
    );
}
