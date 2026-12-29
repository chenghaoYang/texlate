// WebGL 的薄封装：编译、查位置、按名字写参数。

type Value = number | readonly number[] | Float32Array;

export interface Program {
    use(): void;
    /** 按 GLSL 类型写入；着色器里没有用到的名字忽略 */
    set(values: Record<string, Value>): void;
}

const shader = (gl: WebGL2RenderingContext, type: number, source: string) => {
    const it = gl.createShader(type)!;
    gl.shaderSource(it, `#version 300 es\n${source}`);
    gl.compileShader(it);
    return it;
};

export function createProgram(
    gl: WebGL2RenderingContext,
    vertex: string,
    fragment: string,
): Program {
    const program = gl.createProgram()!;
    const parts = [
        shader(gl, gl.VERTEX_SHADER, vertex),
        shader(gl, gl.FRAGMENT_SHADER, fragment),
    ];
    for (const part of parts) gl.attachShader(program, part);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost())
        throw new Error(
            [
                gl.getProgramInfoLog(program),
                ...parts.map((part) => gl.getShaderInfoLog(part)),
            ]
                .filter(Boolean)
                .join("\n"),
        );
    const slots = new Map<
        string,
        { type: number; at: WebGLUniformLocation | null }
    >();
    const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) as number;
    for (let i = 0; i < count; i++) {
        const { name, type } = gl.getActiveUniform(program, i)!;
        slots.set(name.replace(/\[0\]$/, ""), {
            type,
            at: gl.getUniformLocation(program, name),
        });
    }
    return {
        use: () => gl.useProgram(program),
        set(values) {
            for (const [name, value] of Object.entries(values)) {
                const slot = slots.get(name);
                if (!slot) continue;
                const list = typeof value === "number" ? [value] : value;
                if (slot.type === gl.FLOAT) gl.uniform1fv(slot.at, list);
                else if (slot.type === gl.FLOAT_VEC2)
                    gl.uniform2fv(slot.at, list);
                else if (slot.type === gl.FLOAT_VEC3)
                    gl.uniform3fv(slot.at, list);
                else if (slot.type === gl.FLOAT_VEC4)
                    gl.uniform4fv(slot.at, list);
                else gl.uniform1i(slot.at, list[0]);
            }
        },
    };
}

export function createTexture(
    gl: WebGL2RenderingContext,
    filter: number,
    wrap: number,
): WebGLTexture {
    const texture = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
    return texture;
}
