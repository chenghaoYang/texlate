// Invite —— 卡片流里的说明卡：要不要每天由本机助手撰写。
// 写清楚用哪家、会读什么、不会做什么，再让人决定。

import { createSignal } from "solid-js";
import type { AgentName, Art } from "../../api/client";
import PaperArt from "../../art/PaperArt";
import { showMenu } from "../../ui/menu";
import Title from "../../ui/Title";
import type { Span } from "./arrange";
import { manuscript } from "./cuts";
import { createPlate } from "./plate";
import { printed } from "./StoryCard";
import { AGENTS, agentName, s } from "./strings";

const ART: Art = { motif: "field", hue: 295, seed: 20261229 };

export default function Invite(props: {
    span: Span;
    agent: AgentName;
    onAccept(agent: AgentName): void;
    onDecline(): void;
}) {
    const [picked, setPicked] = createSignal<AgentName>();
    const [plate, words] = createPlate();
    const beside = () => props.span !== "narrow";
    const agent = () => picked() ?? props.agent;
    const choose = (e: MouseEvent & { currentTarget: Element }) =>
        showMenu(
            e.currentTarget,
            Object.entries(AGENTS).map(([id, label]) => ({
                label,
                checked: id === agent(),
                run: () => setPicked(id as AgentName),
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
                plate={beside() ? 0.46 : plate()}
                plateAt={beside() ? "left" : "bottom"}
            />
            <div
                class="story-words"
                classList={{ beside: beside() }}
                ref={words}
            >
                <p class="story-kicker">{s.inviteKicker}</p>
                <h2>
                    <Title text={s.inviteTitle(agentName(agent()))} clauses />
                </h2>
                <p class="story-dek">{s.inviteWho(agentName(agent()))}</p>
                <p class="story-dek">{s.inviteReads}</p>
                <p class="story-dek">{s.inviteNever}</p>
                <div class="today-actions">
                    <button
                        type="button"
                        class="ui-pill solid lg"
                        onClick={() => props.onAccept(agent())}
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
                    <button type="button" class="ui-link" onClick={choose}>
                        {s.inviteOther}
                    </button>
                </div>
            </div>
        </section>
    );
}
