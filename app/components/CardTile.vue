<template>
    <!-- In here and not beside the tile in the board's list: SortableJS moves
         the list's elements itself, so a card has to be one element there and
         nothing else. A `v-if` in the list wraps each card in a fragment, and a
         card that had been dragged was then left behind when it went. -->
    <RenameCardForm
        v-if="props.renaming"
        :name="props.card.name"
        :save="(name) => props.rename(props.card.id, name)"
        @done="emit('renamed')"
    />
    <button
        v-else
        :key="props.card.id"
        :data-card-id="props.card.id"
        type="button"
        class="bg-dark/10 dark:bg-white/10 text-dark dark:text-white text-left p-2 rounded-md w-full"
        :class="{ 'ring-2 ring-primary': props.hasUnread }"
        @click="openModal(props.card.id)"
        @contextmenu="emit('contextmenu', $event)"
    >
        <div class="flex gap-x-2">
            <div
                class="w-6 h-6 rounded-full flex justify-center items-center shrink-0 grow-0"
                :class="{
                    'border-2 border-primary bg-primary text-white':
                        props.card.status,
                    'border-2 border-gray': !props.card.status,
                }"
            >
                <Check v-if="props.card.status" class="size-4" />
            </div>
            <div class="min-w-0 shrink grow">
                <h3 class="font-bold">
                    {{ props.card.name }}
                </h3>
            </div>
            <!-- Who it is on, level with the name rather than down among the
                 counts. A card that says nothing but who is doing it used to
                 open a whole second row to hold one avatar, and on a card that
                 does have counts the avatar was the width that pushed them onto
                 a line of their own. Up here it costs nothing either way, and it
                 is the first thing you look for. -->
            <AssigneeAvatars :people="peopleOn(props.card)" />
        </div>
        <!-- One line under the name for everything the card has to say about
             itself: what it is, then what it holds. Labels had a line of their
             own, which made a tile with a label and a due date three rows tall
             for two short facts. They wrap together now, and a tile is two rows
             unless there is genuinely too much for one. -->
        <div
            v-if="
                props.card.labels?.length ||
                props.card.commentCount ||
                props.card.attachmentCount ||
                checklist.total ||
                props.card.dueDate ||
                props.card.repeatEvery ||
                props.viewers.length
            "
            class="pl-8 mt-1 flex items-center text-sm gap-x-2 gap-y-1 flex-wrap text-gray"
        >
            <!-- Tighter among themselves than they are from the counts, so the
                 two read as two groups rather than one list. -->
            <span
                v-if="props.card.labels?.length"
                class="flex flex-wrap items-center gap-1"
            >
                <span
                    v-for="label in props.card.labels"
                    :key="label.id"
                    class="label-pill"
                    >{{ label.name }}</span
                >
            </span>
            <!-- Who has this card open right now (excluding yourself). Not to
                 be confused with who it is assigned to, which is up beside the
                 name. -->
            <PresenceAvatars
                v-if="props.viewers.length"
                :users="props.viewers"
                :max="3"
                size="sm"
            />
            <!-- Checklist progress, straight from the description's Markdown.
                 Turns green once everything is ticked — the colour this theme
                 uses for "done". -->
            <div
                v-if="checklist.total"
                class="flex gap-x-1.5 shrink-0"
                :class="{ 'text-primary': checklist.done === checklist.total }"
            >
                <ListChecks class="size-4 shrink-0 grow-0" />
                <div class="shrink-0 grow-0">
                    {{ checklist.done }}/{{ checklist.total }}
                </div>
            </div>
            <div class="flex gap-x-1.5 shrink-0" v-if="props.card.commentCount">
                <MessageSquareText class="size-4 shrink-0 grow-0" />
                <div class="shrink-0 grow-0">
                    {{ props.card.commentCount }}
                </div>
            </div>
            <div
                class="flex gap-x-1.5 shrink-0"
                v-if="props.card.attachmentCount"
            >
                <Paperclip class="size-4 shrink-0 grow-0" />
                <div class="shrink-0 grow-0">
                    {{ props.card.attachmentCount }}
                </div>
            </div>
            <div
                v-if="props.card.dueDate"
                class="flex gap-x-1.5 shrink-0 items-center"
                :class="{ 'text-dark dark:text-white font-semibold': isOverdue }"
            >
                <Clock class="size-4 shrink-0 grow-0" />
                <span class="shrink-0 grow-0">{{ dueDateLabel }}</span>
            </div>
            <!-- It comes back: the next one arrives on its own when the rhythm
                 comes round, which is worth knowing while looking at this one.
                 Outside the due date, because a card can repeat without one. -->
            <Repeat
                v-if="props.card.repeatEvery"
                class="size-4 shrink-0 grow-0"
                :aria-label="$t('repeats')"
            />
        </div>
    </button>
</template>
<script setup lang="ts">
import {
    Check,
    ListChecks,
    MessageSquareText,
    Paperclip,
    Clock,
    Repeat,
} from "@lucide/vue";

import { peopleOn } from "@/utils/boardFilter";

// Dates render in the instance's timezone and language, identically on the
// server and in the browser — see the composable.
const { formatServerDate } = useServerDate();

const cardModal = defineModel();
const props = defineProps({
    card: Object,
    // Whether this card has unread notifications for the current user.
    hasUnread: { type: Boolean, default: false },
    // Users currently viewing this card (already excludes the current user).
    viewers: { type: Array, default: () => [] },
    // Whether its name is being typed over, and what saves the new one.
    renaming: { type: Boolean, default: false },
    rename: { type: Function, default: async () => {} },
});
// `contextmenu` is named here so that it is the tile's alone: in the field a
// name is typed into, a right click is the browser's, for pasting.
const emit = defineEmits(["contextmenu", "renamed"]);

// Recomputed whenever the card's content changes, which is what makes the
// counter live: a tick here, in the read view, or a change arriving from
// someone else all flow through the board's copy of the card.
const checklist = computed(() => checklistProgress(props.card?.content));

const isOverdue = computed(
    () =>
        !!props.card.dueDate &&
        !props.card.status &&
        new Date(props.card.dueDate).getTime() < Date.now(),
);

const dueDateLabel = computed(() =>
    formatServerDate(props.card.dueDate, {
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
    }),
);
const openModal = (modalId) => {
    cardModal.value = modalId;
    setBodyScrollLock(true);
};
</script>
