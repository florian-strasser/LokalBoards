<template>
    <div class="w-full space-y-4 text-left">
        <h2 class="text-4xl text-dark dark:text-white text-center mb-4">
            {{ $t("moveCard") }}
        </h2>

        <label class="block">
            <span class="text-gray text-sm">{{ $t("moveCardArea") }}</span>
            <select v-model="moveAreaId" class="form-control mt-1 w-full">
                <option
                    v-for="area in props.areas"
                    :key="area.id"
                    :value="area.id"
                >
                    {{ area.name }}
                </option>
            </select>
        </label>

        <!-- Nothing to choose between in an empty area: there is one
             place the card can land, so the question is not asked. -->
        <div v-if="moveTargets.length">
            <span class="text-gray text-sm">{{
                $t("moveCardPosition")
            }}</span>
            <div class="mt-1 flex flex-wrap gap-2">
                <button
                    v-for="option in movePlacements"
                    :key="option"
                    type="button"
                    @click="movePlacement = option"
                    class="cursor-pointer rounded-lg px-4 py-2 text-sm transition-colors"
                    :class="
                        movePlacement === option
                            ? 'bg-primary text-white'
                            : 'bg-primary/10 text-primary hover:bg-primary/20 dark:bg-white/10 dark:text-white dark:hover:bg-white/20'
                    "
                >
                    {{ $t(placementLabels[option]) }}
                </button>
            </div>
            <select
                v-if="movePlacement === 'after'"
                v-model="moveAfterId"
                class="form-control mt-2 w-full"
            >
                <option
                    v-for="target in moveTargets"
                    :key="target.id"
                    :value="target.id"
                >
                    {{ target.name }}
                </option>
            </select>
        </div>

        <div class="flex gap-2 pt-2">
            <button
                type="button"
                @click="emit('cancel')"
                class="button grow cursor-pointer rounded-lg bg-primary/10 px-6 py-3 text-center text-primary hover:bg-primary/20 dark:bg-white/10 dark:text-white dark:hover:bg-white/20"
            >
                {{ $t("cancel") }}
            </button>
            <button
                type="button"
                @click="submitMove"
                class="button grow cursor-pointer rounded-lg bg-primary px-6 py-3 text-center text-white hover:bg-primary-hover"
            >
                {{ $t("moveCard") }}
            </button>
        </div>
    </div>
</template>
<script setup lang="ts">
// Where a card should go, asked for without dragging it: which area, and where
// in it. The open card shows this in its own dialog, and the board shows it
// from the menu a right click on a card opens. Mounted afresh each time, so it
// always starts from where the card is.
const props = defineProps({
    card: Object,
    areas: { type: Array as PropType<any[]>, default: () => [] },
    // The board's cards by area, for the position to be chosen among.
    cardsByArea: { type: Object, default: () => ({}) },
});
const emit = defineEmits(["moved", "cancel"]);

const moveAreaId = ref<number | null>(Number(props.card?.area) || null);
const movePlacement = ref<"top" | "bottom" | "after">("bottom");
const moveAfterId = ref<number | null>(null);
const placementLabels = {
    top: "moveCardTop",
    bottom: "moveCardBottom",
    after: "moveCardAfter",
};

// What is already in the destination, without the card being moved — the list
// the chosen position is an index into, whichever area it ends up in.
const moveTargets = computed(() => {
    const list = props.cardsByArea?.[moveAreaId.value as any] ?? [];
    return list.filter((card: any) => Number(card.id) !== Number(props.card?.id));
});

const movePlacements = ["top", "bottom", "after"] as const;

// "After" needs something to be after: the first card in the destination unless
// one has already been chosen, so the select is never sitting on nothing.
watch(movePlacement, (placement) => {
    if (placement === "after" && moveAfterId.value === null) {
        moveAfterId.value = moveTargets.value[0]?.id ?? null;
    }
});

// Picking another area invalidates a card chosen from the previous one, and an
// empty destination has no position to choose.
watch(moveAreaId, () => {
    moveAfterId.value = moveTargets.value[0]?.id ?? null;
    if (!moveTargets.value.length) movePlacement.value = "bottom";
});

const submitMove = () => {
    const targets = moveTargets.value;
    let newIndex = targets.length;
    if (movePlacement.value === "top") {
        newIndex = 0;
    } else if (movePlacement.value === "after") {
        const at = targets.findIndex(
            (card: any) => Number(card.id) === Number(moveAfterId.value),
        );
        newIndex = at < 0 ? targets.length : at + 1;
    }
    emit("moved", {
        cardId: Number(props.card?.id),
        fromAreaId: Number(props.card?.area),
        toAreaId: Number(moveAreaId.value),
        newIndex,
    });
};
</script>
