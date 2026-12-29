// freshness —— 重新构建后，旧页面要的文件已经不在服务器上。这里认出这种情况，
// 供错误页换到新的一版。只有服务器上确实是另一版时才刷新，所以不会来回刷。

/** 没能加载的页面文件抛出的错误，由构建工具的 vite:preloadError 事件交来 */
const missing = new WeakSet<object>();

if (typeof window !== "undefined")
    window.addEventListener("vite:preloadError", (e) => {
        const { payload } = e as Event & { payload?: unknown };
        if (payload instanceof Object) missing.add(payload);
    });

/** 这个错误是不是「页面文件没有加载到」 */
export const isMissingFile = (err: unknown): boolean =>
    err instanceof Object && missing.has(err);

/** 入口脚本的地址随每次构建变化，开发环境里不变 */
const entryOf = (page: Document): string | null | undefined =>
    page.querySelector("script[type='module'][src]")?.getAttribute("src");

/** 服务器上的界面是否已经换成另一版；连不上时按没有换 */
export async function outdated(): Promise<boolean> {
    try {
        const res = await fetch(location.pathname, { cache: "no-store" });
        if (!res.ok) return false;
        const latest = entryOf(
            new DOMParser().parseFromString(await res.text(), "text/html"),
        );
        return !!latest && latest !== entryOf(document);
    } catch {
        return false;
    }
}

/** 地址里的 # 部分不变，刷新后还在原来的页面 */
export const reloadApp = (): void => location.reload();
