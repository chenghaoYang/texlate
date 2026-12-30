import { pick } from "../i18n/pick";

/** 请求没有得到应答时的说明；浏览器自己的报错是英文，各家还不一样 */
export const s = pick(
    {
        unreachable: "连不上 TeXlate 服务",
        slow: "TeXlate 服务太久没有回应",
    },
    {
        unreachable: "Can’t reach the TeXlate service",
        slow: "The TeXlate service took too long to respond",
    },
);
