/**
 * 等页面闲下来再做，返回反悔的办法。
 *
 * `within` 是最多等多少毫秒，不给就一直等到闲下来。WebKit 没有 requestIdleCallback，
 * 那里过 `later` 毫秒再做。
 */
export function whenIdle(
    run: () => void,
    { within, later = 1500 }: { within?: number; later?: number } = {},
): () => void {
    if (typeof window.requestIdleCallback === "function") {
        const id = window.requestIdleCallback(
            run,
            within === undefined ? undefined : { timeout: within },
        );
        return () => window.cancelIdleCallback(id);
    }
    const id = window.setTimeout(run, later);
    return () => window.clearTimeout(id);
}
