// 论文的 BibTeX 引用。各项与 arXiv 网页上给出的相同，年份用首次投稿的那一年；题目里不该
// 变成小写的词另外护住；名字照谷歌学术的习惯取，与从别处导出的同一篇对得上。

import type { ArxivPaper } from "../api/client";
import { canonArxivKey } from "../arxivId";
import { putText } from "../blocks/capture";
import { toast } from "../stores/toastStore";
import { plainMath } from "../text/plainMath";
import { lookUp } from "./record";
import { s } from "./strings";

/** 引用里少不了作者，因此只有查到作者的才算数 */
type Known = ArxivPaper & { authors: string[] };

const LETTERS: Record<string, string> = {
    ß: "ss",
    æ: "ae",
    œ: "oe",
    ø: "o",
    ł: "l",
    đ: "d",
    ı: "i",
};
const ascii = (text: string): string =>
    text
        .toLowerCase()
        .replace(/[ßæœøłđı]/g, (letter) => LETTERS[letter])
        .normalize("NFD")
        .replace(/[^a-z0-9]/g, "");

/** 题目开头的这些词不用来取名 */
const SMALL =
    /^(?:an?|the|on|of|in|at|by|for|to|from|with|and|as|is|are|do|does|can|how|what|when|why)$/;

/** 第一作者的姓、年份和题目的第一个实词，如 vaswani2017attention */
function nameOf({ authors, published = "", title }: Known): string {
    const word = plainMath(title)
        .split(/[^\p{L}\p{N}]+/u)
        .map(ascii)
        .find((each) => each && !SMALL.test(each));
    const surname = ascii(authors[0].split(/\s+/).at(-1)!);
    return surname + published.slice(0, 4) + (word ?? "");
}

/** 不止一个词的团队名，不护住会被当成有名有姓的人，缩写成 Q. Team */
const TEAM =
    /\s(?:Team|Group|Lab|Labs|AI|Collaboration|Consortium|Community|Project)$/;
const authorOf = (name: string): string =>
    TEAM.test(name) ? `{${name}}` : name;

/** 缩写、型号和里面有大写字母的名字 */
const PROPER = /\p{L}.*\p{Lu}|\p{Lu}.*\p{N}|\p{N}.*\p{Lu}|^[B-Z]$/u;
/** 排版时题目多半会变成小写，这些词和公式要护住 */
const guarded = (title: string): string =>
    title
        .split(/(\$[^$]+\$)/)
        .map((part, index) =>
            index % 2
                ? `{${part}}`
                : part
                      .replace(/(?<!\\)[&%#_]/g, "\\$&")
                      .replace(/\\\p{L}+|[\p{L}\p{N}]+/gu, (word) =>
                          word[0] !== "\\" && PROPER.test(word)
                              ? `{${word}}`
                              : word,
                      ),
        )
        .join("");

function entryOf(paper: Known, name: string): string {
    const id = canonArxivKey(paper.arxiv_id);
    const fields = [
        ["title", guarded(paper.title)],
        ["author", paper.authors.map(authorOf).join(" and ")],
        ["year", paper.published?.slice(0, 4)],
        ["eprint", id],
        ["archivePrefix", "arXiv"],
        ["primaryClass", paper.category],
        ["url", `https://arxiv.org/abs/${id}`],
    ].filter(([, value]) => value);
    const lines = fields.map(([key, value]) => `  ${key} = {${value}}`);
    return `@misc{${name},\n${lines.join(",\n")}\n}\n`;
}

export function bibtexOf(papers: readonly Known[]): string {
    const taken = new Map<string, number>();
    return papers
        .map((paper) => {
            const name = nameOf(paper);
            const nth = taken.get(name) ?? 0;
            taken.set(name, nth + 1);
            // 同名的从第二篇起加上 b、c
            return entryOf(
                paper,
                nth ? name + String.fromCharCode(97 + nth) : name,
            );
        })
        .join("\n");
}

/** 等了这么久还没有回答，才说明在等什么，毫秒 */
const PATIENCE = 1000;

/** 复制这几篇的引用。本机没有记过作者和年份的，要去问 arXiv */
export async function copyCitations(ids: readonly string[]): Promise<void> {
    let stopped = false;
    let note = 0;
    const waiting = window.setTimeout(() => {
        note = toast.push({
            kind: "wait",
            text: s.citing,
            ttl: Infinity,
            action: { label: s.stopCiting, onClick: () => (stopped = true) },
        });
    }, PATIENCE);
    const found = Promise.all(ids.map(lookUp)).then((papers) =>
        papers.filter((paper): paper is Known => !!paper?.authors?.length),
    );
    const text = found.then((papers) => {
        // 一篇都没有时，不去动剪贴板里原来的内容
        if (stopped || !papers.length) throw new Error("nothing to copy");
        return bibtexOf(papers);
    });
    const written = putText(text).then(
        () => true,
        () => false,
    );
    const { length } = await found;
    const done = await written;
    window.clearTimeout(waiting);
    if (stopped) return;
    toast.dismiss(note);
    if (done) toast.ok(s.cited(length, ids.length - length));
    else toast.err(length ? s.copyFailed : s.citeMissing);
}
