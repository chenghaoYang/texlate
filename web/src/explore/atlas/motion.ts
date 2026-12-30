// 逐帧推进的运动：弹簧带着速度，随时可以改目标或被手势接住；
// 透明度一类的量按指数逼近目标，不需要记速度。

export interface Motion {
    value: number;
    velocity: number;
    target: number;
}

export const still = (value: number): Motion => ({
    value,
    velocity: 0,
    target: value,
});

/**
 * 推进弹簧 dt 秒，返回是否还在动。用解析解，掉帧时也不会发散。
 * response 与 bounce 的含义同 motion/spring.ts；rest 是视为静止的距离。
 */
export function advance(
    m: Motion,
    dt: number,
    response: number,
    bounce = 0,
    rest = 1e-3,
): boolean {
    const omega = (2 * Math.PI) / response;
    const x = m.value - m.target;
    const v = m.velocity;
    if (Math.abs(x) < rest && Math.abs(v) < rest * omega) {
        m.value = m.target;
        m.velocity = 0;
        return false;
    }
    if (bounce <= 0) {
        const c = v + omega * x;
        const decay = Math.exp(-omega * dt);
        m.value = m.target + (x + c * dt) * decay;
        m.velocity = (v - omega * c * dt) * decay;
        return true;
    }
    const a = (1 - bounce) * omega;
    const d = omega * Math.sqrt(1 - (1 - bounce) ** 2);
    const decay = Math.exp(-a * dt);
    const cos = Math.cos(d * dt);
    const sin = Math.sin(d * dt);
    m.value = m.target + decay * (x * cos + ((v + a * x) / d) * sin);
    m.velocity = decay * (v * cos - ((a * v + omega * omega * x) / d) * sin);
    return true;
}

/** 一组数按时间常数 tau（秒）逼近各自目标，返回是否还在动 */
export function approach(
    values: Float32Array,
    targets: Float32Array,
    dt: number,
    tau: number,
): boolean {
    const rate = 1 - Math.exp(-dt / tau);
    let moving = false;
    for (let i = 0; i < values.length; i++) {
        const gap = targets[i] - values[i];
        if (gap === 0) continue;
        if (Math.abs(gap) < 0.004) values[i] = targets[i];
        else values[i] += gap * rate;
        moving = true;
    }
    return moving;
}

/** 慢入慢出，用于有固定时长的移动 */
export const glide = (t: number): number =>
    t < 0.5 ? 4 * t * t * t : 1 - (2 - 2 * t) ** 3 / 2;

export const clamp = (value: number, min: number, max: number): number =>
    Math.max(min, Math.min(max, value));

export const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
