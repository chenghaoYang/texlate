// 没读到时整块的说明。服务恢复后会自己重读，按钮留给不想等的人。

import { Empty } from "../ui/controls";
import { s } from "./strings";

export default function Unloaded(props: {
    title: string;
    why: string;
    onRetry(): void;
}) {
    return (
        <div role="alert">
            <Empty title={props.title} text={props.why}>
                <button
                    type="button"
                    class="ui-pill lg"
                    onClick={() => props.onRetry()}
                >
                    {s.retry}
                </button>
            </Empty>
        </div>
    );
}
