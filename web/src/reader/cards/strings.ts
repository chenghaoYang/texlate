// 文献卡片的文案。旧的几条还在 i18n 的 cite 一节里。

import { pick } from "../../i18n/pick";

export const c = pick(
    {
        copy: "复制",
        lookUp: {
            idle: "联网查这一条",
            busy: "正在查…",
            none: "没有查到这一条",
            failed: "没查成，再试一次",
        },
        keyRefused: "这个密钥没有通过，检查一下再试",
    },
    {
        copy: "Copy",
        lookUp: {
            idle: "Look This One Up Online",
            busy: "Looking It Up…",
            none: "No Match Found",
            failed: "Lookup Failed. Try Again",
        },
        keyRefused: "That key was not accepted. Check it and try again",
    },
);
