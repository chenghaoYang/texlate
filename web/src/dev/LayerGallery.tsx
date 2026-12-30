// 对话框与提示条 —— 一层层打开来核对：提示条、菜单和小面板都该画进最上面那个对话框，
// 点得到；关掉一层后焦点回到打开它的按钮。

import { createSignal } from "solid-js";
import Dialog, { ConfirmDialog } from "../components/Dialog";
import ToastHost from "../components/ToastHost";
import { toast } from "../stores/toastStore";
import { showMenu } from "../ui/menu";
import Popover from "../ui/Popover";

const undo = { label: "撤销", onClick: () => toast.note("已撤销") };

function Toasts() {
    return (
        <>
            <button
                type="button"
                class="ui-pill lg"
                onClick={() => toast.ok("已加入稍后读", { action: undo })}
            >
                做成了
            </button>
            <button
                type="button"
                class="ui-pill lg"
                onClick={() => toast.err("没有保存，磁盘已满")}
            >
                没做成
            </button>
            <button
                type="button"
                class="ui-pill lg"
                onClick={() => toast.note("已经在论文库里了")}
            >
                告诉一声
            </button>
            <button
                type="button"
                class="ui-pill lg"
                onClick={() => {
                    const key = "gallery-link";
                    toast.push({
                        kind: "wait",
                        text: "正在重新连接",
                        key,
                        ttl: Infinity,
                    });
                    setTimeout(() => toast.ok("已经连上", { key }), 2000);
                }}
            >
                等结果，两秒后换掉
            </button>
        </>
    );
}

export default function LayerGallery() {
    const [form, setForm] = createSignal(false);
    const [confirm, setConfirm] = createSignal(false);
    const [busy, setBusy] = createSignal(false);
    const [error, setError] = createSignal<string>();
    const [pop, setPop] = createSignal(false);
    let anchor: HTMLButtonElement | undefined;
    let name: HTMLInputElement | undefined;
    const row = { display: "flex", "flex-wrap": "wrap", gap: "14px" } as const;
    return (
        <>
            <p class="ui-note" style={{ margin: "0 0 12px" }}>
                陈列页没有侧栏，提示条仍按有侧栏时的内容区居中，所以看上去偏右。
            </p>
            <div style={row}>
                <Toasts />
                <button
                    type="button"
                    class="ui-pill lg"
                    onClick={() => setForm(true)}
                >
                    填表的对话框
                </button>
                <button
                    type="button"
                    class="ui-pill lg"
                    onClick={() => {
                        setError(undefined);
                        setConfirm(true);
                    }}
                >
                    确认
                </button>
            </div>
            <Dialog
                open={form()}
                onClose={() => setForm(false)}
                form
                class="tx-confirm"
                ariaLabel="新建分组"
                first={() => name}
            >
                <h3 class="tx-confirm-title">新建分组</h3>
                <p class="tx-confirm-desc">点外面不会关，Esc 或按钮才关。</p>
                <input
                    ref={(el) => (name = el)}
                    aria-label="分组名称"
                    placeholder="分组名称"
                    style={{ width: "100%", "margin-top": "14px" }}
                />
                <div style={{ ...row, margin: "16px 0" }}>
                    <button
                        ref={(el) => (anchor = el)}
                        type="button"
                        class="ui-pill lg"
                        onClick={() => setPop(true)}
                    >
                        小面板
                    </button>
                    <button
                        type="button"
                        class="ui-pill lg"
                        onClick={(e) =>
                            showMenu(e.currentTarget, [
                                { label: "高效推理", run: () => {} },
                                { label: "视频理解", run: () => {} },
                            ])
                        }
                    >
                        菜单
                    </button>
                    <Toasts />
                </div>
                <div class="tx-dialog-foot">
                    <button
                        type="button"
                        class="btn-ghost"
                        onClick={() => setForm(false)}
                    >
                        取消
                    </button>
                    <button
                        type="button"
                        class="btn-primary"
                        onClick={() => setForm(false)}
                    >
                        新建
                    </button>
                </div>
            </Dialog>
            <Popover
                open={pop()}
                onClose={() => setPop(false)}
                anchor={() => anchor}
                label="小面板"
            >
                <p class="ui-note">按 Esc 只收这个小面板，对话框还在。</p>
            </Popover>
            <ConfirmDialog
                open={confirm()}
                title="永久删除这篇论文？"
                description="译文、PDF 与阅读记录会一起删除，不能恢复。"
                confirmLabel={error() ? "再试一次" : "永久删除"}
                danger
                busy={busy()}
                error={error()}
                onConfirm={() => {
                    setBusy(true);
                    setTimeout(() => {
                        setBusy(false);
                        if (error()) setConfirm(false);
                        else setError("没有删掉，文件正在被别的程序使用。");
                    }, 1200);
                }}
                onCancel={() => setConfirm(false)}
            />
            <ToastHost />
        </>
    );
}
