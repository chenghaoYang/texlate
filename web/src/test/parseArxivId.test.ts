// @vitest-environment jsdom
// arXiv 编号的各种写法：
//   认得的：编号本身、arXiv 与各家镜像的链接、DOI、OAI、存成文件名的写法；
//   不认的：别的网站、寄生在 arXiv 名字上的域名、多出来的路径、半截编号；
//   年月也要对得上：新式 0704 到本月，旧式 9107 到 0703；
//   用户贴进来的文字与论文正文是两种口径：前者认裸编号，后者不认。

import { describe, expect, it } from "vitest";
import {
    extractArxivId,
    findArxivIds,
    findArxivMatches,
    isArxivHref,
    isSameArxiv,
    parseArxivId,
} from "../arxivId";

const ACCEPT: [string, string][] = [
    // 编号、arXiv 与镜像的链接、DOI
    ["https://arxiv.org/abs/2301.12345", "2301.12345"],
    ["https://arxiv.org/abs/2301.12345v2", "2301.12345v2"],
    ["http://arxiv.org/abs/2301.12345", "2301.12345"],
    ["https://www.arxiv.org/abs/2301.12345", "2301.12345"],
    ["arxiv.org/abs/2301.12345", "2301.12345"],
    ["HTTPS://ARXIV.ORG/ABS/2301.12345", "2301.12345"],
    ["https://arxiv.org/pdf/2301.12345.pdf", "2301.12345"],
    ["https://arxiv.org/pdf/2301.12345v2.pdf#page=3", "2301.12345v2"],
    ["https://arxiv.org/abs/2301.12345?context=cs.LG", "2301.12345"],
    ["https://arxiv.org/html/2301.12345v2", "2301.12345v2"],
    ["https://export.arxiv.org/abs/2301.12345", "2301.12345"],
    ["2301.12345", "2301.12345"],
    ["2301.12345v2", "2301.12345v2"],
    ["arXiv:2301.12345", "2301.12345"],
    ["cond-mat.mes-hall/0501234", "cond-mat/0501234"],
    ["https://ar5iv.labs.arxiv.org/html/2301.12345", "2301.12345"],
    ["https://ar5iv.org/abs/2301.12345", "2301.12345"],
    ["https://www.alphaxiv.org/abs/2301.12345", "2301.12345"],
    ["https://alphaxiv.org/pdf/2301.12345v2", "2301.12345v2"],
    ["https://www.alphaxiv.org/overview/2301.12345", "2301.12345"],
    ["https://huggingface.co/papers/2301.12345", "2301.12345"],
    ["huggingface.co/papers/2301.12345", "2301.12345"],
    ["alphaxiv.org/overview/2301.12345v2", "2301.12345v2"],
    ["https://hjfy.top/arxiv/2301.12345", "2301.12345"],
    ["hjfy.top/arxiv/2301.12345", "2301.12345"],
    ["https://doi.org/10.48550/arXiv.2301.12345", "2301.12345"],
    ["doi:10.48550/arXiv.2301.12345", "2301.12345"],
    ["10.48550/arXiv.2301.12345", "2301.12345"],
    ["https://dx.doi.org/10.48550/arXiv.2301.12345", "2301.12345"],
    ["hep-th/9901001", "hep-th/9901001"],
    ["https://arxiv.org/pdf/hep-th/9901001v3", "hep-th/9901001v3"],
    ["arXiv:math.GT/0309136", "math/0309136"],
    ["https://doi.org/10.48550/arXiv.hep-th/9901001", "hep-th/9901001"],
    // 旧式编号的细分类、存成文件名的写法、尾注与扩展名
    ["physics.atom-ph/9801001", "physics/9801001"],
    ["math.GT/0309136", "math/0309136"],
    ["Hep-Th/9901001", "hep-th/9901001"],
    ["10.48550/arXiv.2301.00001", "2301.00001"],
    ["arXiv.2301.00001", "2301.00001"],
    ["arXiv:2301.00001 [cs.CL]", "2301.00001"],
    ["oai:arXiv.org:math.GT/0309136", "math/0309136"],
    ["hep-th--9901001", "hep-th/9901001"],
    ["2301.00001.tar.gz", "2301.00001"],
    ["astro-ph/0001001", "astro-ph/0001001"],
    ["cs/0501001", "cs/0501001"],
    // 多打了空格、斜杠、扩展名，或者大小写不对
    ["2301.12345.pdf", "2301.12345"],
    ["2301.12345v2.pdf", "2301.12345v2"],
    ["arXiv:2301.12345.pdf", "2301.12345"],
    ["hep-th/9901001.pdf", "hep-th/9901001"],
    ["2301.12345/", "2301.12345"],
    ["/2301.12345", "2301.12345"],
    ["  2301.12345  ", "2301.12345"],
    ["arXiv : 2301.12345", "2301.12345"],
    ["ARXIV:2301.12345", "2301.12345"],
    ["https://arxiv.org/abs/2301.12345?x=?y#z", "2301.12345"],
    ["https://arxiv.org/pdf/2301.12345.PDF", "2301.12345"],
    ["doi:10.48550/arXiv.2301.12345v2", "2301.12345v2"],
    ["https://doi.org/10.48550/arXiv.2301.12345/", "2301.12345"],
    ["https://www.doi.org/10.48550/arXiv.2301.12345", "2301.12345"],
    ["10.48550/arXiv.cs.AI/0001001", "cs/0001001"],
    ["https://arxiv.org/abs/astro-ph/0001001", "astro-ph/0001001"],
    ["https://arxiv.org/abs/cond-mat.mes-hall/0501234", "cond-mat/0501234"],
    ["https://arxiv.org/abs/math.GT/0309136", "math/0309136"],
    ["math.GT/0309136v2", "math/0309136v2"],
    ["2301.12345v03", "2301.12345v3"],
    ["2301.12345V2", "2301.12345v2"],
    ["https://arxiv.org/e-print/hep-th/9901001", "hep-th/9901001"],
    ["https://arxiv.org/src/2301.12345", "2301.12345"],
    ["https://arxiv.org/abs/hep-th--9901001", "hep-th/9901001"],
    ["2501.14787", "2501.14787"],
    ["2501.14787v2", "2501.14787v2"],
    ["arXiv:2501.14787", "2501.14787"],
    ["arxiv: hep-th/9901001", "hep-th/9901001"],
    ["hep-th/9901001v3", "hep-th/9901001v3"],
    ["math.AG/0601001", "math/0601001"],
    ["https://arxiv.org/abs/2501.14787", "2501.14787"],
    ["https://arxiv.org/pdf/2501.14787.pdf", "2501.14787"],
    ["https://arxiv.org/html/2501.14787v1", "2501.14787v1"],
    ["https://arxiv.org/format/2501.14787", "2501.14787"],
    ["arxiv.org/abs/2501.14787?utm_source=x#y", "2501.14787"],
    ["https://arxiv.org/abs/2501.14787/", "2501.14787"],
];

const REJECT: string[] = [
    "https://doi.org/10.1145/3442188.3445922", // 非 arXiv DOI
    "https://arxiv.org/abs/2301.12345v0", // 版本从 v1 开始
    "http://xxx.lanl.gov/abs/hep-th/9901001", // 早已停用的镜像
    "ftp://arxiv.org/abs/2301.12345",
    "javascript://arxiv.org/abs/2301.12345",
    "https://lanl.gov/abs/2301.12345",
    "https://www.lanl.gov/abs/2301.12345",
    "https://arxiv.org:8080/abs/2301.12345", // 端口
    "https://arxiv.org/abs/2301.12345/extra", // 多路径段
    "https://arxiv.org/list/2301.12345", // 列表页，不是论文
    "https://huggingface.co/2301.12345", // 不在 papers 下面
    "https://arxiv.org/abs/", // 没有编号
    "https://arxiv.org/",
    "2301.12345v9999", // 4 位版本
    "2301.12345v2junk",
    "https://arxiv.org/abs/2301.12345v", // 只有 v 没有数字
    "doi : 10.48550/arXiv.2301.12345", // 冒号前空格
    "",
    "   ",
    "arxiv.org", // 只有域名
    "https://arxiv.org//abs//2301.12345", // 双斜杠
    "https://arxiv.org./abs/2301.12345", // 域名末尾多一点
    "https://arxiv.org.evil.com/abs/2301.12345", // 冒充的域名
    "https://notarxiv.org/abs/2301.12345",
    "https://arxiv.org@evil.com/abs/2301.12345", // @ 前面是用户名，实际去的是 evil.com
    "2301.00001/../2301.00002", // 往上一级的路径
    "1999hep.th....1001X", // ADS 的文献号
    "arXiv preprint 2301.12345", // 一句话，不是编号
    "２３０１.１２３４５", // 全角数字
    "2301.00001.bak-mock", // 未知尾巴
    "math.GT.BT/0309136", // 两层细分类
    "https://example.com/2501.14787",
    "https://arxiv.org/abs/2501.147", // 编号还没打完
    "2501.1478",
    "0704.00012", // 2015 年之前的序号是四位
    "12345678",
    "not-an-id",
];

describe("认得的写法", () => {
    for (const [input, want] of ACCEPT) {
        it(`${input} → ${want}`, () => {
            expect(parseArxivId(input)).toBe(want);
        });
    }
});

describe("不认的写法", () => {
    for (const input of REJECT) {
        it(`${JSON.stringify(input)} → null`, () => {
            expect(parseArxivId(input)).toBeNull();
        });
    }

    it("年月对不上的不认：没有这个月、还没到、两种编号之间的空当", () => {
        expect(parseArxivId("1234.5678")).toBeNull(); // 34 月
        expect(parseArxivId("0000.0000")).toBeNull(); // 0 月
        expect(parseArxivId("9912.3456")).toBeNull(); // 2099 年 12 月
        expect(parseArxivId("0703.9999")).toBeNull(); // 新式从 2007 年 4 月开始
        expect(parseArxivId("0704.0001")).toBe("0704.0001");
        expect(parseArxivId("hep-th/0704001")).toBeNull(); // 旧式到 2007 年 3 月为止
        expect(parseArxivId("hep-th/9107001")).toBe("hep-th/9107001"); // 旧式从 1991 年 7 月开始
        expect(parseArxivId("hep-th/9901001")).toBe("hep-th/9901001");
        expect(parseArxivId("hep-th/9913001")).toBeNull(); // 13 月
    });

    it("旧式编号的分类要是 arXiv 真有的", () => {
        expect(parseArxivId("ratio/0102003")).toBeNull();
        expect(parseArxivId("model/0501001")).toBeNull();
        expect(parseArxivId("cmp-lg/9405001")).toBe("cmp-lg/9405001");
    });
});

describe("是不是同一篇", () => {
    it("版本、前缀和旧式细分类不同都算同一篇，空的不算", () => {
        expect(isSameArxiv("2301.12345v2", "arXiv:2301.12345")).toBe(true);
        expect(
            isSameArxiv(
                "https://arxiv.org/abs/math.GT/0309136v3",
                "math--0309136",
            ),
        ).toBe(true);
        expect(isSameArxiv("2301.12345", "2301.12346")).toBe(false);
        expect(isSameArxiv("", "")).toBe(false);
        expect(isSameArxiv(null, undefined)).toBe(false);
    });
});

describe("选中的文字或一条参考文献里的编号", () => {
    it.each([
        ["2301.12345", "2301.12345"],
        ["2301.12345v03", "2301.12345v3"],
        ["(2301.12345).", "2301.12345"],
        ["arXiv:2301.12345 [cs.CL]", "2301.12345"],
        [
            "Vaswani et al. (2017). Attention. arXiv:1706.03762v7.",
            "1706.03762v7",
        ],
        [
            "See https://arxiv.org/abs/2301.12345?context=cs.LG#page=2.",
            "2301.12345",
        ],
        ["See https://arxiv.org/pdf/2301.12345.pdf for details", "2301.12345"],
        ["See https://arxiv.org/src/2301.12345", "2301.12345"],
        ["See https://arxiv.org/e-print/hep-th/9901001", "hep-th/9901001"],
        ["See https://arxiv.org/html/2301.12345v2", "2301.12345v2"],
        ["See https://arxiv.org/format/2301.12345", "2301.12345"],
        ["See ar5iv.org/abs/2301.12345", "2301.12345"],
        ["See https://ar5iv.labs.arxiv.org/html/2301.12345", "2301.12345"],
        ["See https://www.alphaxiv.org/pdf/2301.12345v2", "2301.12345v2"],
        ["See alphaxiv.org/overview/2301.12345.", "2301.12345"],
        ["See https://huggingface.co/papers/2301.12345.", "2301.12345"],
        ["See https://hjfy.top/arxiv/math.GT/0309136v2", "math/0309136v2"],
        ["See https://doi.org/10.48550/arXiv.2301.12345.", "2301.12345"],
        ["Ref 10.48550/arXiv.hep-th/9901001v2 here", "hep-th/9901001v2"],
        ["Proof in hep-th/9901001v3, Theorem 2.", "hep-th/9901001v3"],
        ["See math.GT/0309136.", "math/0309136"],
        ["参考https://arxiv.org/abs/2301.12345。", "2301.12345"],
        ["参考arXiv:2301.12345。", "2301.12345"],
        ["（arXiv:2301.12345）", "2301.12345"],
        ["（见 arXiv:2301.12345）", "2301.12345"],
        ["《arXiv:2301.12345》", "2301.12345"],
        ["「arXiv:2301.12345」", "2301.12345"],
        ["『arXiv:2301.12345』", "2301.12345"],
        [
            "Invalid https://arxiv.org/abs/9901.1234 then valid https://arxiv.org/abs/2301.12345",
            "2301.12345",
        ],
    ])("%s → %s", (input, want) => {
        expect(extractArxivId(input)).toBe(want);
    });

    it.each([
        "",
        "   ",
        "9901.1234",
        "arXiv:9901.1234",
        "https://arxiv.org/abs/9901.1234",
        "1234.5678",
        "The ratio was 2301.12345 in our experiment.",
        "We observed 1706.03762 and 1810.04805.",
        "arXiv preprint 2301.12345",
        "ftp://arxiv.org/abs/2301.12345",
        "javascript://arxiv.org/abs/2301.12345",
        "https://arxiv.org:8080/abs/2301.12345",
        "https://arxiv.org@evil.com/abs/2301.12345",
        "https://arxiv.org.evil.com/abs/2301.12345",
        "https://notarxiv.org/abs/2301.12345",
        "https://arxiv.org/abs/2301.12345/extra",
        "http://xxx.lanl.gov/abs/hep-th/9901001",
        "https://doi.org/10.1145/3442188.3445922",
        "hep-th/9901001.bak",
        `${"a".repeat(230)} arXiv:2301.12345`,
    ])("%s 里没有", (input) => {
        expect(extractArxivId(input)).toBeNull();
    });

    it("太长的选中文字不算一条编号；参考文献可以不限长度", () => {
        const longBib = `${"Author, ".repeat(35)}arXiv:2301.12345.`;
        expect(longBib.length).toBeGreaterThan(240);
        expect(extractArxivId(longBib)).toBeNull();
        expect(extractArxivId(longBib, { maxLen: Infinity })).toBe(
            "2301.12345",
        );
    });
});

describe("链接是不是指向 arXiv", () => {
    it.each([
        "https://arxiv.org/abs/2301.12345",
        "http://export.arxiv.org/pdf/2301.12345v2.pdf",
        "https://ar5iv.org/abs/2301.12345",
        "https://ar5iv.labs.arxiv.org/html/2301.12345",
        "https://www.alphaxiv.org/abs/2301.12345",
        "https://doi.org/10.48550/arXiv.2301.12345",
        "https://dx.doi.org/10.48550/arxiv.hep-th/9901001",
        "https://hjfy.top/arxiv/2301.12345",
        "https://huggingface.co/papers/2301.12345",
        "arxiv:2301.12345",
        "arXiv:math.GT/0309136",
        "oai:arXiv.org:math.GT/0309136",
        "  https://arxiv.org/abs/2301.12345  ",
    ])("%s 是", (href) => {
        expect(isArxivHref(href)).toBe(true);
    });

    it.each([
        "",
        "   ",
        "#cite.foo",
        "ftp://arxiv.org/abs/2301.12345",
        "javascript://arxiv.org/abs/2301.12345",
        "https://arxiv.org.evil.com/abs/2301.12345",
        "https://notarxiv.org/abs/2301.12345",
        "https://arxiv.org@evil.com/abs/2301.12345",
        "https://doi.org/10.1145/3442188.3445922",
        "https://example.com/arxiv.org/abs/2301.12345",
        "https://hjfy.top/other/2301.12345",
        "https://huggingface.co/datasets/2301.12345",
    ])("%s 不是", (href) => {
        expect(isArxivHref(href)).toBe(false);
    });
});

describe("论文正文里的编号", () => {
    it("按先后列出每一处，起止位置不带标点", () => {
        const text =
            "Compare arXiv:1706.03762v7, https://arxiv.org/abs/2301.12345, and hep-th/9901001.";
        const hits = findArxivMatches(text);
        expect(hits.map((h) => h.id)).toEqual([
            "1706.03762v7",
            "2301.12345",
            "hep-th/9901001",
        ]);
        expect(hits.map((h) => text.slice(h.start, h.end))).toEqual([
            "arXiv:1706.03762v7",
            "https://arxiv.org/abs/2301.12345",
            "hep-th/9901001",
        ]);
    });

    it("链接和前缀里面的旧式编号不再单独算一处", () => {
        const text =
            "See https://arxiv.org/abs/hep-th/9901001 and arXiv:math.GT/0309136v2.";
        const hits = findArxivMatches(text);
        expect(hits.map((h) => h.id)).toEqual([
            "hep-th/9901001",
            "math/0309136v2",
        ]);
        expect(hits.map((h) => text.slice(h.start, h.end))).toEqual([
            "https://arxiv.org/abs/hep-th/9901001",
            "arXiv:math.GT/0309136v2",
        ]);
    });

    it("紧跟着的 [cs.CL] 不算编号的一部分", () => {
        const text =
            "Paper arXiv:2303.08774[cs.CL] and arXiv:2301.12345v2[stat.ML].";
        const hits = findArxivMatches(text);
        expect(hits.map((h) => h.id)).toEqual(["2303.08774", "2301.12345v2"]);
        expect(hits.map((h) => text.slice(h.start, h.end))).toEqual([
            "arXiv:2303.08774",
            "arXiv:2301.12345v2",
        ]);
    });

    it("没写 arXiv 的数字不算，它可能是小数或版本号", () => {
        expect(
            findArxivMatches("Metrics: 2401.12345, 1706.03762, v1.2301"),
        ).toEqual([]);
        expect(findArxivMatches("Plain paragraph without hints.")).toEqual([]);
    });

    it("旧式编号单独出现也认，长路径、年月不对和不存在的分类不认", () => {
        expect(findArxivMatches("Ref: cond-mat.mes-hall/0501234.")).toEqual([
            { start: 5, end: 30, id: "cond-mat/0501234" },
        ]);
        expect(
            findArxivMatches(
                "hep-th/0704001 foo/bar/9901001 ratio/0102003 model/0501001",
            ),
        ).toEqual([]);
    });

    it("中文括号、书名号、引号和顿号紧贴着也分得开", () => {
        const cases: Array<[string, string[]]> = [
            ["（见 arXiv:2301.12345）", ["2301.12345"]],
            [
                "参考 arXiv:2301.12345、arXiv:2302.12345",
                ["2301.12345", "2302.12345"],
            ],
            ["《arXiv:2301.12345》", ["2301.12345"]],
            [
                "「arXiv:2301.12345」『arXiv:2302.12345』",
                ["2301.12345", "2302.12345"],
            ],
            [
                "（https://arxiv.org/abs/2301.12345、https://arxiv.org/abs/2302.12345）",
                ["2301.12345", "2302.12345"],
            ],
            ["arXiv:2301.12345（注）", ["2301.12345"]],
        ];
        for (const [text, want] of cases) {
            expect(findArxivMatches(text).map((h) => h.id)).toEqual(want);
        }
    });
});

describe("用户贴进来的文字里的编号", () => {
    it("一次贴进来的几个链接都认得出，同一篇只算一次", () => {
        expect(
            findArxivIds(
                "https://arxiv.org/abs/2501.14787\nhttps://arxiv.org/pdf/2412.19437v2，arXiv:2501.14787v1",
            ),
        ).toEqual(["2501.14787v1", "2412.19437v2"]);
    });

    it("夹在中英文句子、括号和 Markdown 链接里也认得出", () => {
        expect(
            findArxivIds(
                "先看这篇（https://arxiv.org/abs/2301.12345）。Then [DeepSeek-V3](https://arxiv.org/abs/2412.19437).",
            ),
        ).toEqual(["2301.12345", "2412.19437"]);
    });

    it("没有编号的文字与别处的网址返回空", () => {
        expect(findArxivIds("Attention Is All You Need")).toEqual([]);
        expect(findArxivIds("https://example.com/2501.14787")).toEqual([]);
    });
});
