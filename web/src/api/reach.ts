// reach —— 本机服务连不连得上。请求层发现连不上就报到这里，由这里反复探测；
// 页面看 reachable()，恢复后自己重新读取。

import { createSignal } from "solid-js";

const FIRST_WAIT_MS = 500;
const LONGEST_WAIT_MS = 4000;
const PROBE_TIMEOUT_MS = 3000;

const [reachable, setReachable] = createSignal(true);
/** 服务是否连得上；探测确认之后才变，偶发的一次失败不算 */
export { reachable };

let probing = false;

/** 服务答了话就算连得上；网关报错说明它后面的服务还没起来 */
const answers = (): Promise<boolean> =>
    fetch("/api/health", {
        cache: "no-store",
        signal: AbortSignal.timeout?.(PROBE_TIMEOUT_MS) ?? null,
    }).then(
        (res) => res.status < 500,
        () => false,
    );

/** 请求没有到达服务时调用；重复调用只探测一路 */
export async function reportUnreachable(): Promise<void> {
    if (probing) return;
    probing = true;
    let wait = FIRST_WAIT_MS;
    while (!(await answers())) {
        setReachable(false);
        await new Promise((next) => setTimeout(next, wait));
        wait = Math.min(wait * 2, LONGEST_WAIT_MS);
    }
    probing = false;
    setReachable(true);
}
