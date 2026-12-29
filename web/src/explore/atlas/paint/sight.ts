// 各着色器共用的一段：世界坐标落到画布的哪个位置。
// 每高一层纸就离眼睛近一点，平移时比下层多走一点。

export interface Sight {
    /** 画布尺寸，设备像素 */
    size: readonly [number, number];
    dpr: number;
    /** 镜头对准的世界坐标 */
    camera: readonly [number, number];
    /** 它落在画布上的位置，设备像素 */
    eye: readonly [number, number];
    /** 每单位世界坐标的设备像素数 */
    scale: number;
    /** 每层纸的透视量 */
    depth: number;
}

export const SIGHT = `
uniform vec2 uSize;
uniform vec2 uCamera;
uniform vec2 uEye;
uniform float uScale;
uniform float uDpr;
uniform float uDepth;
vec2 project(vec3 at) {
    return uEye + (at.xy - uCamera) * uScale * (1.0 + uDepth * at.z);
}
vec4 toClip(vec2 pixel) {
    return vec4(pixel.x / uSize.x * 2.0 - 1.0, 1.0 - pixel.y / uSize.y * 2.0, 0.0, 1.0);
}`;

export const sightUniforms = (sight: Sight) => ({
    uSize: sight.size,
    uCamera: sight.camera,
    uEye: sight.eye,
    uScale: sight.scale,
    uDpr: sight.dpr,
    uDepth: sight.depth,
});
