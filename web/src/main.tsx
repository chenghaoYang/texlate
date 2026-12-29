import { ErrorBoundary, lazy, Show } from "solid-js";
import { Dynamic, render } from "solid-js/web";
import App from "./App";
import ErrorFallback from "./components/ErrorFallback";
import { t } from "./i18n";
import { publishSprings } from "./motion/spring";
import "./styles/app.css";

publishSprings(document.documentElement);
document.title = `${t.appName} — ${t.tagline}`;

/** #/gallery 只在开发环境可用，构建时整段移除 */
const Gallery =
    import.meta.env.DEV && location.hash.startsWith("#/gallery")
        ? lazy(() => import("./dev/Gallery"))
        : undefined;

render(
    () => (
        <ErrorBoundary
            fallback={(err, reset) => <ErrorFallback err={err} reset={reset} />}
        >
            <Show when={Gallery} fallback={<App />}>
                {(Page) => <Dynamic component={Page()} />}
            </Show>
        </ErrorBoundary>
    ),
    document.getElementById("app")!,
);
