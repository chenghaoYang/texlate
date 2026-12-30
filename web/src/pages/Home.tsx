// 翻译：一处台面做完一件事，下面是正在进行的、没有译成的和最近译好的。

import { createEffect, onCleanup, onMount, untrack } from "solid-js";
import { findArxivIds, parseArxivId } from "../arxivId";
import { ACCEPTED } from "../home/readFile";
import { createDrop } from "../home/drop";
import { knownOf } from "../home/face";
import { createFinder } from "../home/find";
import "../home/home.css";
import Recent from "../home/Recent";
import Rows from "../home/Rows";
import ServiceNotice from "../home/ServiceNotice";
import {
    addMore,
    callOff,
    committed,
    leave,
    phase,
    stage,
    start,
    take,
    takeFiles,
    wanted,
} from "../home/stage";
import { s } from "../home/strings";
import Tabletop from "../home/Tabletop";
import { stop } from "../library/runs";
import { keepShelfFresh } from "../library/shelf";
import { keepTime } from "../library/when";
import { paperFocus } from "../paper/menu";
import { navigate } from "../router";
import {
    newAsked,
    takeFiles as takeWaiting,
    takePapers,
    waitingFiles,
    waitingPapers,
} from "../shell/inbox";
import { settingsStore } from "../stores/settings";
import { taskStore } from "../stores/tasks";
import { provideCommands } from "../ui/commands";
import { overlayOpen, typing } from "../ui/keys";
import PageHeader from "../ui/PageHeader";

/** 处理过第几次「翻译新论文」；从别的页面来时，那一次发生在本页出现之前 */
let answered = 0;

export default function Home(props: {
    /** 从 #/arxiv/{编号} 来的，认出来放到台上，等人按开始 */
    arxivId?: string;
}) {
    let page!: HTMLElement;
    let picker!: HTMLInputElement;
    const finder = createFinder();
    const { dropping, over, drop } = createDrop();
    const choose = () => picker.click();
    const field = () =>
        page.querySelector<HTMLInputElement>(".home-field input");

    keepTime();
    keepShelfFresh();
    onMount(() => {
        void taskStore.ensureFresh();
        if (!settingsStore.loaded()) void settingsStore.refresh();
    });

    // ------------------------------------------------ 从别处来的

    createEffect(() => {
        const link = props.arxivId;
        if (!link) return;
        const id = parseArxivId(link);
        untrack(() => {
            if (id) take([{ arxivId: id }]);
            else finder.feed(link);
            navigate({ page: "home" }, { replace: true });
        });
    });
    createEffect(() => {
        if (waitingFiles().length) untrack(() => takeFiles(takeWaiting()));
    });
    createEffect(() => {
        if (waitingPapers().length)
            untrack(() => take(takePapers().map(knownOf)));
    });
    createEffect(() => {
        if (newAsked() === answered) return;
        answered = newAsked();
        untrack(leave);
        queueMicrotask(() => field()?.focus());
    });

    /** 页面任何地方粘贴都算；光标在别的输入框里时不管 */
    const onPaste = (e: ClipboardEvent) => {
        const { target, clipboardData: data } = e;
        const own = target === field();
        if (!data || (typing(target) && !own) || overlayOpen()) return;
        const text = data.getData("text/plain").trim();
        const ids = findArxivIds(text);
        if (data.files.length) takeFiles([...data.files]);
        else if (ids.length) {
            take(ids.map((arxivId) => ({ arxivId })));
            finder.clear();
        } else if (own || !text) return;
        else {
            if (stage.task) leave();
            else if (stage.items.length) addMore();
            finder.feed(text.slice(0, 300));
            // 查到的论文列在输入框下面，光标在里面才看得到
            field()?.focus();
        }
        e.preventDefault();
    };
    /** 没有光标时，WebKit 要有人认领才允许粘贴 */
    const claimPaste = (e: Event) => {
        if (!typing(e.target)) e.preventDefault();
    };
    onMount(() => {
        window.addEventListener("paste", onPaste);
        window.addEventListener("beforepaste", claimPaste);
        onCleanup(() => {
            window.removeEventListener("paste", onPaste);
            window.removeEventListener("beforepaste", claimPaste);
        });
    });

    provideCommands(() => {
        const task = phase() === "running" && taskStore.task(stage.task);
        return {
            title: s.title,
            commands: [
                {
                    id: "home.files",
                    label: s.chooseFiles,
                    icon: "paperclip",
                    keys: "⌘O",
                    menu: "file",
                    aliases: ["open", "upload", "pdf", "上传", "打开"],
                    run: choose,
                },
                {
                    id: "home.start",
                    label: s.start,
                    icon: "translate",
                    keys: "⌘↩",
                    menu: "file",
                    disabled: !!stage.task || committed() || !wanted().length,
                    run: start,
                },
                ...(stage.waiting
                    ? [
                          {
                              id: "home.callOff",
                              label: s.callOff,
                              keys: "⎋",
                              menu: false as const,
                              run: callOff,
                          },
                      ]
                    : []),
                ...(task
                    ? [
                          {
                              id: "home.stop",
                              label: s.stopThis,
                              icon: "stop" as const,
                              menu: "file" as const,
                              run: () => void stop(task),
                          },
                      ]
                    : []),
            ],
        };
    });

    return (
        <main
            ref={(el) => (page = el)}
            class="page headed home"
            onDragEnter={over}
            onDragOver={over}
            onDrop={drop}
            {...paperFocus()}
        >
            <PageHeader title={s.title} />
            <ServiceNotice />
            <Tabletop finder={finder} dropping={dropping()} onChoose={choose} />
            <Rows />
            <Recent />
            <input
                ref={(el) => (picker = el)}
                type="file"
                hidden
                multiple
                accept={ACCEPTED.map((kind) => `.${kind}`).join()}
                onChange={(e) => {
                    takeFiles([...(e.currentTarget.files ?? [])]);
                    // 同一个文件下次还能再选
                    e.currentTarget.value = "";
                }}
            />
        </main>
    );
}
