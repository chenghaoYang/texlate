// 视图过渡 —— 同页共享元素动画的统一入口。不支持时直接更新，不等待、不报错。

import { calmMotion } from "./spring";

type Names = Record<string, Element | null | undefined>;

interface ViewTransitionLike {
    ready: Promise<void>;
    finished: Promise<void>;
}

const start = () =>
    typeof document === "undefined"
        ? undefined
        : (
              document as Document & {
                  startViewTransition?: (
                      update: () => void | Promise<void>,
                  ) => ViewTransitionLike;
              }
          ).startViewTransition?.bind(document);

/** 临时给元素起过渡名，用完即还，避免同名元素并存时整次过渡失效 */
function tag(names: Names): () => void {
    const used = Object.entries(names).flatMap(([name, el]) =>
        el instanceof HTMLElement || el instanceof SVGElement
            ? [[name, el] as const]
            : [],
    );
    for (const [name, el] of used)
        el.style.setProperty("view-transition-name", name);
    return () => {
        for (const [, el] of used)
            el.style.removeProperty("view-transition-name");
    };
}

/**
 * 在视图过渡中更新界面。before 与 after 以相同名字配对共享元素，
 * after 在更新完成后求值。
 *
 * 起了名的元素在过渡期间点不到，只给封面和标题起名，不给按钮和它们的上级起名。
 */
export async function morph(
    update: () => void | Promise<void>,
    before: Names = {},
    after: () => Names = () => ({}),
): Promise<void> {
    const run = start();
    if (!run || calmMotion() || document.visibilityState === "hidden") {
        await update();
        return;
    }
    const untagBefore = tag(before);
    let untagAfter = () => {};
    const transition = run(async () => {
        await update();
        untagBefore();
        untagAfter = tag(after());
    });
    // 被新的过渡打断时 ready 也会报错，单等 finished 接不住
    transition.ready.catch(() => {});
    try {
        await transition.finished;
    } catch {
        // 过渡被新的导航打断时，界面已经是最新状态。
    } finally {
        untagBefore();
        untagAfter();
    }
}
