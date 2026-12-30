// 选项与设置行 —— 一排小样里选一个，设置里的一组一行，单选表与步进器，各画几种状态。

import { createSignal, For } from "solid-js";
import Tiles from "../components/Tiles";
import { Find, Group, Option, Pick, Row, Stepper } from "../settings/form";
import { Switch } from "../ui/controls";
import "../styles/settings-page.css";

const PAPERS = {
    white: "白",
    cream: "米色",
    night: "名字长一些的写成两行",
} as const;
type Paper = keyof typeof PAPERS;
const FILLS: Record<Paper, string> = {
    white: "#ffffff",
    cream: "#f4ecd8",
    night: "#23262d",
};

const MODELS = [
    {
        name: "Gemini Helium（Antigravity）",
        sub: "gemini-helium-high",
        note: "1.8秒一句，3分钟前",
    },
    {
        name: "DeepSeek V4 Flash",
        sub: "deepseek-v4-flash",
        note: "密钥没有通过，昨天",
        alert: true,
    },
    { name: "没有启用的模型", sub: "kimi-k3", note: "还没试过", off: true },
];

export default function FormGallery() {
    const [paper, setPaper] = createSignal<Paper>("cream");
    const [model, setModel] = createSignal(MODELS[0].sub);
    const [place, setPlace] = createSignal("auto");
    const [count, setCount] = createSignal(4);
    const [query, setQuery] = createSignal("");
    const [on, setOn] = createSignal(true);
    return (
        <div class="set-pane" style={{ "max-width": "660px" }}>
            <Tiles
                name="gallery"
                label="纸色"
                choices={Object.keys(PAPERS) as Paper[]}
                preference={{ get: paper, set: (id: Paper) => setPaper(id) }}
                caption={(id) => PAPERS[id]}
            >
                {(id) => (
                    <span
                        style={{
                            display: "block",
                            height: "100%",
                            background: FILLS[id],
                        }}
                    />
                )}
            </Tiles>
            <Group
                title="一组设置"
                aside={<Find label="查找" value={query()} onInput={setQuery} />}
                note="写在整组下面的说明，一两句话。"
            >
                <Row label="弹出菜单" note="在 Mac 应用里点开是系统菜单">
                    <Pick
                        label="弹出菜单"
                        value={place()}
                        choices={[
                            { value: "auto", label: "自动选择" },
                            { value: "left", label: "放在左边" },
                        ]}
                        onChange={setPlace}
                    />
                </Row>
                <Row label="弹出菜单，现在不能改">
                    <Pick
                        label="弹出菜单，现在不能改"
                        value="one"
                        choices={[{ value: "one", label: "由部署方决定" }]}
                        disabled
                        onChange={() => {}}
                    />
                </Row>
                <Row label="步进器">
                    <Stepper
                        label="步进器"
                        value={count()}
                        min={1}
                        max={8}
                        onChange={setCount}
                    />
                </Row>
                <div class="set-row">
                    <Switch
                        label="开关"
                        note="整行都能点"
                        checked={on()}
                        onChange={setOn}
                    />
                </div>
                <Row
                    label="有问题要处理"
                    note="连不上这个服务，请检查地址"
                    alert
                >
                    <button type="button" class="ui-pill">
                        重试
                    </button>
                </Row>
            </Group>
            <Group title="单选表">
                <For each={MODELS}>
                    {(item) => (
                        <Option
                            name="gallery-models"
                            label={item.name}
                            sub={item.sub}
                            note={item.note}
                            alert={item.alert}
                            disabled={item.off}
                            checked={model() === item.sub}
                            onChoose={() => setModel(item.sub)}
                        >
                            <button type="button" class="ui-pill">
                                试一下
                            </button>
                        </Option>
                    )}
                </For>
            </Group>
        </div>
    );
}
