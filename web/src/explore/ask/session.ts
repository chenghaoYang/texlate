// 一段提问的来龙去脉：发出、跟进、停下、重答、删除。按下发送的同一帧，问题就在
// 眼前，不等服务答复；删除可以撤销。

import { batch, createEffect, createMemo, createSignal, on } from "solid-js";
import {
    api,
    ApiError,
    errText,
    type AskList,
    type AskRequest,
    type AskThread,
    type AskTurn,
} from "../../api/client";
import { isLive } from "../../insight/reading";
import { navigate, route } from "../../router";
import { toast } from "../../stores/toastStore";
import { did } from "../../stores/undo";
import { createPolled, keepTrying } from "../polled";
import { s } from "./strings";

/** 有问题在回答时，隔多久看一次整个列表 */
const LIST_MS = 4000;

/** 已经发出、服务还没答复的一问，先照它的样子显示 */
interface Sent {
    turn: AskTurn;
    /** 换掉上一问，而不是接在后面 */
    instead: boolean;
}

const seconds = () => Date.now() / 1000;

const asking = (question: string): AskTurn => ({
    question,
    status: "running",
    steps: [],
    blocks: [],
    followups: [],
    missing: [],
    dropped: 0,
    error: "",
    agent: "",
    model: "",
    started_at: seconds(),
    finished_at: null,
});

/** 接着写时已有的内容留在原处，用时也接着算 */
const resuming = (turn: AskTurn): AskTurn => ({
    ...turn,
    status: "running",
    error: "",
    started_at:
        seconds() - ((turn.finished_at ?? turn.started_at) - turn.started_at),
    finished_at: null,
});

/** 停下了，或者没答完 */
export const isHalted = ({ status }: AskTurn): boolean =>
    status === "stopped" || status === "error";

const askRoute = () => {
    const now = route();
    return now.page === "ask" ? now : undefined;
};

export type Session = ReturnType<typeof createSession>;

/** 须在组件内调用 */
export function createSession() {
    const id = createMemo(() => askRoute()?.thread ?? "");
    /** 这段提问删掉了，或者不在这台电脑上；再读多少次也读不到 */
    const [missing, setMissing] = createSignal(false);
    const thread = createPolled<AskThread>(
        () =>
            api.askThread(id()).catch((cause: unknown) => {
                setMissing(cause instanceof ApiError && cause.status === 404);
                throw cause;
            }),
        ({ turns }) => isLive(turns.at(-1)),
    );
    const list = createPolled<AskList>(
        api.asks,
        ({ threads }) => threads.some(isLive),
        LIST_MS,
    );
    const [sent, setSent] = createSignal<Sent>();
    /** 问题还没送到就按了停止，送到后马上停 */
    let halt = false;

    keepTrying(thread);
    void list.refresh();
    createEffect(
        on(id, (now) => {
            if (now === (thread.data()?.id ?? "")) return;
            thread.reset();
            setMissing(false);
            if (now) void thread.refresh();
        }),
    );

    const turns = createMemo((): AskTurn[] => {
        const known = thread.data()?.turns ?? [];
        const now = sent();
        return now
            ? [...(now.instead ? known.slice(0, -1) : known), now.turn]
            : known;
    });
    const live = createMemo(() => isLive(turns().at(-1)));

    const attempt = async (work: Promise<void>): Promise<boolean> => {
        try {
            await work;
            return true;
        } catch (cause) {
            toast.err(errText(cause), { key: "ask" });
            return false;
        }
    };

    const stop = () => {
        if (sent()) {
            halt = true;
            return;
        }
        void attempt(api.stopAsk(id()).then(thread.accept));
    };

    const deliver = async (from: string, reply: Promise<AskThread>) => {
        const next = await reply;
        // 等答复时去了别处，就不把人拉回来
        if (!askRoute() || id() !== from) return;
        batch(() => {
            setSent(undefined);
            thread.accept(next);
            if (next.id !== from)
                navigate(
                    { page: "ask", thread: next.id },
                    { replace: !!askRoute()?.question },
                );
        });
    };
    /** 返回有没有送到 */
    const send = async (now: Sent, reply: Promise<AskThread>) => {
        setSent(now);
        halt = false;
        const arrived = await attempt(deliver(id(), reply));
        setSent(undefined);
        if (arrived && halt) stop();
        void list.refresh();
        return arrived;
    };

    /** 上一问没答成时再问同一句，就地重答 */
    const ask = (body: Omit<AskRequest, "thread_id">): Promise<boolean> => {
        if (live()) return Promise.resolve(false);
        const last = turns().at(-1);
        const { question } = body;
        return send(
            {
                turn: asking(question),
                instead: last?.question === question && isHalted(last),
            },
            api.ask({ ...body, thread_id: id() }),
        );
    };
    const resume = (): Promise<boolean> => {
        const last = turns().at(-1);
        if (!last || !isHalted(last)) return Promise.resolve(false);
        return send(
            { turn: resuming(last), instead: true },
            api.resumeAsk(id()),
        );
    };

    const remove = async (target: { id: string; title: string }) => {
        const initiallyOpen = target.id === id();
        const away = async () => {
            list.accept(await api.deleteAsk(target.id));
            if (target.id === id()) navigate({ page: "ask" });
        };
        const back = async () => {
            list.accept(await api.restoreAsk(target.id));
            if (initiallyOpen && askRoute())
                navigate({ page: "ask", thread: target.id });
        };
        if (await attempt(away()))
            did({
                label: s.removed(target.title),
                key: `ask:${target.id}`,
                undo: back,
                redo: away,
            });
    };

    return {
        id,
        thread,
        missing,
        list,
        sent,
        turns,
        live,
        ask,
        resume,
        stop,
        remove,
    };
}
