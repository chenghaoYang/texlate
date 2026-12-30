import { ErrorBoundary, lazy, Show } from "solid-js";
import { Dynamic, render } from "solid-js/web";
import App from "./App";
import ErrorFallback from "./components/ErrorFallback";
import { publishSprings } from "./motion/spring";
import { prefetchReader, preloadReaderData } from "./prefetch";
import { readerTaskIdOfHash } from "./router";
import { stylesReady } from "./styled";
import { publishType } from "./typography/publish";
import "./styles/app.css";

publishSprings(document.documentElement);
publishType(document.documentElement);

// 一打开就是一篇论文：不等界面画好，先去取阅读器的代码和这一篇
const paper = readerTaskIdOfHash(location.hash);
if (paper) {
    prefetchReader();
    preloadReaderData(paper);
}

/** #/gallery 只在开发环境可用，构建时整段移除 */
const Gallery =
    import.meta.env.DEV && location.hash.startsWith("#/gallery")
        ? lazy(() => import("./dev/Gallery"))
        : undefined;

const start = () =>
    render(
        () => (
            <ErrorBoundary
                fallback={(err, reset) => (
                    <ErrorFallback err={err} reset={reset} />
                )}
            >
                <Show when={Gallery} fallback={<App />}>
                    {(Page) => <Dynamic component={Page()} />}
                </Show>
            </ErrorBoundary>
        ),
        document.getElementById("app")!,
    );
void stylesReady().then(start);
