// match —— 一段输入和一个名字对不对得上，对得多好。认原文、拼音全拼与首字母，
// 几个词可以分开打、不论次序。命中的字记下位置，供界面加粗。

import { searchText } from "../../library";
import { pinyin } from "./pinyin";

export interface Query {
    /** 去掉首尾空白、统一大小写与全半角之后的输入 */
    text: string;
    words: string[];
    /** 只有拉丁字母时才试拼音，这里去掉了空格与隔音符 */
    sound: string;
}

export interface Match {
    /** 3 完全相同，2 从头对上，1 对上中间 */
    level: 1 | 2 | 3;
    /** 0 到 1，同一档里比较用 */
    score: number;
    marks: number[];
}

/** 拼音再长就不是在打名字了 */
const LONGEST_SOUND = 24;

export function readQuery(raw: string): Query {
    const text = searchText(raw.normalize("NFKC")).trim();
    const sound = text.replace(/[\s'’]+/g, "");
    return {
        text,
        words: text.split(/\s+/).filter(Boolean),
        sound: /^[a-z]+$/.test(sound) ? sound.slice(0, LONGEST_SOUND) : "",
    };
}

const WORD = /[\p{Script=Latin}\p{N}]/u;
/** 一个词从这里开始：前面不是字母数字，或者这里是汉字 */
const starts = (text: string, at: number): boolean =>
    at === 0 || !WORD.test(text[at]!) || !WORD.test(text[at - 1]!);

/** 整理好、可以直接拿来比的名字 */
export interface Name {
    text: string;
    /** 每个词、每个字的读音各以哪个字母开头，26 位各代表一个字母 */
    heads: number;
}
const bitOf = (sound: string): number => 1 << (sound.charCodeAt(0) - 97);

const prepared = new Map<string, Name>();
/** 每个名字只整理一次：库里有上千篇时，每按一个键都要比上万个名字 */
export function prepare(name: string): Name {
    const known = prepared.get(name);
    if (known) return known;
    const text = searchText(name);
    let heads = 0;
    for (let at = 0; at < text.length; at++) {
        for (const reading of pinyin(text[at]!)) heads |= bitOf(reading);
        if (/[a-z]/.test(text[at]!) && starts(text, at))
            heads |= bitOf(text[at]!);
    }
    const made = { text, heads };
    prepared.set(name, made);
    return made;
}

const range = (from: number, length: number): number[] =>
    Array.from({ length }, (_, i) => from + i);

function literal(typed: string, text: string): Match | undefined {
    let at = text.indexOf(typed);
    if (at < 0) return undefined;
    // 同样的字出现多次时，词首的那一处更像要找的
    while (at > 0 && !starts(text, at)) {
        const next = text.indexOf(typed, at + 1);
        if (next < 0) break;
        at = next;
    }
    if (!starts(text, at)) at = text.indexOf(typed);
    const cover = typed.length / text.length;
    return {
        level: cover === 1 ? 3 : at === 0 ? 2 : 1,
        score:
            cover === 1
                ? 1
                : (at === 0 ? 0.8 : starts(text, at) ? 0.6 : 0.3) + 0.2 * cover,
        marks: range(at, typed.length),
    };
}

interface Reading {
    marks: number[];
    /** 对上的字母占这些字全部拼音的多少 */
    letters: number;
    whole: number;
}

/** 从 text[at] 起一个字一个字读下去：整个音节、声母，或正打到一半的最后一个音节 */
function readFrom(
    text: string,
    at: number,
    sound: string,
    done: number,
): Reading | undefined {
    if (done === sound.length) return { marks: [], letters: 0, whole: 0 };
    const char = text[at];
    if (char === undefined) return undefined;
    const readings = pinyin(char);
    if (!readings.length) {
        // 字与字之间的空格和标点不用打
        if (done > 0 && !WORD.test(char))
            return readFrom(text, at + 1, sound, done);
        if (char !== sound[done]) return undefined;
        const rest = readFrom(text, at + 1, sound, done + 1);
        return (
            rest && {
                marks: [at, ...rest.marks],
                letters: rest.letters + 1,
                whole: rest.whole + 1,
            }
        );
    }
    for (const reading of readings) {
        let same = 0;
        while (
            same < reading.length &&
            done + same < sound.length &&
            reading[same] === sound[done + same]
        )
            same++;
        if (!same) continue;
        const lengths = new Set<number>();
        if (same === reading.length || done + same === sound.length)
            lengths.add(same);
        if (same > 1 && /^[zcs]h/.test(reading)) lengths.add(2);
        lengths.add(1);
        for (const length of lengths) {
            const rest = readFrom(text, at + 1, sound, done + length);
            if (rest)
                return {
                    marks: [at, ...rest.marks],
                    letters: rest.letters + length,
                    whole: rest.whole + reading.length,
                };
        }
    }
    return undefined;
}

function spoken(sound: string, { text, heads }: Name): Match | undefined {
    if (!(heads & bitOf(sound))) return undefined;
    // 只打了一个字母时，只看名字的第一个字
    const last = sound.length > 1 ? text.length - 1 : 0;
    for (let at = 0; at <= last; at++) {
        if (!starts(text, at)) continue;
        const found = readFrom(text, at, sound, 0);
        if (!found) continue;
        const cover = found.marks.length / text.length;
        const exact = cover === 1;
        const full = found.letters / found.whole;
        return {
            level: exact ? 3 : at === 0 ? 2 : 1,
            score:
                (exact ? 0.95 : (at === 0 ? 0.7 : 0.5) + 0.2 * cover) *
                (0.6 + 0.4 * full),
            marks: found.marks,
        };
    }
    return undefined;
}

export function match(query: Query, name: Name): Match | undefined {
    if (!query.text) return undefined;
    const { text } = name;
    const whole = literal(query.text, text);
    if (whole) return whole;
    if (query.sound) {
        const heard = spoken(query.sound, name);
        if (heard) return heard;
    }
    if (query.words.length < 2) return undefined;
    const parts = query.words.map(
        (word) =>
            literal(word, text) ??
            (/^[a-z]{2,}$/.test(word) ? spoken(word, name) : undefined),
    );
    if (!parts.every((part) => part)) return undefined;
    return {
        level: 1,
        score:
            (0.8 * parts.reduce((sum, part) => sum + part!.score, 0)) /
            parts.length,
        marks: [...new Set(parts.flatMap((part) => part!.marks))].sort(
            (a, b) => a - b,
        ),
    };
}

/** 一行大约放得下这么宽的字，汉字算 2；右边还有分组名时也够 */
const ROOM = 56;
const wide = (char: string): number => (/[\u2e80-\uffef]/.test(char) ? 2 : 1);

/** 长标题里对上的字落在省略号后面时，从哪里开始显示才看得见它；通常是 0 */
export function firstShown(text: string, marks: number[]): number {
    if (!marks.length) return 0;
    let to = marks[0]!;
    while (marks.includes(to + 1)) to++;
    let used = 0;
    let from = to + 1;
    while (from > 0 && used + wide(text[from - 1]!) <= ROOM)
        used += wide(text[--from]!);
    if (!from) return 0;
    // 不从半个词开始
    const space = text.slice(from, marks[0]).search(/\s\S/);
    return space < 0 ? Math.min(from, marks[0]!) : from + space + 1;
}
