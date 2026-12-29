// 星图测试共用的数据：按篇数生成的样例库，每次都一样。

import { atlasSample } from "../../fixtures/atlasSample";
import type { Atlas } from "../api/client";
import { survey } from "../explore/atlas/survey";

export const atlasOf = (count: number): Atlas =>
    atlasSample(String(count))!.atlas!;

export const surveyOf = (count: number) => survey(atlasOf(count), true);
