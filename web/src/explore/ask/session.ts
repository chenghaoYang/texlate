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
import { perform } from "../../stores/undo";
import { createPolled, keepTrying } from "../polled";
import { s } from "./strings";

/** 有问题在回答时，隔多久看一次整个列表 */
const LIST_MS = 4000;

/** 已经发出、服务还没答复的一问，先照它的样子显示 */
interface Sent {
    /** 接在哪段提问后面；新的一段还没有编号 */
    of: string;
    turn: AskTurn;
    /** 重答的是原来第几问，它从那里移到最后；新问的是 -1 */
    instead: number;
    /** 还没送到就按了停止，送到后马上停 */
    halt?: boolean;
}

const seconds = () => Date.now() / 1000;

/** 重答时先留着上一次写好的半份 */
const asking = (question: string, blocks: AskTurn["blocks"]): AskTurn => ({
    question,
    status: "running",
    steps: [],
    blocks,
    followups: [],
    missing: [],
    dropped: 0,
    garbled: 0,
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

/**
 * 重答的那一问，新的写出第一块以前，眼前仍是上一次的半份。服务不单独说，这里记下
 * 每段提问里它长什么样；放在模块里，离开这一页再回来也认得出。
 */
const former = new Map<string, string>();
const looks = ({ blocks }: AskTurn): string =>
    JSON.stringify([blocks.length, blocks[0]]);

const askRoute = () => {
    const now = route();
    return now.page === "ask" ? now : undefined;
};

export type Session = ReturnType<typeof createSession>;

/** 须在组件内调用。onTurn：换到另一段提问，或回到首页 */
export function createSession(onTurn: () => void) {
    const id = createMemo(() => askRoute()?.thread ?? "");
    /** 这段提问删掉了，或者不在这台电脑上；再读多少次也读不到 */
    const [missing, setMissing] = createSignal(false);
    const read = async () => {
        const of = id();
        try {
            return await api.askThread(of);
        } catch (cause) {
            if (of === id())
                setMissing(cause instanceof ApiError && cause.status === 404);
            throw cause;
        }
    };
    const thread = createPolled<AskThread>(read, ({ turns }) =>
        turns.some(isLive),
    );
    const list = createPolled<AskList>(
        api.asks,
        ({ threads }) => threads.some(isLive),
        LIST_MS,
    );
    /** 眼前是空的，也接不下去：已经不在了，或者没能读出来 */
    const closed = () => missing() || (!!thread.error() && !thread.data());
    /** 正在删的几段，先当作已经不在了 */
    const [leaving, setLeaving] = createSignal<readonly string[]>([]);
    const threads = createMemo(() =>
        list.data()?.threads.filter(({ id }) => !leaving().includes(id)),
    );
    const [sent, setSent] = createSignal<Sent>();
    /** 正在看的这一段里还没送到的那一问。等答复时去看别的一段，它不跟过去 */
    const pending = createMemo(() => {
        const now = sent();
        return now?.of === id() ? now : undefined;
    });

    keepTrying(thread);
    keepTrying(list);
    void list.refresh();
    createEffect(
        on(id, (now) => {
            if (now === (thread.data()?.id ?? "")) return;
            thread.reset();
            setMissing(false);
            onTurn();
            if (now) void thread.refresh();
        }),
    );

    const turns = createMemo((): AskTurn[] => {
        const known = thread.data()?.turns ?? [];
        const now = pending();
        return now
            ? [...known.filter((_, i) => i !== now.instead), now.turn]
            : known;
    });
    const live = createMemo(() => turns().some(isLive));
    const shown = () => thread.data()?.id ?? "";
    /** 眼前的内容是上一次的半份，新的还没写出来 */
    const isFormer = (turn: AskTurn): boolean =>
        isLive(turn) &&
        !!turn.blocks.length &&
        former.get(shown()) === looks(turn);
    // 新的写出来了，或者没写成又放了回来，就不用再记着
    createEffect(() => {
        const last = turns().at(-1);
        if (last && !isFormer(last)) former.delete(shown());
    });

    const attempt = async (work: Promise<void>): Promise<boolean> => {
        try {
            await work;
            return true;
        } catch (cause) {
            toast.err(errText(cause), { key: "ask" });
            return false;
        }
    };

    const halt = async (of: string) => {
        const next = await api.stopAsk(of);
        // 答复晚到时，人可能已经在看别的一段
        if (next.id === id()) thread.accept(next);
    };
    const stop = () => {
        const now = pending();
        if (now) now.halt = true;
        else void attempt(halt(id()));
    };

    const deliver = async (now: Sent, reply: Promise<AskThread>) => {
        const next = await reply;
        // 等答复时去了别处，就不把人拉回来
        if (askRoute() && id() === now.of)
            batch(() => {
                setSent(undefined);
                thread.accept(next);
                if (next.id !== now.of)
                    navigate(
                        { page: "ask", thread: next.id },
                        { replace: !!askRoute()?.question },
                    );
            });
        if (now.halt) void attempt(halt(next.id));
    };
    /** 返回有没有送到 */
    const send = async (now: Sent, reply: Promise<AskThread>) => {
        setSent(now);
        const arrived = await attempt(deliver(now, reply));
        setSent((other) => (other === now ? undefined : other));
        void list.refresh();
        return arrived;
    };

    /** 再问一遍没答成的同一句，算是重答，不多出一问 */
    const ask = (body: Omit<AskRequest, "thread_id">): Promise<boolean> => {
        if (live()) return Promise.resolve(false);
        const { question } = body;
        const instead = turns().findLastIndex(
            (turn) => turn.question === question && isHalted(turn),
        );
        const last = turns()[instead];
        if (last) former.set(shown(), looks(last));
        return send(
            { of: id(), turn: asking(question, last?.blocks ?? []), instead },
            api.ask({ ...body, thread_id: id() }),
        );
    };
    const resume = (): Promise<boolean> => {
        const last = turns().at(-1);
        if (live() || !last || !isHalted(last)) return Promise.resolve(false);
        return send(
            { of: id(), turn: resuming(last), instead: turns().length - 1 },
            api.resumeAsk(id()),
        );
    };

    const remove = (target: { id: string; title: string }) => {
        /** 删的就是眼前这一段，放回来时也回到它 */
        const initiallyShown = target.id === id();
        const open = () =>
            navigate({ page: "ask", thread: target.id }, { replace: !id() });
        const away = async () => {
            const left = target.id === id();
            setLeaving((all) => [...all, target.id]);
            // 删掉的那一页不留在后退里
            if (left) navigate({ page: "ask" }, { replace: true });
            try {
                list.accept(await api.deleteAsk(target.id));
            } catch (cause) {
                if (left && askRoute() && !id()) open();
                throw cause;
            } finally {
                setLeaving((all) => all.filter((other) => other !== target.id));
            }
        };
        const back = async () => {
            list.accept(await api.restoreAsk(target.id));
            if (initiallyShown && askRoute()) open();
        };
        return perform({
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
        closed,
        list,
        threads,
        pending,
        turns,
        live,
        isFormer,
        ask,
        resume,
        stop,
        remove,
    };
}
