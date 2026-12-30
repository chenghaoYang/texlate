// About —— 应用的版本，以及本机服务的近况。应用与服务各有版本号：在 Mac 应用里写应用的，
// 在浏览器里没有应用，写服务的。

import { createSignal, onMount, Show } from "solid-js";
import { t } from "../i18n";
import { ago, keepTime } from "../library/when";
import { tell } from "../shell/native";
import { Group, Row } from "./form";
import { askService, service } from "./service";
import { s } from "./strings";

export default function About() {
    askService();
    keepTime();
    /** 问到之前是 undefined；不在应用里，或应用太旧答不上来时是 null */
    const [app, setApp] = createSignal<string | null>();
    onMount(async () => setApp((await tell("version")) ?? null));
    const version = () => {
        if (app() === undefined) return undefined;
        const now = service();
        const name =
            app() !== null
                ? s.appVersion(app()!)
                : now && s.serviceVersion(now.version);
        return name && (now?.commit ? name + s.build(now.commit) : name);
    };
    return (
        <>
            <header class="set-about" data-setting="version">
                <img src="/icon-192.png" width="84" height="84" alt="" />
                <div>
                    <h2>{t.appName}</h2>
                    <p>{s.tagline}</p>
                    <Show when={version()}>
                        <p class="set-version">{version()}</p>
                    </Show>
                </div>
            </header>
            <Show when={service() !== undefined}>
                <Group title={s.service}>
                    <Row
                        label={s.serviceName}
                        alert={!service()}
                        note={
                            service()
                                ? s.startedAt(
                                      ago(Date.parse(service()!.started_at)),
                                  )
                                : s.serviceDown
                        }
                    />
                </Group>
            </Show>
        </>
    );
}
