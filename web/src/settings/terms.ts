// terms —— 用户自己的术语表：先改眼前的，再按先后存下，每一步都能撤销。

import { createSignal } from "solid-js";
import { api, errText, type GlossaryTerm } from "../api/client";
import { toast } from "../stores/toastStore";
import { did } from "../stores/undo";
import { s } from "./strings";

/** 译法为空表示保留原文 */
export type Term = Required<GlossaryTerm>;
type Terms = readonly Term[];

const [terms, setTerms] = createSignal<Terms>();
const [failure, setFailure] = createSignal("");
export {
    /** 按写下的顺序排列，没读到时为空 */
    terms,
    /** 没读到的原因，如文件是手写的、有一行读不懂 */
    failure,
};

export async function loadTerms(): Promise<void> {
    try {
        const saved = await api.glossary();
        setTerms(
            saved.terms.map(({ source, target = "" }) => ({ source, target })),
        );
        setFailure("");
    } catch (cause) {
        setTerms(undefined);
        setFailure(errText(cause));
    }
}

let sending: Promise<unknown> = Promise.resolve();

/** 没存上时退回文件里的内容，并抛出原因 */
async function store(next: Terms): Promise<void> {
    setTerms(next);
    const sent = sending.then(() => api.putGlossary({ terms: [...next] }));
    sending = sent.catch(() => {});
    try {
        await sent;
    } catch (cause) {
        await loadTerms();
        throw cause;
    }
}

/** 把 from 到 to 的那点差别照搬到现在的表上，这期间改过的别的词不动 */
function replay(from: Terms, to: Terms): Terms {
    const before = new Map(from.map((term) => [term.source, term.target]));
    const after = new Map(to.map((term) => [term.source, term]));
    const next = (terms() ?? [])
        .filter(({ source }) => after.has(source) || !before.has(source))
        .map((term) => {
            const its = after.get(term.source);
            return its && its.target !== before.get(term.source) ? its : term;
        });
    to.forEach((term, at) => {
        if (!before.has(term.source) && !next.includes(term))
            next.splice(at, 0, term);
    });
    return next;
}

async function step(label: string, to: Terms): Promise<boolean> {
    const from = terms() ?? [];
    try {
        await store(to);
    } catch (cause) {
        toast.err(s.saveFailed(errText(cause)), { key: "terms" });
        return false;
    }
    did({
        label,
        key: "terms",
        undo: () => store(replay(to, from)),
        redo: () => store(replay(from, to)),
    });
    return true;
}

/** 新词排在最前；表里已有的词只换译法，位置不变。没存上时返回 false */
export async function addTerms(added: Terms): Promise<boolean> {
    const now = terms() ?? [];
    // 同一个词写了几次时以最后一次为准
    const last = new Map(added.map((term) => [term.source, term]));
    const known = new Map(now.map((term) => [term.source, term.target]));
    const changed = [...last.values()].filter(
        ({ source, target }) => known.get(source) !== target,
    );
    if (!changed.length) return true;
    const [first] = changed;
    const label =
        changed.length > 1
            ? s.termsAdded(changed.length)
            : known.has(first.source)
              ? s.termChanged(first.source)
              : s.termAdded(first.source);
    return step(label, [
        ...changed.filter(({ source }) => !known.has(source)),
        ...now.map((term) => last.get(term.source) ?? term),
    ]);
}

/** 改成表里另一个词时，那一条由这一条取代 */
export function changeTerm(was: Term, now: Term): Promise<boolean> {
    return step(
        s.termChanged(was.source),
        (terms() ?? [])
            .filter(
                ({ source }) => source === was.source || source !== now.source,
            )
            .map((term) => (term.source === was.source ? now : term)),
    );
}

export function removeTerm({ source }: Term): Promise<boolean> {
    return step(
        s.termRemoved(source),
        (terms() ?? []).filter((term) => term.source !== source),
    );
}

/** 原文与译法之间可以是制表符、箭头、等号或冒号；冒号后面要有空格，免得拆开网址 */
const BETWEEN = /\t|→|->|=>|=|：|:\s/;
const bare = (text: string) => text.trim().replace(/^(["'])(.*)\1$/, "$2");

/** 粘贴进来的文字，一行一条；空行与 # 开头的不算 */
export function parseTerms(text: string): Term[] {
    return text
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line && !line.startsWith("#"))
        .map((line) => {
            const cut = BETWEEN.exec(line);
            return {
                source: bare(cut ? line.slice(0, cut.index) : line),
                target: cut ? bare(line.slice(cut.index + cut[0].length)) : "",
            };
        })
        .filter(({ source }) => source);
}
