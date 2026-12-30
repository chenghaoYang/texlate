// PDF.js 靠 `AbortSignal.any` 合出来的信号，撤下它挂在整个页面上的监听。WebKit 会把这个信号当
// 垃圾收走，哪怕还有监听等着它；收走之后监听就撤不掉了：标过高亮，再离开，整个应用里的复制和
// 粘贴都不灵。所以换成由来源拿住的写法：来源还在，合出来的就在。macOS 14.4 以前没有这个方法，
// 也由它补上。

AbortSignal.any = (sources) => {
    const both = new AbortController();
    for (const source of sources) {
        if (source.aborted) {
            both.abort(source.reason);
            break;
        }
        source.addEventListener("abort", () => both.abort(source.reason), {
            signal: both.signal,
        });
    }
    return both.signal;
};
