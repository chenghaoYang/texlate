import { ErrorBoundary, lazy, Show } from "solid-js";
import { Dynamic, render } from "solid-js/web";
import App from "./App";
import ErrorFallback from "./components/ErrorFallback";
import { publishSprings } from "./motion/spring";
import { stylesReady } from "./styled";
import { publishType } from "./typography/publish";
import "./styles/app.css";

publishSprings(document.documentElement);
publishType(document.documentElement);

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
