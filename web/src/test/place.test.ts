// @vitest-environment jsdom
// 焦点停着的按钮没有了或不能用了，要停在附近，不能掉回页面开头。

import { beforeEach, describe, expect, it } from "vitest";
import { holdPlace } from "../ui/place";

const at = (id: string) => document.getElementById(id) as HTMLButtonElement;
const now = () => document.activeElement?.id;

beforeEach(() => {
    document.body.innerHTML = `
        <nav><a id="library" href="#">论文库</a></nav>
        <main>
            <button id="one">一</button>
            <button id="roving" tabindex="-1">方向键才到得了</button>
            <button id="two">二</button>
            <button id="three">三</button>
        </main>`;
});

describe("回到原处", () => {
    it("原来的按钮还在，就停在它上面，哪怕中途焦点去过别处", () => {
        at("two").focus();
        const goBack = holdPlace();
        at("library").focus();
        goBack();
        expect(now()).toBe("two");
    });

    it("它没有了或不能用了，停在后面最近的一个；后面没有就往前找", () => {
        at("one").focus();
        let goBack = holdPlace();
        at("one").remove();
        goBack();
        expect(now()).toBe("two");

        goBack = holdPlace();
        at("two").disabled = true;
        goBack();
        expect(now()).toBe("three");

        at("two").disabled = false;
        goBack = holdPlace();
        at("three").remove();
        goBack();
        expect(now()).toBe("two");
    });

    it("整块地方都换掉了，不跳到侧栏去", () => {
        at("one").focus();
        const goBack = holdPlace();
        document
            .querySelector("main")!
            .replaceWith(document.createElement("main"));
        goBack();
        expect(document.activeElement).toBe(document.body);
    });

    it("用鼠标点的，本来就没有焦点，不替人停到哪里", () => {
        const goBack = holdPlace();
        goBack();
        expect(document.activeElement).toBe(document.body);
    });
});
