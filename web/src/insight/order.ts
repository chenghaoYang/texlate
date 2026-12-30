// 一篇写完的精读摆出来的样子。存着的内容不动：早期的文字版没有图，把成对的数画出来。

import type { InsightReading, InsightSection } from "../api/client";
import { withPairs } from "./pairs";

export const laidOut = ({
    legacy,
    sections,
}: InsightReading): InsightSection[] =>
    legacy
        ? sections.map((section) => ({
              ...section,
              blocks: section.blocks.map((block) =>
                  block.type === "prose"
                      ? { ...block, text: withPairs(block.text) }
                      : block,
              ),
          }))
        : sections;
