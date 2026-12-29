// 线：论文之间的关系是一条弧，两岛之间的航线由许多小段首尾相接。
// 有方向的关系从起点到终点由粗变细。

import type { Rect } from "../cells";
import { createProgram } from "./program";
import { SIGHT, sightUniforms, type Sight } from "./sight";
import type { Rgb } from "./tones";

/** 每一段的数据：起点 x、y、层、起点留空；终点同；弯度、线宽、线型、透明度；
    画到几成、终点收到几成宽、前面已经走了多远（世界坐标）、备用 */
export const LINE_SIZE = 16;
export const STYLES = { solid: 0, dashed: 1, dotted: 2 } as const;

const STEPS = 48;
/** 最多为这么多处文字断开 */
const TEXTS = 24;

const VERTEX = `
precision highp float;
layout(location = 0) in vec4 aFrom;
layout(location = 1) in vec4 aTo;
layout(location = 2) in vec4 aLook;  // 弯度、线宽、线型、透明度
layout(location = 3) in vec4 aGrow;  // 画到几成、终点收到几成宽、前面走了多远
${SIGHT}
out float vSide;
out float vAlong;
flat out vec2 vStyle;
out float vHalf;
void main() {
    vec2 a = project(aFrom.xyz);
    vec2 b = project(aTo.xyz);
    vec2 chord = b - a;
    float far = max(length(chord), 0.01);
    vec2 bend = vec2(chord.y, -chord.x) * aLook.x;
    vec2 c = (a + b) * 0.5 + bend;
    float from = min(0.45, aFrom.w * uDpr / far);
    float to = 1.0 - min(0.45, aTo.w * uDpr / far);
    float t = mix(from, mix(from, to, aGrow.x),
        float(gl_VertexID >> 1) / ${STEPS}.0);
    vec2 at = mix(mix(a, c, t), mix(c, b, t), t);
    vec2 way = mix(c - a, b - c, t);
    vec2 side = normalize(vec2(-way.y, way.x) + 1e-5);
    float sign = float(gl_VertexID & 1) * 2.0 - 1.0;
    vHalf = aLook.y * uDpr * 0.5 * mix(1.0, aGrow.y, t);
    vSide = sign * (vHalf + uDpr);
    // 接着前一段往下数，虚线才不会在接头处断开
    vAlong = aGrow.z * uScale + t * far * (1.0 + aLook.x * aLook.x * 1.6);
    vStyle = aLook.zw;
    gl_Position = toClip(at + side * vSide);
}`;

const FRAGMENT = `
precision highp float;
in float vSide;
in float vAlong;
in float vHalf;
flat in vec2 vStyle;
uniform vec3 uInk;
uniform float uDpr;
uniform vec2 uSize;
uniform vec4 uTexts[${TEXTS}];  // 中心、半宽与半高，设备像素
out vec4 color;
// 从字底下经过时淡到看不清，出了字再接上
float beside() {
    vec2 at = vec2(gl_FragCoord.x, uSize.y - gl_FragCoord.y);
    float away = 1.0;
    for (int i = 0; i < ${TEXTS}; i++) {
        if (uTexts[i].z == 0.0) break;
        vec2 gap = abs(at - uTexts[i].xy) - uTexts[i].zw;
        away = min(away, smoothstep(0.0, 7.0 * uDpr, max(gap.x, gap.y)));
    }
    return mix(0.1, 1.0, away);
}
void main() {
    float cover = clamp(vHalf - abs(vSide) + 0.5, 0.0, 1.0);
    if (vStyle.x > 0.5) {
        float period = (vStyle.x > 1.5 ? 5.0 : 11.0) * uDpr;
        float filled = (vStyle.x > 1.5 ? 0.01 : 6.5) * uDpr;
        // 圆头的虚线：到最近一段线的距离
        float x = mod(vAlong, period) - period * 0.5;
        float far = length(vec2(max(abs(x) - filled * 0.5, 0.0), vSide));
        cover = clamp(vHalf - far + 0.5, 0.0, 1.0);
    }
    float alpha = cover * vStyle.y * beside();
    color = vec4(uInk * alpha, alpha);
}`;

export interface Lines {
    /** texts 是压着线的文字，线到那里断开 */
    draw(
        sight: Sight,
        ink: Rgb,
        data: Float32Array,
        count: number,
        texts: readonly Rect[],
    ): void;
}

export function createLines(gl: WebGL2RenderingContext): Lines {
    const program = createProgram(gl, VERTEX, FRAGMENT);
    const boxes = new Float32Array(TEXTS * 4);
    const array = gl.createVertexArray();
    const buffer = gl.createBuffer();
    gl.bindVertexArray(array);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    for (const at of [0, 1, 2, 3]) {
        gl.enableVertexAttribArray(at);
        gl.vertexAttribPointer(at, 4, gl.FLOAT, false, LINE_SIZE * 4, at * 16);
        gl.vertexAttribDivisor(at, 1);
    }
    gl.bindVertexArray(null);
    return {
        draw(sight, ink, data, count, texts) {
            if (!count) return;
            boxes.fill(0);
            texts.slice(0, TEXTS).forEach(({ x, y, w, h }, i) => {
                const box = [x + w / 2, y + h / 2, w / 2, h / 2];
                boxes.set(
                    box.map((side) => side * sight.dpr),
                    i * 4,
                );
            });
            program.use();
            program.set({
                ...sightUniforms(sight),
                uInk: ink,
                uTexts: boxes,
            });
            gl.bindVertexArray(array);
            gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
            gl.bufferData(
                gl.ARRAY_BUFFER,
                data,
                gl.DYNAMIC_DRAW,
                0,
                count * LINE_SIZE,
            );
            gl.drawArraysInstanced(
                gl.TRIANGLE_STRIP,
                0,
                (STEPS + 1) * 2,
                count,
            );
            gl.bindVertexArray(null);
        },
    };
}
