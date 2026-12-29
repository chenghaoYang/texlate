// 缩放分档：看屏幕上相邻两篇论文隔多远，不看放大了几倍，
// 5 篇和 1500 篇的图因此用同一套标准。

import { clamp } from "./motion";

/** 相邻论文隔这么远时，旁边有空的就写出短题，像素。再小就只写各岛最要紧的几篇 */
export const NAMES = 38;
/** 出现关键词，问号写出题目 */
export const WORDS = 60;
/** 放得下全名；岛名退场，移到左上角 */
export const TITLES = 120;
/** 点变成带封面的小卡片 */
export const CARDS = 240;
/** 最多放大到这里，再近就什么都看不到了 */
export const CLOSEST = 300;

/** 点画成最大尺寸的几成：挤在一起时整体缩小，相邻的点不会糊成一片。apart 是像素距离 */
export const dotScale = (apart: number): number =>
    clamp(apart * 0.055, 0.42, 1);
