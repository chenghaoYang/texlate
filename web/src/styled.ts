// 等样式表到齐再开始画。
//
// WebKit 执行模块脚本时不等还没下载完的样式表（Chromium 会等）。颜色、字宽都要从样式里读，
// 先画就会读到空值：星图变成黑的，标题按错的字体断行。开发时样式随脚本送达，看不出这个问题。

/** 每张样式表都能用了，或者整页加载完了（有一张取不到时也不会一直等） */
export function stylesReady(doc: Document = document): Promise<void> {
    const links = [
        ...doc.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]'),
    ];
    return new Promise((done) => {
        const check = () => {
            if (
                doc.readyState === "complete" ||
                links.every((link) => link.sheet)
            )
                done();
        };
        for (const link of links) link.addEventListener("load", check);
        window.addEventListener("load", check, { once: true });
        check();
    });
}
