// line —— 排队写入：调用的先后就是写入的先后，前一次没写成也不耽误后面的。
// 界面可以立刻改好，写入由它依次送出，连着改几次时服务端看到的次序与用户做的一致。

export type Line = <T>(write: () => Promise<T>) => Promise<T>;

export function createLine(): Line {
    let last: Promise<unknown> = Promise.resolve();
    return (write) => {
        const answer = last.then(write);
        last = answer.catch(() => {});
        return answer;
    };
}
