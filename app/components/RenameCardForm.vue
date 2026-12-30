<template>
    <!-- The form a new card is typed into (NewCardForm), with the name the card
         has already in it. -->
    <form ref="form" @submit.prevent="submit">
        <textarea
            ref="field"
            v-model="draft"
            rows="2"
            maxlength="255"
            data-testid="rename-card-input"
            :aria-label="$t('renameCard')"
            class="form-control font-bold resize-none field-grows"
            @keydown.enter="onEnter"
            @keydown.esc.stop="emit('done')"
        />
        <div class="mt-2 flex gap-x-1">
            <input
                type="submit"
                :disabled="!draft.trim() || busy"
                class="bg-primary hover:bg-primary-hover cursor-pointer rounded-lg px-4 py-2 text-white disabled:opacity-60"
                :value="$t('save')"
            />
            <button
                type="button"
                :aria-label="$t('cancel')"
                @click="emit('done')"
                class="bg-primary/10 text-primary hover:bg-primary-hover cursor-pointer rounded-lg px-4 hover:text-white dark:bg-white/10 dark:text-white"
            >
                <X class="size-5" />
            </button>
        </div>
    </form>
</template>
<script setup lang="ts">
// A card's name, typed over where the card is. The board shows this in place of
// the card once "Rename card" was chosen from its menu.
import { X } from "@lucide/vue";

const props = defineProps({
    name: { type: String, default: "" },
    // Saves the new name. When it throws, the form stays with what was typed.
    save: {
        type: Function as PropType<(name: string) => Promise<unknown>>,
        required: true,
    },
});
// Saved, or given up: either way the card takes its place again.
const emit = defineEmits(["done"]);

const nuxtApp = useNuxtApp();
const form = ref<HTMLElement | null>(null);
const field = ref<HTMLTextAreaElement | null>(null);
const draft = ref(props.name);
const busy = ref(false);

onMounted(() => {
    field.value?.focus({ preventScroll: true });
    field.value?.select();
    // It is taller than the card was, so the last one in a column would have
    // its buttons below the edge. Not on the mind map, which does not scroll.
    if (form.value?.closest(".card-wrapper"))
        form.value.scrollIntoView({ block: "nearest" });
});

// Enter saves: a name is one line. While a word is still being composed (in
// Japanese, for example) it belongs to that.
const onEnter = (event: KeyboardEvent) => {
    if (event.isComposing) return;
    event.preventDefault();
    submit();
};

const submit = async () => {
    const name = draft.value.trim().replace(/\s*\n\s*/g, " ");
    if (!name || busy.value) return;
    if (name === props.name) return emit("done");
    busy.value = true;
    try {
        await props.save(name);
        emit("done");
    } catch (err) {
        console.error("Could not save the new name:", err);
        await nuxtApp.callHook("app:toast", { message: $t("error") });
    } finally {
        busy.value = false;
    }
};
</script>
