// Reading —— 阅读器里看得见的那些：纸张颜色、选中文字的工具条、对应句子的高亮。

import PaperPicker from "../components/PaperPicker";
import { settingsStore } from "../stores/settings";
import { Group, Toggle } from "./form";
import { settingName } from "./items";
import { s } from "./strings";

export default function Reading() {
    return (
        <>
            <Group title={settingName("paper")} item="paper" note={s.paperNote}>
                <PaperPicker />
            </Group>
            <Group title={s.reading}>
                <Toggle
                    item="floatbar"
                    note={s.floatbarNote}
                    checked={settingsStore.floatbar()}
                    onChange={(on) => settingsStore.setFloatbar(on)}
                />
                <Toggle
                    item="sentences"
                    note={s.sentencesNote}
                    checked={settingsStore.sentAlign()}
                    onChange={(on) => settingsStore.setSentAlign(on)}
                />
            </Group>
        </>
    );
}
