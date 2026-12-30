/**
 * arXiv 编号：认出各种写法、判断是不是同一篇、从文字里找编号，全站都用这一份。
 *
 *  - parseArxivId    一整段输入就是一个编号或链接，查得严，认不出返回 null
 *  - canonArxivKey   比对用的键，只去掉前缀、版本号和旧式分类，不查对错
 *  - arxivVersion    写明的是第几版
 *  - findArxivIds    用户贴进来的文字，裸编号也算
 *  - findArxivMatches 论文正文，只认写明是 arXiv 的，免得把表格里的小数当成编号
 */

// 前缀可以一层套一层（`arXiv:10.48550/arXiv.…`），循环着剥到不再变化为止
const PREFIX_RXS_LOOSE: readonly RegExp[] = [
    /^(?:https?:\/\/)?[\w.-]*arxiv\.org\/(?:abs|pdf|src|e-print|html|format)\/+/i,
    /^(?:https?:\/\/)?(?:[\w.-]+\.)?hjfy\.top\/arxiv\/+/i,
    /^https?:\/\/(?:dx\.|www\.)?doi\.org\//i,
    /^doi:\s*/i,
    /^10\.48550\/arxiv\./i,
    /^oai\s*:\s*arxiv\.org\s*:\s*/i,
    /^arxiv\s*[:.]\s*/i,
];
const PREFIX_RXS_STRICT: readonly RegExp[] = [
    /^(?:https?:\/\/)?(?:[\w.-]+\.)?arxiv\.org\/(?:abs|pdf|src|e-print|html|format)\/+/i,
    /^(?:https?:\/\/)?(?:[\w.-]+\.)?(?:ar5iv|alphaxiv)\.org\/(?:abs|pdf|html|overview)\/+/i,
    /^(?:https?:\/\/)?(?:[\w.-]+\.)?(?:huggingface\.co\/papers|hjfy\.top\/arxiv)\/+/i,
    /^https?:\/\/(?:dx\.|www\.)?doi\.org\//i,
    /^doi:\s*/i,
    /^10\.48550\/ar[Xx]iv\./,
    /^oai\s*:\s*arxiv\.org\s*:\s*/i,
    /^arxiv\s*[:.]\s*/i,
];

// 编号后面可能跟着的东西，严格与宽松两种口径都剥
const TAILNOTE_RX = /\s*\[[^\]]{1,20}\]\s*$/; // [cs.CL] 引用尾注
const EXT_RX = /\.(?:pdf|ps|eps|dvi|gz|tgz|tar\.gz)$/i; // 下载来的扩展名，x.tar.gz 要剥两层
const VER_RX = /^(.+?)[vV](\d{1,3})$/; // 版本号 vN；四位以上和光一个 v 不算
// 旧式编号里的细分类不影响指的是哪一篇：math.GT/0309136 就是 math/0309136
const CLASS_RX = /^([-a-zA-Z]+)(?:\.[A-Za-z][A-Za-z-]*)?\/(\d{7})$/;

export interface CanonStrip {
    /** 去掉版本号与细分类之后的编号；旧式编号的分类小写，其余保留原样 */
    base: string;
    /** 写明的版本号；没写为 null。v03 和 V3 都是 3 */
    ver: number | null;
}

/**
 * 剥掉前缀、尾巴和版本号，只管写法，不管编号合不合理。
 * strict 用于用户输入：域名要对得上，首尾的斜杠一起去掉；缺省用于比对已有的编号。
 */
export function canonStrip(raw: string, strict = false): CanonStrip {
    // 存成文件名时 `/` 写作 `--`；合法编号里不会出现两个连字符，可以放心换回来
    let s = raw.trim().replace(/--/g, "/");
    const pfx = strict ? PREFIX_RXS_STRICT : PREFIX_RXS_LOOSE;
    for (;;) {
        const prev = s;
        for (const rx of pfx) s = s.replace(rx, "");
        if (s === prev) break;
    }
    s = s.replace(/[?#].*$/, "");
    s = strict ? s.trim().replace(/^\/+|\/+$/g, "") : s.replace(/[\s/]+$/, "");
    s = s.replace(TAILNOTE_RX, "");
    for (;;) {
        const t = s.replace(EXT_RX, "");
        if (t === s) break;
        s = t;
    }
    let ver: number | null = null;
    const vm = VER_RX.exec(s);
    if (vm) {
        ver = Number(vm[2]);
        s = vm[1];
    }
    const cm = CLASS_RX.exec(s);
    if (cm) s = `${cm[1].toLowerCase()}/${cm[2]}`;
    return { base: s, ver };
}

/** 算过的匹配键。论文库每变一次就要把每篇的编号比一遍，同一个编号不必反复拆 */
const keys = new Map<string, string>();

/**
 * 比对用的键：库里存的编号有的带细分类、有的大小写不同，两边都过一遍再比。
 * 认不出的输入只会匹配不上，不抛错。
 */
export function canonArxivKey(raw: string | null | undefined): string {
    if (raw == null) return "";
    let key = keys.get(raw);
    if (key === undefined) {
        key = canonStrip(raw).base.toLowerCase();
        keys.set(raw, key);
    }
    return key;
}

/** 两种写法指的是不是同一篇；版本不同也算同一篇，空的与谁都不同 */
export function isSameArxiv(
    a: string | null | undefined,
    b: string | null | undefined,
): boolean {
    const key = canonArxivKey(a);
    return key !== "" && key === canonArxivKey(b);
}

/** 写明的版本号，没写为 0；没写的译的是当时最新的一版 */
export const arxivVersion = (raw: string | null | undefined): number =>
    canonStrip(raw ?? "").ver ?? 0;

const ID_NEW_RX = /^(\d{2})(\d{2})\.(\d{4,5})$/;
const ID_OLD_RX = /^([a-z-]+)\/(\d{2})(\d{2})\d{3}$/;

/** 旧式编号只有这些分类。不核对的话，正文里的 ratio/0102003 也会被当成论文 */
const OLD_ARCHIVES = new Set([
    "acc-phys",
    "adap-org",
    "alg-geom",
    "ao-sci",
    "astro-ph",
    "atom-ph",
    "bayes-an",
    "chao-dyn",
    "chem-ph",
    "cmp-lg",
    "comp-gas",
    "cond-mat",
    "cs",
    "dg-ga",
    "funct-an",
    "gr-qc",
    "hep-ex",
    "hep-lat",
    "hep-ph",
    "hep-th",
    "math",
    "math-ph",
    "mtrl-th",
    "nlin",
    "nucl-ex",
    "nucl-th",
    "patt-sol",
    "physics",
    "plasm-ph",
    "q-alg",
    "q-bio",
    "q-fin",
    "quant-ph",
    "solv-int",
    "stat",
    "supr-con",
]);

/**
 * 用户输入 → 规范的 arXiv 编号（`base` 或 `basevN`）；认不出时为 null。
 * 年月也要对得上：新式编号从 2007 年 4 月到本月，旧式从 1991 年 7 月到 2007 年 3 月。
 * 新式编号的序号原来是四位，2015 年起是五位，因此还没打完的编号不会被当成另一篇。
 */
export function parseArxivId(raw: string): string | null {
    const { base, ver } = canonStrip(raw, true);
    if (ver !== null && ver < 1) return null;
    const now = new Date();
    const thisMonth = (now.getFullYear() % 100) * 100 + (now.getMonth() + 1);
    const fresh = ID_NEW_RX.exec(base);
    const old = fresh ? null : ID_OLD_RX.exec(base);
    if (!fresh && !old) return null;
    if (old && !OLD_ARCHIVES.has(old[1]!)) return null;
    const month = Number(fresh ? fresh[2] : old![3]);
    const yymm = Number(fresh ? fresh[1] : old![2]) * 100 + month;
    if (month < 1 || month > 12) return null;
    if (fresh ? yymm < 704 || yymm > thisMonth : yymm > 703 && yymm < 9107)
        return null;
    if (fresh && fresh[3]!.length !== (yymm < 1501 ? 4 : 5)) return null;
    return ver === null ? base : `${base}v${ver}`;
}

/** 链接与编号两侧常见的分隔：空白、中英文标点、括号与引号 */
const BETWEEN = /[\s,;，；、。()（）<>《》「」“”"']+|\]\(|[[\]]/;

/**
 * 用户贴进来的一段文字里提到的全部编号，按出现的先后；同一篇只算一次。
 * 贴进来的多半就是编号，所以没写 arXiv 的裸编号也认；论文正文用 findArxivMatches。
 */
export function findArxivIds(text: string): string[] {
    const found = new Map<string, string>();
    for (const part of text.split(BETWEEN)) {
        const id = parseArxivId(part.replace(/[.:]+$/, ""));
        if (id) found.set(id.replace(/v\d+$/, ""), id);
    }
    return [...found.values()];
}

/** 正文里的一处编号：在原文中的起止位置，和规范之后的编号 */
export interface ArxivMatch {
    start: number;
    end: number;
    id: string;
}

const HREF_RX =
    /^(?:https?:\/\/(?:[\w.-]+\.)?(?:(?:arxiv|ar5iv|alphaxiv)\.org\/|doi\.org\/10\.48550\/arxiv\.|hjfy\.top\/arxiv\/|huggingface\.co\/papers\/)|arxiv:|oai:arxiv\.org:)/i;

/** 链接是不是指向 arXiv 或它的镜像；只看地址开头，编号对不对由 parseArxivId 判断 */
export function isArxivHref(href: string | null | undefined): boolean {
    return !!href && HREF_RX.test(href.trim());
}

// 没有这些字样的文字不可能写着编号，正文逐段扫描时先用它挡掉绝大多数
const HINT_RX =
    /arxiv|ar5iv|alphaxiv|hjfy\.top|huggingface\.co\/papers|10\.48550|\/\d{7}/i;

/** 编号到这些字符为止 */
const STOP = `\\s)"'”’\\[\\]>},;。，；：！？、（）【】《》「」『』`;
/** 句末标点会粘在编号后面，要还给正文 */
const TRAILING_RX = /[.,;:!?。，；：！？、）》」』】]+$/;
/** 整段选中时两头带进来的括号、引号和标点 */
const EDGES_RX =
    /^[\s("'“‘\[<{《「『（【]+|[\s)"'”’\]>},.;:!?。，；：！？、）》」』】]+$/g;

const IN_TEXT_RXS: readonly RegExp[] = [
    // 链接，协议可以省略；前面紧跟字母、数字或 @ 的是别的域名的一部分
    new RegExp(
        `(?<![A-Za-z0-9+./:@])(?:https?:\\/\\/)?(?:[\\w.-]+\\.)?(?:arxiv\\.org\\/(?:abs|pdf|src|e-print|html|format)|(?:ar5iv|alphaxiv)\\.org\\/(?:abs|pdf|html|overview)|huggingface\\.co\\/papers|hjfy\\.top\\/arxiv)\\/[^${STOP}]+`,
        "gi",
    ),
    // DOI、OAI 与 `arXiv:` 前缀
    new RegExp(
        `(?:(?<![A-Za-z0-9+.-])(?:https?:\\/\\/(?:dx\\.|www\\.)?doi\\.org\\/|doi:\\s*)?10\\.48550\\/ar[Xx]iv\\.|(?<![A-Za-z0-9+./:@])(?:oai\\s*:\\s*arxiv\\.org\\s*:\\s*|arxiv\\s*(?::|\\.(?!org\\b))\\s*))[^${STOP}]+`,
        "gi",
    ),
    // 旧式编号自带分类，不写 arXiv 也不会认错
    /(?<![A-Za-z0-9./-])[a-zA-Z-]+(?:\.[A-Za-z][A-Za-z-]*)?\/\d{7}(?:[vV]\d{1,3})?(?:\.pdf)?(?![A-Za-z0-9_/-]|\.[A-Za-z0-9])/g,
];

/**
 * 论文正文里全部的 arXiv 编号，按位置排好，重叠的只留最长的那一处。
 * 没写 arXiv 的 `2401.12345` 不算：正文里它更可能是表格里的数或者版本号。
 */
export function findArxivMatches(
    text: string | null | undefined,
): ArxivMatch[] {
    if (!text || !HINT_RX.test(text)) return [];
    const hits: ArxivMatch[] = [];
    for (const rx of IN_TEXT_RXS)
        for (const m of text.matchAll(rx)) {
            const found = m[0].replace(TRAILING_RX, "");
            const id = parseArxivId(found);
            if (id)
                hits.push({ start: m.index, end: m.index + found.length, id });
        }
    hits.sort((a, b) => a.start - b.start || b.end - a.end);
    const out: ArxivMatch[] = [];
    for (const hit of hits)
        if (!out.length || hit.start >= out[out.length - 1]!.end) out.push(hit);
    return out;
}

/** 选中的文字超过这个长度就不再是“一条编号”，而是一段话 */
const SELECTION_MAX = 240;

/**
 * 选中的文字或一条参考文献里的第一个编号。整段就是编号时裸编号也认，
 * 夹在句子里时与 findArxivMatches 一样要写明是 arXiv。
 */
export function extractArxivId(
    text: string | null | undefined,
    opts?: { maxLen?: number },
): string | null {
    const trimmed = text?.trim();
    if (!trimmed || trimmed.length > (opts?.maxLen ?? SELECTION_MAX))
        return null;
    const whole = parseArxivId(trimmed);
    if (whole) return whole;
    const bare = trimmed.replace(EDGES_RX, "");
    if (bare !== trimmed && !/\s/.test(bare)) {
        const id = parseArxivId(bare);
        if (id) return id;
    }
    return findArxivMatches(trimmed)[0]?.id ?? null;
}
