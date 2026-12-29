// 重排用的文档：同一篇的同一版只取一次，记住最近看过的几篇。

import { api, type ReadingDocument } from "../../api/client";

const KEEP = 3;
const kept = new Map<string, Promise<ReadingDocument>>();

/** `version` 随译文换版而变，单段重译之后会取到新的一份 */
export function readingDocument(
    taskId: string,
    version: string,
): Promise<ReadingDocument> {
    const key = `${taskId} ${version}`;
    let work = kept.get(key);
    if (!work) {
        work = api.readingDocument(taskId);
        kept.set(key, work);
        work.catch(() => kept.delete(key));
        for (const old of kept.keys()) {
            if (kept.size <= KEEP) break;
            kept.delete(old);
        }
    }
    return work;
}
