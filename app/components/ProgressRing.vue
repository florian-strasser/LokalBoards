<template>
    <!-- How far an upload has come, as a ring that fills. Taken from
         LokalTransfer, where it does the same for a transfer. -->
    <div
        class="relative"
        :style="{ width: `${size}px`, height: `${size}px` }"
        role="progressbar"
        aria-valuemin="0"
        aria-valuemax="100"
        :aria-valuenow="value"
        :aria-label="label"
    >
        <svg :viewBox="`0 0 ${size} ${size}`" class="size-full -rotate-90" aria-hidden="true">
            <!-- The track, a full circle, so the arc always has something to be a
                 fraction of. -->
            <circle
                :cx="centre"
                :cy="centre"
                :r="radius"
                fill="none"
                :stroke-width="stroke"
                stroke="currentColor"
                class="text-dark/10 dark:text-white/10"
            />
            <!-- The arc: the same circle, its dash as long as the whole way round
                 and pushed back by what is still to go, so it is drawn along the
                 track rather than kept in register with it. -->
            <Motion
                as="circle"
                :cx="centre"
                :cy="centre"
                :r="radius"
                fill="none"
                :stroke-width="stroke"
                stroke="currentColor"
                stroke-linecap="round"
                class="text-primary"
                :style="{ strokeDasharray: circumference, strokeDashoffset: offset }"
            />
        </svg>
        <div class="absolute inset-0 flex items-center justify-center">
            <span
                class="flex items-baseline font-semibold tracking-tight text-dark dark:text-white"
                :style="{ fontSize: `${size / 4}px` }"
            >
                <AnimatedNumber :value="value" />
                <span class="ml-0.5 text-[0.5em] text-gray">%</span>
            </span>
        </div>
    </div>
</template>
<script setup lang="ts">
// It springs to each reading rather than easing between them: progress arrives
// in pieces, and a smooth tween would draw readings nobody reported. Once it
// has filled — drawn, not only reported — it says so with `full`, which is
// when the upload view moves on.
import { Motion, useMotionValue, useSpring, useTransform } from "motion-v";

const props = withDefaults(
    defineProps<{ modelValue: number; label?: string; size?: number; stroke?: number }>(),
    { label: "", size: 132, stroke: 10 },
);
const emit = defineEmits<{ full: [] }>();

// Within 0–100: anything else would draw an arc longer than its track.
const value = computed(() => {
    const number = Math.round(Number(props.modelValue));
    return Number.isFinite(number) ? Math.min(100, Math.max(0, number)) : 0;
});

// Inset by half the stroke, or the viewBox clips the arc at its thickest.
const centre = computed(() => props.size / 2);
const radius = computed(() => props.size / 2 - props.stroke / 2);
const circumference = computed(() => 2 * Math.PI * radius.value);

// `useSpring` follows a motion value, not a Vue ref: given a computed it reads
// it once and never hears of a change.
const target = useMotionValue(value.value);
const spring = useSpring(target, { stiffness: 160, damping: 26, mass: 0.8 });

// Backwards is a new start, not progress lost, so a fall snaps and only a rise
// springs. Both the target and the spring's own position have to jump.
watch(value, (now, before) => {
    if (now < before) {
        target.jump(now);
        spring.jump(now);
    } else {
        target.set(now);
    }
});
const offset = useTransform(spring, (v) => circumference.value * (1 - v / 100));

// The spring is damped past the point of overshooting, so it creeps up on 100
// and never passes it; close enough is full.
let told = false;
const stop = spring.on("change", (v) => {
    if (!told && value.value === 100 && v >= 99.8) {
        told = true;
        emit("full");
    }
});
onBeforeUnmount(stop);
</script>
