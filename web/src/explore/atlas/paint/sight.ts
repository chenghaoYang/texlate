// 各着色器共用的一段：世界坐标落到画布的哪个位置。
// 推着走时上面的纸慢半拍，一层比一层多错开 slant；停稳后是零，画出来就在排好的地方。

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
    /** 每高一层纸错开多少，设备像素 */
    slant: readonly [number, number];
}

export const SIGHT = `
uniform vec2 uSize;
uniform vec2 uCamera;
uniform vec2 uEye;
uniform float uScale;
uniform float uDpr;
uniform vec2 uSlant;
vec2 project(vec3 at) {
    return uEye + (at.xy - uCamera) * uScale + uSlant * at.z;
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
    uSlant: sight.slant,
});
