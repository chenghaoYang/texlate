// place —— 焦点停着的地方。停着的按钮被删掉或不能用了，浏览器会把焦点丢回页面开头，
// 只用键盘的人就得从头找起。所以先记住停在哪里，事后回到原处；原处没有了，就停在附近。

/** 按 Tab 会停的 */
const STOPS =
    ":is(a[href], button, input, select, textarea, summary, [tabindex]):not([tabindex='-1'])";

/**
 * 记住现在停在哪里，返回回去的办法。原处已经停不了时，停在它后面最近的一个上，后面没有
 * 就往前找。只在同一块地方里找，免得从正文跳到侧栏。
 */
export function holdPlace(): () => void {
    const here = document.activeElement as HTMLElement | null;
    const area = here?.closest("dialog, main, nav, aside");
    const stops = [...(area?.querySelectorAll<HTMLElement>(STOPS) ?? [])];
    const at = stops.indexOf(here!);
    const nearest =
        at < 0 ? [here] : [...stops.slice(at), ...stops.slice(0, at).reverse()];
    return () => {
        for (const el of nearest) {
            // 刚停用的那个还占着焦点，要等下一次画面更新浏览器才收走
            if (!el || el.matches(":disabled")) continue;
            el.focus({ preventScroll: true });
            // 已经不在页面里或看不见的，叫它也不会停
            if (document.activeElement === el) return;
        }
    };
}
