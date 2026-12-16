<template>
    <!-- A number whose digits slide when they change, and whose columns come
         and go with the length of the figure. Taken from LokalTransfer. -->
    <span class="inline-flex flex-row-reverse tabular-nums" :aria-label="String(value)">
        <AnimatePresence :initial="false">
            <!-- Only as wide as its digits: a reserved but empty column would
                 push a single digit off the centre of the ring. -->
            <Motion
                v-for="slot in count"
                :key="slot"
                as="span"
                class="relative inline-block overflow-hidden"
                style="height: 1.1em"
                aria-hidden="true"
                :initial="{ width: 0, opacity: 0 }"
                :animate="{ width: SLOT_WIDTH, opacity: 1 }"
                :exit="{ width: 0, opacity: 0 }"
                :transition="TRANSITION"
            >
                <AnimatePresence :initial="false">
                    <Motion
                        :key="charAt(slot)"
                        as="span"
                        class="absolute inset-0 flex items-center justify-center"
                        :initial="{ y: '110%', opacity: 0 }"
                        :animate="{ y: '0%', opacity: 1 }"
                        :exit="{ y: '-110%', opacity: 0 }"
                        :transition="TRANSITION"
                        >{{ charAt(slot) }}</Motion
                    >
                </AnimatePresence>
            </Motion>
        </AnimatePresence>
    </span>
</template>
<script setup lang="ts">
// Columns are counted from the right, so the ones column stays the ones column
// as the number gains a digit: keyed from the left, 9 → 10 would slide every
// digit rather than bring in the tens. The digits are hidden from a screen
// reader, which hears the whole number from the label instead.
import { AnimatePresence, Motion } from "motion-v";

const props = defineProps<{ value: number }>();

// One tabular figure, animated so that a column going away carries its digit
// out with it.
const SLOT_WIDTH = "1ch";
// Stiff and well damped: a figure that wobbled would read as an estimate.
const TRANSITION = { type: "spring" as const, stiffness: 380, damping: 32, mass: 0.7 };

const text = computed(() => String(Math.max(0, Math.round(props.value))));
const count = computed(() => text.value.length);

/** The character in a column, counting 1 from the right. */
const charAt = (slot: number) => text.value[text.value.length - slot] ?? "";
</script>
