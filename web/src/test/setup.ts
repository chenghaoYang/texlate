// jsdom 不做布局，也就没有这两个观察器。给空实现，组件因此能挂载；
// 要触发回调的用例用 vi.stubGlobal 换成自己的。

class NoLayout {
    observe() {}
    unobserve() {}
    disconnect() {}
    takeRecords() {
        return [];
    }
}

globalThis.ResizeObserver ??= NoLayout;
globalThis.IntersectionObserver ??=
    NoLayout as unknown as typeof IntersectionObserver;
