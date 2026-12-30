import { defineConfig, type Plugin } from "vitest/config";
import solid from "vite-plugin-solid";
import {
    cpSync,
    createReadStream,
    existsSync,
    readdirSync,
    readFileSync,
    statSync,
    writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Connect } from "vite";
import { exploreFixtures } from "./fixtures/server.ts";

const require = createRequire(import.meta.url);
const rootDir = path.dirname(fileURLToPath(import.meta.url));
const pdfjsDir = path.dirname(require.resolve("pdfjs-dist/package.json"));

function pdfjsAssetsMiddleware(dir: string): Connect.NextHandleFunction {
    return (req, res, next) => {
        const mm = req.url?.match(
            /^\/pdfjs\/(cmaps|standard_fonts|wasm)\/(.+)$/,
        );
        if (!mm) return next();
        const file = path.join(dir, mm[1], path.basename(mm[2]));
        if (!existsSync(file) || !statSync(file).isFile()) {
            res.writeHead(404);
            res.end();
            return;
        }
        res.writeHead(200, { "content-type": "application/octet-stream" });
        createReadStream(file).pipe(res);
    };
}

/** build 收尾：pdfjs 静态资源进 dist/pdfjs/ + 依赖许可证汇总 */
function pdfjsAssetsPlugin(): Plugin {
    return {
        name: "texlate-pdfjs-assets",
        apply: "build",
        closeBundle() {
            const out = path.join(rootDir, "dist/pdfjs");
            for (const dir of ["cmaps", "standard_fonts", "wasm"]) {
                cpSync(path.join(pdfjsDir, dir), path.join(out, dir), {
                    recursive: true,
                });
            }
            writeFileSync(
                path.join(rootDir, "dist/THIRD_PARTY_LICENSES.txt"),
                collectLicenses(),
            );
        },
    };
}

function collectLicenses(): string {
    const pkg = JSON.parse(
        readFileSync(path.join(rootDir, "package.json"), "utf8"),
    ) as {
        dependencies?: Record<string, string>;
    };
    let out =
        "TeXlate Web — Third-Party Licenses\n==================================\n";
    for (const name of new Set(Object.keys(pkg.dependencies ?? {}))) {
        try {
            const dir = path.dirname(require.resolve(`${name}/package.json`));
            const meta = JSON.parse(
                readFileSync(path.join(dir, "package.json"), "utf8"),
            ) as {
                version: string;
                license?: string;
            };
            const licFile = readdirSync(dir).find((f) =>
                /^licen[sc]e/i.test(f),
            );
            out += `\n## ${name}@${meta.version} — ${meta.license ?? "unknown"}\n\n`;
            if (licFile)
                out +=
                    readFileSync(path.join(dir, licFile), "utf8").trim() + "\n";
        } catch {
            /* 解析不到就跳过该依赖 */
        }
    }
    const notes = (file: string) => readFileSync(path.join(rootDir, file), "utf8");
    return (
        out +
        "\n## Fonts\n\n" +
        notes("FONTS.txt") +
        "\n## Interface and reading palettes\n\n" +
        notes("PALETTES.txt")
    );
}

function pdfjsDevAssets(): Plugin {
    return {
        name: "texlate-pdfjs-dev-assets",
        apply: "serve",
        configureServer(server) {
            server.middlewares.use(pdfjsAssetsMiddleware(pdfjsDir));
        },
    };
}

/** KaTeX 字体只留 woff2（es2022 现代浏览器命中即停，ttf/woff 从未被请求） */
function katexWoff2Only(): Plugin {
    return {
        name: "texlate-katex-woff2-only",
        apply: "build",
        generateBundle(_opts, bundle) {
            for (const key of Object.keys(bundle)) {
                if (/KaTeX_.*\.(?:ttf|woff)$/.test(key)) delete bundle[key];
            }
        },
    };
}

/**
 * 内置中文字体的分片表。字还没到时宁可空着几十毫秒，也不先露出另一款字再换掉；
 * 思源宋体的 extra 一片有 6.5 MB，全是生僻字和符号，不带，由系统宋体补上。
 */
function slicedFonts(): Plugin {
    return {
        name: "texlate-sliced-fonts",
        enforce: "pre",
        transform(code, id) {
            if (!/(noto-serif-sc|lxgw-wenkai).*\.css/.test(id)) return;
            return code
                .replace(/@font-face\s*\{[^}]*-extra-[^}]*\}/g, "")
                .replace(/font-display:\s*swap/g, "font-display: block");
        },
    };
}

const API_TARGET = process.env.VITE_API_TARGET ?? "http://127.0.0.1:8765";

export default defineConfig({
    plugins: [
        solid(),
        slicedFonts(),
        exploreFixtures(),
        pdfjsDevAssets(),
        katexWoff2Only(),
        pdfjsAssetsPlugin(),
    ],
    server: {
        port: 5199,
        strictPort: true,
        proxy: {
            "/api": {
                target: API_TARGET,
                changeOrigin: true,
                configure(proxy) {
                    proxy.on("proxyReq", (req) => {
                        req.setHeader("origin", API_TARGET);
                    });
                },
            },
        },
    },
    build: {
        target: "es2022",
        chunkSizeWarningLimit: 1100,
        rolldownOptions: {
            output: {
                codeSplitting: {
                    groups: [
                        {
                            name: "mathml-to-latex",
                            test: /node_modules[\\/]mathml-to-latex[\\/]/,
                        },
                    ],
                },
            },
        },
    },
    test: {
        environment: "node",
        include: ["src/**/*.test.{ts,tsx}"],
        setupFiles: ["src/test/setup.ts"],
        // 逐帧推进动画的用例在机器很忙时要好几秒；真的卡死照样会失败，只是晚一点
        testTimeout: 20_000,
    },
});
