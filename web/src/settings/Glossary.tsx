// Glossary —— 术语表：第一行用来添加，下面每一行直接改，像在表格里一样用上下键换行。

import { createMemo, createSignal, Index, onMount, Show } from "solid-js";
import Icon from "../components/Icon";
import { composing } from "../ui/keys";
import { holdPlace } from "../ui/place";
import { Find, Group } from "./form";
import { settingName } from "./items";
import { s } from "./strings";
import {
    addTerms,
    changeTerm,
    failure,
    loadTerms,
    parseTerms,
    removeTerm,
    terms,
    type Term,
} from "./terms";

/** 词不多时一眼就能找到，不必摆一个查找框 */
const FIND_FROM = 13;
/** 一次最多列这么多行，再多就靠查找 */
const SHOWN = 200;

function NewTerm() {
    const [source, setSource] = createSignal("");
    const [target, setTarget] = createSignal("");
    let first!: HTMLInputElement;
    let second!: HTMLInputElement;

    const fill = (term: Term) => {
        setSource(term.source);
        setTarget(term.target);
    };
    const add = async (e: SubmitEvent) => {
        e.preventDefault();
        const term = { source: source().trim(), target: target().trim() };
        if (!term.source) return first.focus();
        // 在左边按回车是去填右边，在右边按回车才是添加
        if (!term.target && document.activeElement === first)
            return second.focus();
        fill({ source: "", target: "" });
        first.focus();
        const kept = await addTerms([term]);
        if (!kept && !source() && !target()) fill(term);
    };
    /** 粘贴一行“原文 = 译法”就分别填好，粘贴许多行就一次加进来 */
    const paste = (e: ClipboardEvent) => {
        const list = parseTerms(e.clipboardData?.getData("text/plain") ?? "");
        const [term] = list;
        if (list.length < 2 && !term?.target) return;
        e.preventDefault();
        if (list.length > 1) return void addTerms(list);
        fill(term);
        second.focus();
    };
    return (
        <form class="set-term set-term-new" onSubmit={(e) => void add(e)}>
            <input
                ref={(el) => (first = el)}
                aria-label={s.source}
                placeholder={s.sourcePlaceholder}
                autocomplete="off"
                spellcheck={false}
                value={source()}
                onInput={(e) => setSource(e.currentTarget.value)}
                onPaste={paste}
            />
            <input
                ref={(el) => (second = el)}
                aria-label={s.target}
                placeholder={s.targetPlaceholder}
                autocomplete="off"
                spellcheck={false}
                value={target()}
                onInput={(e) => setTarget(e.currentTarget.value)}
            />
            <button type="submit" class="ui-pill" disabled={!source().trim()}>
                {s.addTerm}
            </button>
        </form>
    );
}

/** 离开输入框或按回车就存下，Esc 放弃这一格的改动；清空原文视为没有改 */
function Line(props: { term: Term }) {
    const commit = (field: keyof Term, input: HTMLInputElement) => {
        const text = input.value.trim();
        if (text === props.term[field] || (field === "source" && !text)) {
            input.value = props.term[field];
            return;
        }
        void changeTerm(props.term, { ...props.term, [field]: text });
    };
    const field = (name: keyof Term) => (
        <input
            data-field={name}
            aria-label={
                name === "source" ? s.source : s.targetOf(props.term.source)
            }
            placeholder={name === "target" ? s.keepOriginal : undefined}
            autocomplete="off"
            spellcheck={false}
            value={props.term[name]}
            onChange={(e) => commit(name, e.currentTarget)}
            onKeyDown={(e) => {
                if (e.key !== "Escape" || composing(e)) return;
                e.currentTarget.value = props.term[name];
                e.currentTarget.select();
            }}
        />
    );
    return (
        <li class="set-term">
            {field("source")}
            {field("target")}
            <button
                type="button"
                class="ui-icon"
                aria-label={s.removeTerm(props.term.source)}
                onClick={() => {
                    const goOn = holdPlace();
                    void removeTerm(props.term);
                    goOn();
                }}
            >
                <Icon name="close" size={12} weight="bold" />
            </button>
        </li>
    );
}

/** 上下键与回车到上一行或下一行的同一格 */
function walk(e: KeyboardEvent & { currentTarget: HTMLElement }): void {
    const cell = e.target;
    if (!(cell instanceof HTMLInputElement) || composing(e)) return;
    const step =
        e.key === "ArrowDown" || e.key === "Enter"
            ? 1
            : e.key === "ArrowUp"
              ? -1
              : 0;
    if (!step) return;
    e.preventDefault();
    const column = [
        ...e.currentTarget.querySelectorAll<HTMLInputElement>(
            `[data-field="${cell.dataset.field}"]`,
        ),
    ];
    const next = column[column.indexOf(cell) + step];
    if (next) {
        next.focus();
        next.select();
    } else if (e.key === "Enter") cell.blur();
}

export default function Glossary() {
    const [query, setQuery] = createSignal("");
    onMount(() => void loadTerms());
    const count = () => terms()?.length ?? 0;
    const found = createMemo(() => {
        const all = terms() ?? [];
        const wanted = query().trim().toLowerCase();
        return wanted
            ? all.filter(({ source, target }) =>
                  `${source}\n${target}`.toLowerCase().includes(wanted),
              )
            : all;
    });
    return (
        <Group
            title={settingName("glossary")}
            item="glossary"
            note={s.glossaryNote}
            aside={
                <Show when={count() >= FIND_FROM}>
                    <Find
                        label={s.findTerm}
                        value={query()}
                        onInput={setQuery}
                    />
                </Show>
            }
        >
            <Show when={failure()}>
                <p class="set-notice" role="alert">
                    <span>{failure()}</span>
                    <button
                        type="button"
                        class="ui-pill"
                        onClick={() => void loadTerms()}
                    >
                        {s.retry}
                    </button>
                </p>
            </Show>
            <Show when={terms()}>
                <div class="set-term set-term-head" aria-hidden="true">
                    <span>{s.source}</span>
                    <span>{s.target}</span>
                </div>
                <NewTerm />
                <ul class="set-terms" onKeyDown={walk}>
                    <Index each={found().slice(0, SHOWN)}>
                        {(term) => <Line term={term()} />}
                    </Index>
                </ul>
                <Show when={!found().length}>
                    <p class="set-none" role="status">
                        {count() ? s.termsNone : s.termsEmpty}
                    </p>
                </Show>
                <Show when={found().length > SHOWN}>
                    <p class="set-none">
                        {s.termsMore(found().length - SHOWN)}
                    </p>
                </Show>
            </Show>
        </Group>
    );
}
