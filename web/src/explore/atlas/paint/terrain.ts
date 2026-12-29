// 岛屿：把高度场切成一层层纸，从海岸叠到山顶。每层有受光的亮边和落在下层的投影，
// 镜头移动时上层比下层多走一点，看得出厚度。
//
// 层的边缘由着色器逐像素求出，放大多少倍都清晰。坡度全部解析计算，不用屏幕导数，
// 因此可以提前跳过不会被画到的层。

import { LEVELS, type Field } from "../field";
import { createProgram, createTexture } from "./program";
import { SIGHT, sightUniforms, type Sight } from "./sight";
import { LAYERS, type Tones } from "./tones";

/** 画布一次能区分的岛数；接口给的星群远少于它 */
export const ISLES = 32;
const GRAIN = 64;
/** 上限图每格覆盖高度场的几格 */
const COARSE = 8;
/** 海岸最多被裁歪多远，世界坐标 */
const CUT = 0.085;

const VERTEX = `
precision highp float;
void main() {
    vec2 p = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);
    gl_Position = vec4(p, 0.0, 1.0);
}`;

const FRAGMENT = `
precision highp float;
precision highp int;
${SIGHT}
uniform highp sampler2D uHeight;
uniform highp usampler2D uOwner;
uniform highp sampler2D uGrain;
uniform highp sampler2D uCeiling;
uniform vec3 uGrid;      // 左、上、格宽
uniform float uSea;      // 海平面，升高时岛屿沉下去
uniform float uNight;
uniform float uDim;      // 有焦点时其余的岛退后多少
uniform float uLevels[${LAYERS}];
uniform vec3 uTones[${ISLES * LAYERS}];
uniform float uLift[${ISLES}];
out vec4 color;

// 三次 B 样条：x 是高度，yz 是坡度
vec3 heightAt(vec2 world) {
    vec2 at = (world - uGrid.xy) / uGrid.z - 0.5;
    vec2 f = fract(at);
    vec2 g = 1.0 - f;
    ivec2 from = ivec2(floor(at)) - 1;
    vec4 wx = vec4(g.x * g.x * g.x, 4.0 - 6.0 * f.x * f.x + 3.0 * f.x * f.x * f.x,
        4.0 - 6.0 * g.x * g.x + 3.0 * g.x * g.x * g.x, f.x * f.x * f.x) / 6.0;
    vec4 wy = vec4(g.y * g.y * g.y, 4.0 - 6.0 * f.y * f.y + 3.0 * f.y * f.y * f.y,
        4.0 - 6.0 * g.y * g.y + 3.0 * g.y * g.y * g.y, f.y * f.y * f.y) / 6.0;
    vec4 dx = vec4(-g.x * g.x, 3.0 * f.x * f.x - 4.0 * f.x,
        4.0 * g.x - 3.0 * g.x * g.x, f.x * f.x) * 0.5;
    vec4 dy = vec4(-g.y * g.y, 3.0 * f.y * f.y - 4.0 * f.y,
        4.0 * g.y - 3.0 * g.y * g.y, f.y * f.y) * 0.5;
    vec3 sum = vec3(0.0);
    for (int j = 0; j < 4; j++) {
        vec4 h = vec4(
            texelFetch(uHeight, from + ivec2(0, j), 0).r,
            texelFetch(uHeight, from + ivec2(1, j), 0).r,
            texelFetch(uHeight, from + ivec2(2, j), 0).r,
            texelFetch(uHeight, from + ivec2(3, j), 0).r);
        float across = dot(h, wx);
        sum += vec3(across * wy[j], dot(h, dx) * wy[j], across * dy[j]);
    }
    return vec3(sum.x, sum.yz / uGrid.z);
}

vec2 speck(ivec2 cell) {
    return texelFetch(uGrain, cell & ${GRAIN - 1}, 0).rg;
}

// 两路平滑噪声，同时给出对 x、y 的导数
vec2 grain(vec2 p, out vec2 alongX, out vec2 alongY) {
    ivec2 cell = ivec2(floor(p));
    vec2 f = fract(p);
    vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
    vec2 du = 30.0 * f * f * (f * (f - 2.0) + 1.0);
    vec2 a = speck(cell);
    vec2 b = speck(cell + ivec2(1, 0)) - a;
    vec2 c = speck(cell + ivec2(0, 1)) - a;
    vec2 d = speck(cell + ivec2(1, 1)) - a - b - c;
    alongX = du.x * (b + d * u.y);
    alongY = du.y * (c + d * u.x);
    return a + b * u.x + c * u.y + d * u.x * u.y - 0.5;
}

void main() {
    vec2 frag = vec2(gl_FragCoord.x, uSize.y - gl_FragCoord.y) - uEye;
    float ceiling = texture(uCeiling, (uCamera + frag / uScale - uGrid.xy)
        / (uGrid.z * vec2(textureSize(uHeight, 0)))).r;
    vec3 ink = vec3(0.0);
    float alpha = 0.0;
    const vec2 light = vec2(-0.5547, -0.83205);

    for (int k = 0; k < ${LAYERS}; k++) {
        float edge = uLevels[k] + uSea;
        if (ceiling <= edge) break;
        float level = float(k);
        float zoom = uScale * (1.0 + uDepth * level);
        vec2 world = uCamera + frag / zoom;

        // 取样前先把位置推歪一点：海岸有湾有岬，相邻两层走势相近又不重合
        vec2 wideX, wideY, fineX, fineY;
        vec2 wide = grain(world * 2.4 + level * 0.46, wideX, wideY);
        vec2 fine = grain(world * 7.5 + level * 1.3, fineX, fineY);
        const float far = ${(CUT * 1.6).toFixed(4)};
        const float near = ${(CUT * 0.4).toFixed(4)};
        vec2 at = world + wide * far + fine * near;
        vec3 h = heightAt(at);
        vec2 slope = vec2(
            h.y + dot(h.yz, wideX * far * 2.4 + fineX * near * 7.5),
            h.z + dot(h.yz, wideY * far * 2.4 + fineY * near * 7.5));
        float steep = max(length(slope), 1e-4);
        // 到这一层边缘的像素距离，里面为正
        float inside = (h.x - edge) / steep * zoom;
        vec2 uphill = slope / steep;

        ivec2 cell = ivec2((at - uGrid.xy) / uGrid.z);
        int isle = min(${ISLES - 1}, int(texelFetch(uOwner,
            clamp(cell, ivec2(0), textureSize(uOwner, 0) - 1), 0).r));
        float lift = uLift[isle];
        float away = uDim * (1.0 - lift);
        vec3 face = uTones[isle * ${LAYERS} + k];

        // 投影分两重：贴着纸边的一线深影，和散开的一片柔影
        float drop = (k == 0 ? 1.25 : 1.0) * (1.0 + lift) * uDpr;
        float facing = -dot(uphill, light);
        float close = smoothstep(-1.4, 1.2, (inside - facing * 1.5 * drop) / drop);
        float soft = smoothstep(-11.0, 7.0, (inside - facing * 5.5 * drop) / drop);
        float shade = (close * 0.2 + soft * 0.22) * mix(1.0, 1.9, uNight);
        float cover = clamp(inside + 0.5, 0.0, 1.0);
        vec3 umbra = mix(face * face * vec3(0.5, 0.48, 0.56), vec3(0.0), uNight * 0.75);
        float fall = shade * (1.0 - cover) * (1.0 - away * 0.6);
        ink = ink * (1.0 - fall) + umbra * fall;
        alpha = alpha * (1.0 - fall) + fall;

        // 纸的断面：受光一侧一线亮边，背光一侧略深
        float rim = smoothstep(1.9 * uDpr, 0.4 * uDpr, inside);
        float lit = max(0.0, facing);
        float back = max(0.0, -facing);
        vec3 top = face + rim * (lit * mix(0.5, 0.2, uNight) * (1.0 - face)
            - back * 0.045);
        top = mix(top, mix(vec3(0.97), vec3(0.16), uNight), away * 0.55);
        ink = mix(ink, top, cover);
        alpha = mix(alpha, 1.0, cover);
    }
    color = vec4(ink, alpha);
}`;

export interface Relief {
    /** 海平面，升高时岛屿沉下去 */
    sea: number;
    /** 有焦点时其余的岛退后多少 */
    dim: number;
    /** 每座岛抬起多少 */
    lift: Float32Array;
}

export interface Terrain {
    tint(tones: Tones[], night: boolean): void;
    load(field: Field): void;
    draw(sight: Sight, relief: Relief): void;
}

/** 固定的噪声，让纸的边缘像手裁的，而不是数学曲线；每次打开都一样 */
function specks(): Uint8Array {
    const out = new Uint8Array(GRAIN * GRAIN * 2);
    let seed = 7;
    for (let i = 0; i < out.length; i++) {
        seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
        out[i] = seed >> 16;
    }
    return out;
}

/** 每一大格附近的最高处。取样会被推歪、投影会伸出去，所以多看外面一圈 */
export function ceilingOf(field: Field): {
    cols: number;
    rows: number;
    data: Float32Array;
} {
    const cols = Math.ceil(field.cols / COARSE);
    const rows = Math.ceil(field.rows / COARSE);
    const peak = new Float32Array(cols * rows);
    for (let y = 0; y < field.rows; y++)
        for (let x = 0; x < field.cols; x++) {
            const at = (y >> 3) * cols + (x >> 3);
            const h = field.height[y * field.cols + x];
            if (h > peak[at]) peak[at] = h;
        }
    const data = new Float32Array(cols * rows);
    const ring = Math.ceil((CUT * 1.5 + 0.03) / (field.cell * COARSE)) + 1;
    for (let y = 0; y < rows; y++)
        for (let x = 0; x < cols; x++) {
            let most = 0;
            for (let j = -ring; j <= ring; j++)
                for (let i = -ring; i <= ring; i++) {
                    const u = x + i;
                    const v = y + j;
                    if (u < 0 || v < 0 || u >= cols || v >= rows) continue;
                    most = Math.max(most, peak[v * cols + u]);
                }
            data[y * cols + x] = most;
        }
    return { cols, rows, data };
}

export function createTerrain(gl: WebGL2RenderingContext): Terrain {
    const program = createProgram(gl, VERTEX, FRAGMENT);
    const height = createTexture(gl, gl.NEAREST, gl.CLAMP_TO_EDGE);
    const owner = createTexture(gl, gl.NEAREST, gl.CLAMP_TO_EDGE);
    const grain = createTexture(gl, gl.NEAREST, gl.REPEAT);
    const ceiling = createTexture(gl, gl.NEAREST, gl.CLAMP_TO_EDGE);
    const upload = (
        texture: WebGLTexture,
        inner: number,
        w: number,
        h: number,
        format: number,
        type: number,
        data: ArrayBufferView,
    ) => {
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texImage2D(gl.TEXTURE_2D, 0, inner, w, h, 0, format, type, data);
    };
    upload(grain, gl.RG8, GRAIN, GRAIN, gl.RG, gl.UNSIGNED_BYTE, specks());
    program.use();
    program.set({
        uLevels: LEVELS,
        uHeight: 0,
        uOwner: 1,
        uGrain: 2,
        uCeiling: 3,
    });
    let grid: readonly number[] = [0, 0, 1];
    return {
        tint(tones, night) {
            const list = tones
                .slice(0, ISLES)
                .flatMap(({ layers }) => layers.flat());
            program.use();
            if (list.length) program.set({ uTones: list });
            program.set({ uNight: night ? 1 : 0 });
        },
        load(field) {
            const { cols, rows } = field;
            grid = [field.left, field.top, field.cell];
            const top = ceilingOf(field);
            upload(height, gl.R16F, cols, rows, gl.RED, gl.FLOAT, field.height);
            upload(
                owner,
                gl.R8UI,
                cols,
                rows,
                gl.RED_INTEGER,
                gl.UNSIGNED_BYTE,
                field.owner,
            );
            upload(
                ceiling,
                gl.R16F,
                top.cols,
                top.rows,
                gl.RED,
                gl.FLOAT,
                top.data,
            );
        },
        draw(sight, relief) {
            program.use();
            [height, owner, grain, ceiling].forEach((texture, i) => {
                gl.activeTexture(gl.TEXTURE0 + i);
                gl.bindTexture(gl.TEXTURE_2D, texture);
            });
            gl.activeTexture(gl.TEXTURE0);
            program.set({
                ...sightUniforms(sight),
                uGrid: grid,
                uSea: relief.sea,
                uDim: relief.dim,
                uLift: relief.lift,
            });
            gl.drawArrays(gl.TRIANGLES, 0, 3);
        },
    };
}
