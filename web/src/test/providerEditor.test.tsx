// @vitest-environment jsdom
// 添加与编辑一个模型服务：打开后先填哪里、密钥怎样保留与清除、从服务拿清单、
// 试一个模型、改名与批量操作；没有存就关上时能接着改，没有存上时说出原因。

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
    localStorage.setItem("texlate-lang", "zh");
    return {
        getChannels: vi.fn(),
        putChannels: vi.fn(),
        setChannelRoute: vi.fn(),
        getChannelPresets: vi.fn(),
        probeChannel: vi.fn(),
        channelRuntime: vi.fn(),
    };
});
vi.mock("../api/client", async (importOriginal) => {
    const { clientModuleMock } = await import("./_taskkit");
    return clientModuleMock(importOriginal, mocks);
});

import {
    ApiError,
    type Channel,
    type ChannelRoute,
    type ProbeModelReport,
} from "../api/client";
import { toast } from "../stores/toastStore";
import { answer, entry, report, service, type Fake } from "./_channels";
import { all, button, choose, fill, lastToast, q, type } from "./_settingspage";
import {
    command,
    dialog,
    last,
    more,
    names,
    open,
    settle,
} from "./_translatemodels";
import { unmountLast } from "./helpers";

let fake: Fake;
const saved = (over: Partial<Channel> = {}) => service("p1", over);

/** 打开清单，再编辑其中第一个服务 */
async function edit(
    channel: Channel = saved(),
    route?: ChannelRoute,
    before?: Partial<Fake>,
): Promise<void> {
    fake = await open(mocks, [channel], route, before);
    await command(more(channel.name), "编辑…");
}
/** 清单里已经有一个，再添加一个别的 */
async function add(preset?: string, before?: Partial<Fake>): Promise<void> {
    fake = await open(mocks, [saved()], undefined, before);
    button("添加模型服务…").click();
    await settle();
    if (preset) choose(field<HTMLSelectElement>("服务商"), preset);
}

const field = <T extends HTMLElement = HTMLInputElement>(label: string): T =>
    dialog().querySelector<T>(`[aria-label="${label}"]`)!;
/** 点开的那个模型里的一项 */
const detail = <T extends HTMLElement = HTMLInputElement>(label: string): T =>
    q<T>(`.prov-details [aria-label="${label}"]`)!;
const press = async (name: string) => {
    button(name).click();
    await settle();
};
/** 编辑框里的模型一行一个 */
const rows = () =>
    all(".prov-model").map(
        (row) => row.querySelector(".prov-open span")!.textContent,
    );
const row = (i: number) => all(".prov-model")[i];
const tryRow = (i: number) =>
    row(i).querySelector<HTMLButtonElement>(".prov-model > .ui-pill")!;
const result = (i: number) => row(i).querySelector(".mod-last")?.textContent;
const listing = () => q(".prov-listing")!;
const listed = () => all(".prov-listing li > span").map((el) => el.textContent);
const foot = () => q(".tx-dialog-foot p")!;
const key = (el: Element, name: string) =>
    el.dispatchEvent(
        new KeyboardEvent("keydown", {
            key: name,
            bubbles: true,
            cancelable: true,
        }),
    );
/** 在 Mac 上按 Esc，浏览器给对话框发的就是这个事件 */
const escape = async () => {
    dialog().dispatchEvent(new Event("cancel", { cancelable: true }));
    await settle();
};

beforeEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe("打开以后先填哪里", () => {
    it("添加时停在还空着的那一项：知道地址的填密钥，不知道的填地址", async () => {
        fake = await open(mocks, []);
        for (const [name, wanted, hint] of [
            ["DeepSeek", "密钥", "粘贴密钥"],
            ["本机网关", "密钥", "粘贴密钥"],
            ["本机助手", "地址", "本机服务通常不用填"],
            ["其他", "地址", "粘贴密钥"],
        ]) {
            await press(name);
            expect(document.activeElement).toBe(field(wanted));
            expect(field("密钥").placeholder).toBe(hint);
            await press("取消");
        }
    });

    it("编辑时停在名称上；从「填写…」来的停在密钥上，从「选模型…」来的停在模型上", async () => {
        await edit();
        expect(document.activeElement).toBe(field("名称"));

        unmountLast();
        await open(mocks, [saved({ has_api_key: false })]);
        await press("填写…");
        expect(document.activeElement).toBe(field("密钥"));

        unmountLast();
        await open(mocks, [saved({ models: [] })]);
        await press("选模型…");
        expect(document.activeElement).toBe(button("从服务获取"));
    });

    it("改过并发或接口格式的，一打开就展开「更多」", async () => {
        const unfolded = () => q<HTMLDetailsElement>(".prov-more")!.open;
        await edit();
        expect(unfolded()).toBe(false);
        unmountLast();
        await edit(saved({ max_concurrency: 7 }));
        expect(unfolded()).toBe(true);
    });
});

describe("添加", () => {
    it("选好服务商、填上密钥就能存；之前一个能用的都没有，存下以后就用它", async () => {
        fake = await open(mocks, []);
        await press("DeepSeek");
        type(field("密钥"), "sk-typed");
        await press("存储");
        expect(q("dialog")).toBeNull();
        expect(fake.channels).toMatchObject([
            { name: "DeepSeek", preset: "deepseek", has_api_key: true },
        ]);
        expect(fake.route).toEqual({
            channel_id: fake.channels[0].id,
            model: "deepseek-chat",
        });
    });

    it("已经有能用的，新加的排在后面，不抢走选着的", async () => {
        await add("openai");
        await press("存储");
        expect(names()).toEqual(["自动选择", "DeepSeek Chat", "GPT-6 Mini"]);
        expect(fake.route.channel_id).toBe("auto");
    });

    it("还差地址，或两个模型同名时不能存，并说出是哪一样", async () => {
        await add();
        expect(foot().textContent).toBe("还差地址");
        expect(button("存储").disabled).toBe(true);

        type(field("地址"), "https://x.test/v1");
        for (const name of ["alpha", " alpha "]) {
            await press("手动添加");
            type(detail("名称"), name);
        }
        expect(foot().textContent).toBe("有两个模型都叫“alpha”");
        type(detail("名称"), "beta");
        expect(foot().textContent).toBe("");
        expect(button("存储").disabled).toBe(false);
    });
});

describe("密钥", () => {
    it("存着的看不到，只说存过；留空就沿用", async () => {
        await edit();
        expect(field("密钥").value).toBe("");
        expect(field("密钥").placeholder).toBe("已经存了一个，留空就继续用它");
        type(field("名称"), "备用");
        await press("存储");
        expect(fake.channels[0]).toMatchObject({
            name: "备用",
            has_api_key: true,
        });
    });

    it("换了地址又沿用存着的密钥时，先说清楚它会发给谁", async () => {
        await edit();
        const note = () => q(".prov-field small")?.textContent;
        expect(note()).toBeUndefined();
        type(field("地址"), "https://relay.test/v1");
        expect(note()).toBe(
            "存着的密钥会发给relay.test，不是那一家的就另填一个。",
        );
        type(field("密钥"), "sk-relay");
        expect(note()).toBeUndefined();
    });

    it("清除要存了以后才算数，存之前可以反悔", async () => {
        await edit();
        await press("清除");
        expect(dialog().textContent).toContain(
            "存储以后，原来的密钥就没有了。",
        );
        // 刚按的按钮不见了，焦点留在这一项里
        expect(document.activeElement).toBe(field("密钥"));
        await press("不清除");
        expect(dialog().textContent).not.toContain("原来的密钥就没有了");
        expect(document.activeElement).toBe(field("密钥"));
        await press("清除");
        expect(fake.channels[0].has_api_key).toBe(true);
        await press("存储");
        expect(fake.channels[0].has_api_key).toBe(false);
        expect(q(".mod-head [role=status]")!.textContent).toBe("还没有填密钥");
    });

    it("清掉环境变量又反悔，原来的变量名还在，也还能试", async () => {
        await edit(saved({ has_api_key: false, key_env: "MY_KEY" }));
        await press("清除");
        expect(field("环境变量").value).toBe("");
        expect(result(0)).toBe("存储后才能试");
        await press("不清除");
        expect(field("环境变量").value).toBe("MY_KEY");
        expect(tryRow(0).disabled).toBe(false);
    });

    it("用环境变量时，说明服务读不读得到它", async () => {
        await add("openai");
        const note = () => q(".prov-field small")?.textContent;
        expect(field("环境变量").value).toBe("OPENAI_API_KEY");
        expect(note()).toBe("服务已经读到这个变量。");
        type(field("环境变量"), "SOME_OTHER_KEY");
        expect(note()).toBeUndefined();

        choose(field<HTMLSelectElement>("服务商"), "deepseek");
        choose(field<HTMLSelectElement>("密钥从哪里来"), "env");
        type(field("环境变量"), "DEEPSEEK_API_KEY");
        expect(note()).toContain("没有读到这个变量");
        await press("存储");
        expect(fake.channels.at(-1)).toMatchObject({
            key_env: "DEEPSEEK_API_KEY",
            has_api_key: false,
        });
    });

    it("告诉人去哪里拿密钥，已经存过的不提", async () => {
        await add("deepseek");
        const link = q<HTMLAnchorElement>("a.prov-link")!;
        expect(link.textContent).toBe("去DeepSeek拿密钥");
        expect(link.href).toBe("https://platform.deepseek.com/api_keys");
        unmountLast();
        await edit();
        expect(q("a.prov-link")).toBeNull();
    });
});

describe("从服务拿模型清单", () => {
    const catalogue = Array.from({ length: 70 }, (_, i) => `vendor/model-${i}`);

    it("存过的用服务存着的密钥去问，只问清单，不试模型", async () => {
        await edit(saved(), undefined, { catalogue: ["a", " a ", "", "b"] });
        await press("从服务获取");
        expect(mocks.probeChannel.mock.calls).toEqual([
            [{ id: "p1", models: [] }],
        ]);
        expect(listed()).toEqual(["a", "b"]);
    });

    it("新的要先填密钥，用的就是刚输入的这一个；改了密钥，原来的清单作废", async () => {
        await add("deepseek", { catalogue: ["a"] });
        await press("从服务获取");
        expect(listing().textContent).toBe(
            "先填密钥，才能去问服务有哪些模型。",
        );
        expect(mocks.probeChannel).not.toHaveBeenCalled();

        type(field("密钥"), " sk-1 ");
        expect(q(".prov-listing")).toBeNull();
        await press("从服务获取");
        expect(mocks.probeChannel).toHaveBeenLastCalledWith({
            base_url: "https://api.deepseek.com",
            protocol: "openai",
            api_key: "sk-1",
            models: [],
        });
        expect(listed()).toEqual(["a"]);
    });

    it("用环境变量的，存了以后才能问", async () => {
        await add("openai");
        await press("从服务获取");
        expect(listing().textContent).toContain("要先存储");
        expect(mocks.probeChannel).not.toHaveBeenCalled();
    });

    it("清单长时列前面的，说出还有多少，输入几个字就能找到", async () => {
        await edit(saved(), undefined, { catalogue });
        await press("从服务获取");
        expect(listed()).toHaveLength(60);
        expect(listing().textContent).toContain("还有10个没有列出来");

        const find = q<HTMLInputElement>(".prov-listing input")!;
        type(find, "MODEL-69");
        expect(listed()).toEqual(["vendor/model-69"]);
        // 回车是去看结果，不是把整张表单存了
        key(find, "Enter");
        expect(document.activeElement).toBe(button("添加vendor/model-69"));
        expect(q("dialog")).not.toBeNull();
        type(find, "没有这样的");
        expect(listing().textContent).toContain("没有对得上的模型");
    });

    it("上下键在各个「添加」之间走；加进来以后焦点还在原处", async () => {
        await edit(saved(), undefined, { catalogue: ["a", "b", "c"] });
        await press("从服务获取");
        button("添加a").focus();
        key(button("添加a"), "ArrowDown");
        expect(document.activeElement).toBe(button("添加b"));
        button("添加b").click();
        const added = button("b，已经添加");
        expect(document.activeElement).toBe(added);
        expect(added.getAttribute("aria-disabled")).toBe("true");
        added.click();
        expect(rows()).toEqual(["DeepSeek Chatdeepseek-chat", "Bb"]);
        key(added, "ArrowDown");
        expect(document.activeElement).toBe(button("添加c"));
    });

    it("一个服务最多八个，满了以后不能再加", async () => {
        const seven = catalogue.slice(0, 7).map((name) => entry(name));
        await edit(saved({ models: seven }), undefined, { catalogue });
        await press("从服务获取");
        button("添加vendor/model-7").click();
        expect(rows()).toHaveLength(8);
        expect(button("添加vendor/model-8").disabled).toBe(true);
        expect(button("手动添加").disabled).toBe(true);
        expect(dialog().textContent).toContain("一个服务最多放8个模型。");
    });

    it.each([
        ["没有连上", { verdict: "unreachable" }, "没有连上，检查地址和网络。"],
        ["密钥不对", { verdict: "auth_failed" }, "密钥不对，或者没有权限。"],
        ["不给清单", { verdict: "ok" }, "服务没有给出清单，请手动添加。"],
    ] as const)("%s时说出原因", async (_, stage1, text) => {
        await edit();
        mocks.probeChannel.mockResolvedValueOnce(report({}, stage1));
        await press("从服务获取");
        expect(listing().textContent).toBe(text);
    });
});

describe("试一个模型", () => {
    it("没有改过的用存着的密钥试；点开能看到它译成了什么", async () => {
        await edit();
        fake.answers["deepseek-chat"] = answer({
            sample: "[[MATH_1]] 范数，见 [[CITE_1]]。",
        });
        tryRow(0).click();
        await settle();
        expect(mocks.probeChannel).toHaveBeenLastCalledWith({
            id: "p1",
            models: ["deepseek-chat"],
        });
        expect(result(0)).toBe("1.2秒一句刚刚");
        await press("DeepSeek Chat的详细设置");
        expect(q(".prov-said")!.textContent).toBe("它译成了ℓ₂ 范数，见 [1]。");
    });

    it("改了会影响回答的设置，之前的结果不再显示，也要先存了才能试", async () => {
        await edit(
            saved({ last_probe: report({ "deepseek-chat": answer() }) }),
        );
        expect(result(0)).toBe("1.2秒一句刚刚");
        await press("DeepSeek Chat的详细设置");
        choose(detail<HTMLSelectElement>("思考强度"), "high");
        expect(result(0)).toBe("存储后才能试");
        expect(tryRow(0).disabled).toBe(true);
        choose(detail<HTMLSelectElement>("思考强度"), "");
        expect(result(0)).toBe("1.2秒一句刚刚");
        expect(tryRow(0).disabled).toBe(false);
    });

    it("新填的密钥拿来就试；存下以后，清单里还写着这一次的快慢", async () => {
        await add("deepseek");
        type(field("名称"), "新的");
        expect(tryRow(0).disabled).toBe(true);
        expect(result(0)).toBe("填密钥后才能试");

        type(field("密钥"), "sk-1");
        fake.answers["deepseek-chat"] = answer({ latency_s: 0.4 });
        tryRow(0).click();
        await settle();
        expect(mocks.probeChannel).toHaveBeenLastCalledWith({
            base_url: "https://api.deepseek.com",
            protocol: "openai",
            api_key: "sk-1",
            models: [entry("deepseek-chat")],
        });
        expect(result(0)).toBe("0.4秒一句刚刚");

        await press("存储");
        expect(fake.channels[1].last_probe).toBeNull();
        expect(
            all(".mod-provider")[1].querySelector(".mod-last")!.textContent,
        ).toBe("0.4秒一句刚刚");
        expect(last("DeepSeek Chat")).toBe("还没试过");
    });

    it("等回答时换了密钥，迟到的结果不算数", async () => {
        await edit();
        let reply!: (its: ProbeModelReport) => void;
        fake.answers["deepseek-chat"] = new Promise((r) => (reply = r));
        type(field("密钥"), "sk-old");
        tryRow(0).click();
        type(field("密钥"), "sk-new");
        reply(answer());
        await settle();
        expect(result(0)).toBeUndefined();
        type(field("密钥"), "sk-old");
        expect(result(0)).toBe("1.2秒一句刚刚");
    });
});

describe("一个服务里的模型", () => {
    const three = () =>
        saved({
            models: [
                entry("Vendor/Alpha"),
                entry("vendor/beta", { reasoning_effort: "high" }),
                entry("快的", { redirect_model: "vendor/gamma" }),
            ],
        });
    const all3 = () => button("对所有模型的操作");
    const stored = async () => {
        await press("存储");
        return fake.channels[0].models;
    };

    it("批量改名只换界面上的名称，发给服务的还是原来那个，别的设置不丢", async () => {
        await edit(three());
        await command(all3(), "名称改成小写");
        await command(all3(), "去掉名称里");
        expect(await stored()).toEqual([
            entry("alpha", { redirect_model: "Vendor/Alpha" }),
            entry("beta", {
                redirect_model: "vendor/beta",
                reasoning_effort: "high",
            }),
            entry("快的", { redirect_model: "vendor/gamma" }),
        ]);
    });

    it("一次全部停用，再单独启用一个", async () => {
        await edit(three());
        await command(all3(), "全部停用");
        row(1).querySelector<HTMLInputElement>("[role=switch]")!.click();
        expect((await stored()).map(({ enabled }) => enabled)).toEqual([
            false,
            true,
            false,
        ]);
    });

    it("上移、下移和删除", async () => {
        await edit(three());
        await press("快的的详细设置");
        await press("上移");
        expect(document.activeElement).toBe(button("上移"));
        await press("上移");
        // 已经到头，焦点换到还能按的那一个上
        expect(button("上移").disabled).toBe(true);
        expect(document.activeElement).toBe(button("下移"));
        await press("快的的详细设置");
        await press("Vendor/Alpha的详细设置");
        button("删除").focus();
        await press("删除");
        expect(document.activeElement).toBe(button("Beta的详细设置"));
        expect((await stored()).map(({ model }) => model)).toEqual([
            "快的",
            "vendor/beta",
        ]);
    });

    it("复制清单时一行一个，发送时换了名称的写在逗号后面", async () => {
        const writeText = vi.fn(async (_text: string) => {});
        vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
        await edit(three());
        await command(all3(), "复制清单");
        expect(writeText).toHaveBeenCalledWith(
            "Vendor/Alpha\nvendor/beta\n快的,vendor/gamma",
        );
        expect(lastToast()?.text).toBe("复制了3个模型");
    });

    it("选着的模型改了名，选择跟着改", async () => {
        await edit(saved(), { channel_id: "p1", model: "deepseek-chat" });
        await press("DeepSeek Chat的详细设置");
        type(detail("名称"), "日常用的");
        type(detail("发送时用的名称"), "deepseek-chat");
        await press("存储");
        expect(fake.route).toEqual({ channel_id: "p1", model: "日常用的" });
    });

    it("最多同时发几个请求：整个服务的和单个模型的分开填", async () => {
        await edit();
        await press("DeepSeek Chat的详细设置");
        const whole = q<HTMLInputElement>(".prov-more input")!;
        fill(detail("最多同时发几个请求"), "2");
        fill(whole, "99");
        expect(whole.value).toBe("64");
        await press("存储");
        expect(fake.channels[0].max_concurrency).toBe(64);
        expect(fake.channels[0].models[0].max_concurrency).toBe(2);
    });
});

describe("关上", () => {
    it("没有改过就直接关，不提示", async () => {
        await edit();
        await escape();
        expect(q("dialog")).toBeNull();
        expect(lastToast()).toBeUndefined();
    });

    it("改过却没有存，提示里能接着改，刚填的都还在", async () => {
        await edit();
        type(field("名称"), "备用");
        type(field("密钥"), "sk-1");
        await escape();
        expect(lastToast()).toMatchObject({
            kind: "note",
            text: "没有存储对“DeepSeek”的修改",
        });
        toast.act(lastToast()!.id);
        await settle();
        expect(field("名称").value).toBe("备用");
        expect(field("密钥").value).toBe("sk-1");
        // 第二次关上照样认得出改过
        await escape();
        expect(lastToast()?.text).toBe("没有存储对“DeepSeek”的修改");
    });

    it("点外面不关，免得手一滑丢了刚写的", async () => {
        await edit();
        dialog().dispatchEvent(new Event("pointerdown", { bubbles: true }));
        dialog().click();
        await settle();
        expect(q("dialog")).not.toBeNull();
    });

    it("没有存上时留在原处，写出原因，可以再存", async () => {
        await edit();
        type(field("名称"), "备用");
        mocks.putChannels.mockImplementationOnce(async () => {
            // 存的时候整张表单都不能动，浏览器会拿走焦点
            field("名称").blur();
            throw new ApiError(500, "磁盘满了");
        });
        field("名称").focus();
        await press("存储");
        expect(document.activeElement).toBe(field("名称"));
        expect(foot().textContent).toBe("没有存上：磁盘满了");
        expect(foot().getAttribute("role")).toBe("alert");
        expect(field("名称").value).toBe("备用");
        await press("存储");
        expect(q("dialog")).toBeNull();
        expect(fake.channels[0].name).toBe("备用");
    });
});
