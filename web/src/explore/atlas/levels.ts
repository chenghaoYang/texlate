// 缩放分档：看屏幕上相邻两篇论文隔多远，不看放大了几倍，
// 5 篇和 1500 篇的图因此用同一套标准。

/** 相邻论文隔这么远时，出现关键词和短题，像素 */
export const WORDS = 60;
/** 放得下全名；岛名退场，移到左上角 */
export const TITLES = 120;
/** 点变成带封面的小卡片 */
export const CARDS = 240;
/** 最多放大到这里，再近就什么都看不到了 */
export const CLOSEST = 300;
