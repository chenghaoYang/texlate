import { pick } from "../../i18n/pick";

export const fb = pick(
    {
        placeholder: "在原文和译文里查找",
        results: "查到的段落",
        /** 眼前这种语言里没有，另一种语言里有；键是另一种语言的那一侧 */
        elsewhere: {
            original: "译文里没有，下面是原文提到它的段落",
            translated: "原文里没有，下面是译文提到它的段落",
        },
    },
    {
        placeholder: "Find in original and translation",
        results: "Matching passages",
        elsewhere: {
            original:
                "Not in the translation. These passages have it in the original.",
            translated:
                "Not in the original. These passages have it in the translation.",
        },
    },
);
