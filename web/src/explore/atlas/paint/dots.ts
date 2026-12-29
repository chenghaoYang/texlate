// 论文点：库内实心，反复引用但库里没有的是垫了纸的粗圈，新论文是透明的细圈。
// 形状由距离场画出，任何倍率下边缘都清晰。

import { createProgram, createTexture } from "./program";
import { SIGHT, sightUniforms, type Sight } from "./sight";
import type { Rgb } from "./tones";

/** 每个点的数据：x、y、所在层、半径、种类、岛、透明度、选中环 */
export const DOT_SIZE = 8;

const VERTEX = `
precision highp float;
layout(location = 0) in vec4 aAt;    // x、y、层、半径
layout(location = 1) in vec4 aLook;  // 种类、岛、透明度、选中环
uniform highp sampler2D uDots;       // 每座岛一格
${SIGHT}
out vec2 vAt;
flat out float vRadius;
flat out vec4 vLook;
flat out vec3 vInk;
void main() {
    vec2 corner = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0 - 1.0;
    vRadius = aAt.w * uDpr;
    vLook = aLook;
    vInk = texelFetch(uDots, ivec2(int(aLook.y), 0), 0).rgb;
    vAt = corner * (vRadius + 9.0 * uDpr);
    gl_Position = toClip(project(aAt.xyz) + vAt);
}`;

const FRAGMENT = `
precision highp float;
in vec2 vAt;
flat in float vRadius;
flat in vec4 vLook;
flat in vec3 vInk;
uniform float uDpr;
uniform vec3 uPaper;
uniform vec3 uRing;
out vec4 color;
vec4 over(vec4 under, vec3 ink, float cover) {
    return vec4(mix(under.rgb, ink, cover), under.a + (1.0 - under.a) * cover);
}
void main() {
    if (vLook.z < 0.004) discard;
    float far = length(vAt);
    vec4 out4 = vec4(0.0);
    // 点小的时候，纸边、圈和投影一起变细，中间的颜色不会被挤没
    float unit = min(uDpr, vRadius / 4.5);
    // 纸片的投影
    float shade = smoothstep(vRadius + 2.6 * unit, vRadius - unit,
        length(vAt - vec2(0.5, 1.0) * unit));
    out4 = vec4(vec3(0.0), shade * 0.22);
    float edge = clamp(vRadius - far + 0.5, 0.0, 1.0);
    if (vLook.x < 0.5) {
        // 实心：外圈留一道纸边，叠在一起也分得开
        out4 = over(out4, uPaper, edge);
        float core = clamp(vRadius - 1.25 * unit - far + 0.5, 0.0, 1.0);
        out4 = over(out4, vInk, core);
    } else {
        // 未收入的是垫了纸的粗圈；新论文只有一道细圈，透出底下的岛
        bool faint = vLook.x > 1.5;
        float line = (faint ? 1.3 : 1.9) * unit;
        out4 = faint ? vec4(0.0) : over(out4, uPaper, edge);
        float band = edge * clamp(far - (vRadius - line) + 0.5, 0.0, 1.0);
        out4 = over(out4, vInk, band);
    }
    // 选中与悬停的外环
    if (vLook.w > 0.004) {
        float at = vRadius + mix(1.0, 4.0, vLook.w) * uDpr;
        float ring = clamp(1.1 * uDpr - abs(far - at) + 0.5, 0.0, 1.0);
        out4 = over(out4, uRing, ring * min(1.0, vLook.w * 1.4));
    }
    color = vec4(out4.rgb, out4.a) * vLook.z;
}`;

export interface Dots {
    tint(dots: Rgb[], paper: Rgb, ring: Rgb): void;
    /** data 每 DOT_SIZE 个数一个点，后面的压在前面的上面 */
    draw(sight: Sight, data: Float32Array, count: number): void;
}

export function createDots(gl: WebGL2RenderingContext): Dots {
    const program = createProgram(gl, VERTEX, FRAGMENT);
    const inks = createTexture(gl, gl.NEAREST, gl.CLAMP_TO_EDGE);
    const array = gl.createVertexArray();
    const buffer = gl.createBuffer();
    program.use();
    program.set({ uDots: 0 });
    gl.bindVertexArray(array);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    for (const at of [0, 1]) {
        gl.enableVertexAttribArray(at);
        gl.vertexAttribPointer(at, 4, gl.FLOAT, false, DOT_SIZE * 4, at * 16);
        gl.vertexAttribDivisor(at, 1);
    }
    gl.bindVertexArray(null);
    return {
        tint(dots, paper, ring) {
            const row = new Float32Array(Math.max(1, dots.length) * 4);
            dots.forEach((ink, isle) => row.set(ink, isle * 4));
            gl.bindTexture(gl.TEXTURE_2D, inks);
            gl.texImage2D(
                gl.TEXTURE_2D,
                0,
                gl.RGBA32F,
                row.length / 4,
                1,
                0,
                gl.RGBA,
                gl.FLOAT,
                row,
            );
            program.use();
            program.set({ uPaper: paper, uRing: ring });
        },
        draw(sight, data, count) {
            if (!count) return;
            program.use();
            program.set(sightUniforms(sight));
            gl.bindTexture(gl.TEXTURE_2D, inks);
            gl.bindVertexArray(array);
            gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
            gl.bufferData(
                gl.ARRAY_BUFFER,
                data,
                gl.DYNAMIC_DRAW,
                0,
                count * DOT_SIZE,
            );
            gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
            gl.bindVertexArray(null);
        },
    };
}
