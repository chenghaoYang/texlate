// 本机服务的状况：版本、排版引擎、装了哪些助手、有多少篇在排队。

import { createSignal } from "solid-js";
import { api, type Health } from "../api/client";

/** 还没问到时为 undefined，问了没有回答时为 null */
const [health, setHealth] = createSignal<Health | null>();
export { health };

let asking: Promise<Health | null> | undefined;

/** 几处同时要问时只问一次；没问到不记着，下次照样再问 */
export function askHealth(): Promise<Health | null> {
    asking ??= api
        .health()
        .catch(() => null)
        .then((answer) => {
            asking = undefined;
            setHealth(answer);
            return answer;
        });
    return asking;
}
