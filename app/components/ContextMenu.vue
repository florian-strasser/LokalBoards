<template>
    <Teleport to="body">
        <template v-if="entries.length">
            <!-- The same full-screen catcher ActionMenu has: a click anywhere
                 outside closes the menu and does nothing else. -->
            <div
                class="fixed inset-0 z-40"
                @click="close()"
                @contextmenu.prevent="openElsewhere"
            ></div>
            <div
                ref="panel"
                role="menu"
                tabindex="-1"
                :style="style"
                class="fixed z-50 min-w-52 rounded-xl border border-gray/15 bg-white p-1 shadow-lg focus:outline-none dark:border-white/15 dark:bg-slate"
                @contextmenu.prevent
            >
                <button
                    v-for="entry in entries"
                    :key="entry.label"
                    type="button"
                    role="menuitem"
                    tabindex="-1"
                    class="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-dark focus:outline-none dark:text-white"
                    :class="
                        entry.destructive
                            ? 'hover:bg-primary-hover/10 hover:text-primary-hover focus:bg-primary-hover/10 focus:text-primary-hover'
                            : 'hover:bg-primary/10 hover:text-primary focus:bg-primary/10 focus:text-primary'
                    "
                    @click="choose(entry)"
                >
                    <component :is="entry.icon" class="size-4 shrink-0" />
                    {{ entry.label }}
                </button>
            </div>
        </template>
    </Teleport>
</template>
<script setup lang="ts">
// The menu a right click opens, where the pointer is.
//
// One per page rather than one per tile: whoever holds the tiles calls
// `open(event, entries)` from their `contextmenu` event and says what is in it.
// Everything it offers has to be reachable another way too — a phone has no
// right click — so it is a shortcut to what the ⋮ menus and the card already
// do, never the only way to something.
import type { Component } from "vue";

export interface ContextMenuEntry {
    label: string;
    icon: Component;
    /** Deleting or leaving: the deeper shade the other menus use for it. */
    destructive?: boolean;
    onSelect: () => void;
}

// Shallow, because the entries carry components (their icons).
const entries = shallowRef<ContextMenuEntry[]>([]);
const panel = ref<HTMLElement | null>(null);
const style = ref<Record<string, string>>({});
// Where the keyboard was, to give it back on Escape.
let before: HTMLElement | null = null;

const MARGIN = 8;

const open = async (event: MouseEvent, items: ContextMenuEntry[]) => {
    // Shift asks for the browser's own menu, for a link's "open in new tab" or
    // the inspector. Firefox does this by itself; this makes it so everywhere.
    if (!items.length || event.shiftKey) return;
    // A long press on a touch screen sends this event as well, and there it is
    // how a tile is picked up to be dragged.
    if ((event as PointerEvent).pointerType === "touch") return;
    event.preventDefault();

    before = document.activeElement as HTMLElement | null;
    const { clientX: x, clientY: y } = event;
    style.value = { left: `${x}px`, top: `${y}px` };
    entries.value = items;
    await nextTick();

    const menu = panel.value;
    if (!menu) return;
    // Kept on screen: pushed in from the right edge, and opened upwards when
    // there is no room below.
    const { clientWidth, clientHeight } = document.documentElement;
    const left = Math.min(x, clientWidth - menu.offsetWidth - MARGIN);
    const top =
        y + menu.offsetHeight + MARGIN > clientHeight
            ? y - menu.offsetHeight
            : y;
    style.value = {
        left: `${Math.max(left, MARGIN)}px`,
        top: `${Math.max(top, MARGIN)}px`,
    };
    menu.focus({ preventScroll: true });
};

const close = () => {
    entries.value = [];
};

const choose = (entry: ContextMenuEntry) => {
    close();
    entry.onSelect();
};

// A right click beside the menu closes it and opens the one for whatever is
// there, the way a desktop does it: the catcher took the event, so once it is
// gone the event is sent on to what was underneath.
const openElsewhere = async (event: MouseEvent) => {
    close();
    await nextTick();
    const { clientX, clientY } = event;
    document.elementFromPoint(clientX, clientY)?.dispatchEvent(
        new MouseEvent("contextmenu", {
            bubbles: true,
            cancelable: true,
            button: 2,
            clientX,
            clientY,
        }),
    );
};

const onKey = (event: KeyboardEvent) => {
    if (!entries.value.length) return;
    if (event.key === "Escape" || event.key === "Tab") {
        event.preventDefault();
        event.stopPropagation();
        close();
        before?.focus?.({ preventScroll: true });
        return;
    }
    const buttons = Array.from(panel.value?.querySelectorAll("button") ?? []);
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next = {
        ArrowDown: (at + 1) % buttons.length,
        ArrowUp: (at <= 0 ? buttons.length : at) - 1,
        Home: 0,
        End: buttons.length - 1,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    buttons[next]?.focus();
};

// It hangs where the pointer was, so it goes when what is under it moves.
onMounted(() => {
    document.addEventListener("keydown", onKey, true);
    window.addEventListener("scroll", close, { passive: true, capture: true });
    window.addEventListener("resize", close, { passive: true });
});
onBeforeUnmount(() => {
    document.removeEventListener("keydown", onKey, true);
    window.removeEventListener("scroll", close, true);
    window.removeEventListener("resize", close);
});

defineExpose({ open });
</script>
