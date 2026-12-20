<template>
    <div>
        <div v-if="card" class="card-modal text-left">
            <div v-if="deleteModal" class="w-full">
                <h2 class="text-4xl text-dark dark:text-white text-center mb-4">
                    {{ $t("deleteCardTitle") }}
                </h2>
                <button
                    @click="deleteCard"
                    type="button"
                    class="button bg-primary hover:bg-primary-hover w-full text-center px-6 py-3 rounded-lg text-white cursor-pointer"
                >
                    {{ $t("deleteCardBtn") }}
                </button>
            </div>
            <div v-else-if="moveModal" class="w-full space-y-4">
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
                        @click="moveModal = false"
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
            <div v-else-if="addAttachments" class="w-full">
                <!-- Three steps: choosing files; one ring for all of them while
                     they go, with nothing more to add until they are there; and
                     what came of it, with the way back to the card and the way
                     to more files. A file dropped beside the ring is caught
                     here, or the browser would open it in place of the app and
                     end the upload. -->
                <div
                    v-if="uploadStage === 'choose'"
                    class="relative space-y-4 text-center"
                >
                    <div
                        @click="fileInput?.click()"
                        @dragover.prevent="handleDragOver"
                        @dragleave.prevent="isDragging = false"
                        @drop.prevent="handleDrop"
                        class="border-2 border-dashed rounded-lg p-8 min-h-48 flex flex-col gap-2 justify-center items-center text-center cursor-pointer transition-colors"
                        :class="
                            isDragging
                                ? 'border-primary bg-primary/10'
                                : 'border-gray/40 hover:border-primary'
                        "
                    >
                        <Upload class="size-8 text-gray shrink-0" />
                        <p class="text-gray">
                            {{ $t("dragAndDropFilesHere") }}
                        </p>
                    </div>
                    <input
                        ref="fileInput"
                        type="file"
                        multiple
                        :accept="attachmentAccept"
                        class="hidden"
                        @change="handleFileSelect"
                    />
                    <button
                        type="button"
                        @click="addAttachments = false"
                        class="hover:text-primary-hover"
                    >
                        {{ $t("back") }}
                    </button>
                </div>
                <div
                    v-else-if="uploadStage === 'sending'"
                    class="flex flex-col items-center gap-4 text-center"
                    @dragover.prevent
                    @drop.prevent
                >
                    <ProgressRing
                        :model-value="uploadProgress"
                        :label="uploadingLabel"
                        @full="uploadStage = 'done'"
                    />
                    <p class="text-gray">{{ uploadingLabel }}</p>
                </div>
                <Motion
                    v-else
                    class="flex flex-col items-center gap-6 text-center"
                    :initial="{ opacity: 0, y: 8 }"
                    :animate="{ opacity: 1, y: 0 }"
                    :transition="{ duration: 0.3 }"
                    @dragover.prevent
                    @drop.prevent
                >
                    <div class="space-y-3">
                        <component
                            :is="attachedCount === sending.length ? CircleCheck : CircleAlert"
                            class="mx-auto size-12 text-primary"
                            aria-hidden="true"
                        />
                        <p class="text-xl text-dark dark:text-white" role="status">
                            {{
                                attachedCount === sending.length
                                    ? $t("uploadComplete")
                                    : $t("uploadAttached", {
                                          attached: attachedCount,
                                          total: sending.length,
                                      })
                            }}
                        </p>
                    </div>
                    <!-- Side by side where they fit on one line each; on a phone
                         one above the other, the way back to the card on top. -->
                    <div class="flex w-full flex-col-reverse gap-2 sm:flex-row">
                        <button
                            type="button"
                            @click="uploadStage = 'choose'"
                            class="button grow cursor-pointer rounded-lg bg-primary/10 px-6 py-3 text-center text-primary hover:bg-primary/20 dark:bg-white/10 dark:text-white dark:hover:bg-white/20"
                        >
                            {{ $t("uploadMore") }}
                        </button>
                        <button
                            type="button"
                            @click="addAttachments = false"
                            class="button grow cursor-pointer rounded-lg bg-primary px-6 py-3 text-center text-white hover:bg-primary-hover"
                        >
                            {{ $t("backToCard") }}
                        </button>
                    </div>
                </Motion>
            </div>
            <div v-else>
                <div class="flex gap-3 mb-4">
                    <button
                        type="button"
                        :disabled="!props.writeAccess"
                        class="flex items-center justify-center size-8 rounded-full shrink-0 grow-0"
                        :aria-label="$t('filterDone')"
                        :aria-pressed="currentStatus"
                        @click="toggleStatus"
                        :class="{
                            'bg-primary border-2 border-primary text-white':
                                currentStatus,
                            'border-2 border-gray hover:border-primary text-white dark:text-slate':
                                !currentStatus && writeAccess,
                            'border-2 border-gray text-white dark:text-slate':
                                !currentStatus && !writeAccess,
                        }"
                    >
                        <Check class="size-4" />
                    </button>
                    <div class="grow shrink">
                        <div
                            ref="cardTitle"
                            contenteditable="plaintext-only"
                            @blur="saveCard"
                            @copy="onTitleCopy"
                            @cut="onTitleCopy"
                            class="editable-underline text-2xl font-bold text-dark dark:text-white w-full focus:outline-none"
                        >
                            {{ name }}
                        </div>
                    </div>
                    <!-- What used to be a bare delete icon. A single
                         irreversible action, one press away, at the top right
                         of a dialog people open to read a card — the same place
                         the board and the dashboard put a menu. It is that menu
                         now, and delete still asks before it acts. -->
                    <div class="grow-0 shrink-0 pt-1.5">
                        <ActionMenu
                            v-if="writeAccess"
                            plain
                            :tooltip="$t('moreOptions')"
                        >
                            <button
                                type="button"
                                @click="openMove"
                                :class="menuItemClass"
                            >
                                <MoveRight class="size-4 shrink-0" />
                                {{ $t("moveCard") }}
                            </button>
                            <button
                                type="button"
                                @click="duplicateCard"
                                :class="menuItemClass"
                            >
                                <CopyPlus class="size-4 shrink-0" />
                                {{ $t("duplicateCard") }}
                            </button>
                            <button
                                type="button"
                                @click="deleteModal = true"
                                :class="menuItemDestructiveClass"
                            >
                                <Archive class="size-4 shrink-0" />
                                {{ $t("deleteCardBtn") }}
                            </button>
                        </ActionMenu>
                    </div>
                </div>
                <!-- Card metadata: due date, reminders and assignee live behind
                     Trello-style popovers. When unset a button shows the field
                     name; once set the button shows the value and reopens the
                     menu when clicked. -->
                <div
                    v-if="
                        writeAccess ||
                        dueDate ||
                        assignees.length ||
                        cardLabels.length ||
                        repeatEvery
                    "
                    class="mb-4"
                >
                    <div
                        v-if="
                            writeAccess ||
                            dueDate ||
                            assignees.length ||
                            repeatEvery
                        "
                        class="flex flex-wrap items-center gap-2"
                    >
                        <!-- Due date -->
                        <PopoverMenu v-if="writeAccess">
                            <template #trigger>
                                <button type="button" :class="chipClass(!!dueDate)">
                                    <Clock class="size-4 shrink-0" />
                                    <span>{{
                                        dueDate
                                            ? formatDateTime(dueDate)
                                            : $t("dueDate")
                                    }}</span>
                                </button>
                            </template>
                            <template #default>
                                <div class="w-64 space-y-3">
                                    <div>
                                        <label
                                            class="block text-sm font-bold text-dark dark:text-white mb-1"
                                        >
                                            {{ $t("dueDate") }}
                                        </label>
                                        <input
                                            type="datetime-local"
                                            v-model="dueDateInput"
                                            @change="saveCard"
                                            class="form-control"
                                        />
                                    </div>
                                    <div v-if="dueDate">
                                        <label
                                            class="block text-sm font-bold text-dark dark:text-white mb-1"
                                        >
                                            {{ $t("reminders") }}
                                        </label>
                                        <ul
                                            v-if="reminders.length"
                                            class="flex flex-wrap gap-2 mb-2"
                                        >
                                            <li
                                                v-for="m in reminders"
                                                :key="m"
                                                class="flex items-center gap-1 bg-primary/10 dark:bg-white/10 text-dark dark:text-white px-3 py-1 rounded-full text-sm"
                                            >
                                                <Bell class="size-4 shrink-0" />
                                                <span>{{ reminderLabel(m) }}</span>
                                                <button
                                                    type="button"
                                                    @click="removeReminder(m)"
                                                    class="hover:text-primary-hover"
                                                >
                                                    <X class="size-4" />
                                                </button>
                                            </li>
                                        </ul>
                                        <select
                                            v-if="availableReminderPresets.length"
                                            @change="addReminder"
                                            class="form-control text-sm"
                                        >
                                            <option value="">
                                                {{ $t("addReminder") }}
                                            </option>
                                            <option
                                                v-for="preset in availableReminderPresets"
                                                :key="preset.minutes"
                                                :value="preset.minutes"
                                            >
                                                {{ $t(preset.label) }}
                                            </option>
                                        </select>
                                    </div>
                                    <button
                                        v-if="dueDate"
                                        type="button"
                                        @click="clearDueDate"
                                        class="flex items-center gap-1 text-sm text-primary hover:text-primary-hover"
                                    >
                                        <X class="size-4" />
                                        <span>{{ $t("delete") }}</span>
                                    </button>
                                </div>
                            </template>
                        </PopoverMenu>
                        <div v-else-if="dueDate" :class="chipClass(true)">
                            <Clock class="size-4 shrink-0" />
                            <span>{{ formatDateTime(dueDate) }}</span>
                        </div>

                        <!-- Who is on it. A card can be on several people,
                             so each row puts that person on or takes them off
                             and the menu stays open for the next one; the
                             first row takes everybody off. -->
                        <PopoverMenu v-if="writeAccess">
                            <template #trigger>
                                <button
                                    type="button"
                                    :class="chipClass(assignees.length > 0)"
                                >
                                    <AssigneeAvatars
                                        v-if="assignees.length"
                                        :people="assignedPeople"
                                        size="sm"
                                    />
                                    <UserPlus v-else class="size-4 shrink-0" />
                                    <span class="truncate max-w-56">{{
                                        assignees.length
                                            ? assignedNames
                                            : $t("assignee")
                                    }}</span>
                                </button>
                            </template>
                            <template #default>
                                <div class="w-56">
                                    <label
                                        class="block text-sm font-bold text-dark dark:text-white mb-2"
                                    >
                                        {{ $t("assignee") }}
                                    </label>
                                    <ul
                                        class="space-y-1 max-h-60 overflow-auto"
                                    >
                                        <li>
                                            <button
                                                type="button"
                                                @click="clearAssignees"
                                                class="flex items-center gap-2 w-full px-2 py-1.5 rounded-lg hover:bg-primary/10 dark:hover:bg-white/10 text-dark dark:text-white"
                                            >
                                                <span
                                                    class="size-6 rounded-full bg-gray/20 flex items-center justify-center shrink-0"
                                                >
                                                    <X class="size-3.5" />
                                                </span>
                                                <span class="grow text-left">{{
                                                    $t("unassigned")
                                                }}</span>
                                                <Check
                                                    v-if="!assignees.length"
                                                    class="size-4 text-primary shrink-0"
                                                />
                                            </button>
                                        </li>
                                        <li v-for="m in members" :key="m.id">
                                            <button
                                                type="button"
                                                :aria-pressed="
                                                    assignees.includes(m.id)
                                                "
                                                @click="toggleAssignee(m.id)"
                                                class="flex items-center gap-2 w-full px-2 py-1.5 rounded-lg hover:bg-primary/10 dark:hover:bg-white/10 text-dark dark:text-white"
                                            >
                                                <span
                                                    class="size-6 rounded-full overflow-hidden bg-primary text-white flex items-center justify-center shrink-0 text-xs"
                                                >
                                                    <img
                                                        v-if="m.image"
                                                        :src="m.image"
                                                        class="w-full h-full object-cover"
                                                    />
                                                    <template v-else>{{
                                                        (m.name || "?").charAt(0)
                                                    }}</template>
                                                </span>
                                                <span class="grow text-left">{{
                                                    m.name
                                                }}</span>
                                                <Check
                                                    v-if="assignees.includes(m.id)"
                                                    class="size-4 text-primary shrink-0"
                                                />
                                            </button>
                                        </li>
                                    </ul>
                                </div>
                            </template>
                        </PopoverMenu>
                        <div
                            v-else-if="assignees.length"
                            :class="chipClass(true)"
                        >
                            <AssigneeAvatars
                                :people="assignedPeople"
                                size="sm"
                            />
                            <span class="truncate max-w-56">{{
                                assignedNames
                            }}</span>
                        </div>
                        <!-- Labels -->
                        <LabelPicker
                            v-model="cardLabels"
                            :boardID="props.boardID"
                            :suggestions="props.boardLabels"
                            :writeAccess="writeAccess"
                            @labels-changed="emits('labels-changed')"
                            @changed="saveCard"
                        />

                        <!-- How often it comes back. Its own button rather
                             than something inside the due date, because a card
                             can repeat without ever being due: the rhythm is
                             what brings the next one, and the due date only
                             says when that one is wanted by. -->
                        <PopoverMenu v-if="writeAccess">
                            <template #trigger>
                                <button
                                    type="button"
                                    :class="chipClass(!!repeatEvery)"
                                >
                                    <Repeat class="size-4 shrink-0" />
                                    <span>{{
                                        repeatEvery
                                            ? $t(repeatLabel)
                                            : $t("repeat")
                                    }}</span>
                                </button>
                            </template>
                            <template #default="{ close }">
                                <div class="w-60">
                                    <ul class="space-y-0.5">
                                        <li
                                            v-for="option in REPEAT_OPTIONS"
                                            :key="option.value"
                                        >
                                            <button
                                                type="button"
                                                @click="
                                                    setRepeat(option.value);
                                                    close();
                                                "
                                                class="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm text-dark hover:bg-primary/10 dark:text-white dark:hover:bg-white/10"
                                            >
                                                <span class="grow">{{
                                                    $t(option.label)
                                                }}</span>
                                                <Check
                                                    v-if="
                                                        repeatEvery ===
                                                        option.value
                                                    "
                                                    class="size-4 shrink-0 text-primary"
                                                />
                                            </button>
                                        </li>
                                    </ul>
                                    <p
                                        v-if="repeatEvery"
                                        class="text-gray mt-2 border-t border-dark/10 pt-2 text-xs dark:border-white/10"
                                    >
                                        {{ $t("repeatHint") }}
                                    </p>
                                </div>
                            </template>
                        </PopoverMenu>
                        <div
                            v-else-if="repeatEvery"
                            :class="chipClass(true)"
                        >
                            <Repeat class="size-4 shrink-0" />
                            <span>{{ $t(repeatLabel) }}</span>
                        </div>
                    </div>
                    <CardLabels
                        v-model="cardLabels"
                        :boardID="props.boardID"
                        :writeAccess="writeAccess"
                        @labels-changed="emits('labels-changed')"
                        @changed="saveCard"
                    />
                </div>
                <!-- Live presence: who else has this card open right now. On its
                     own line below the metadata buttons so it never competes
                     with them for width. -->
                <div v-if="otherViewers.length" class="mb-4">
                    <PresenceAvatars :users="otherViewers" variant="detailed" />
                </div>

                <div class="mb-4">
                    <template v-if="writeAccess && editingDescription">
                        <CardEditor ref="descriptionEditor" v-model="content" />
                        <button
                            type="button"
                            class="mt-2 bg-primary hover:bg-primary-hover px-4 py-2 rounded-lg text-white"
                            @click="saveDescription"
                        >
                            {{ $t("save") }}
                        </button>
                    </template>
                    <template v-else>
                        <div
                            v-if="content"
                            ref="renderedContent"
                            class="wysiwyg-wrapper"
                            v-html="renderMarkdown(content)"
                            @click="handleDescriptionClick"
                        />
                        <button
                            v-if="writeAccess"
                            type="button"
                            class="mt-4 bg-primary hover:bg-primary-hover px-4 py-2 flex gap-x-1 items-center rounded-lg text-white"
                            @click="editingDescription = true"
                        >
                            <Pencil class="size-5" />
                            <span>{{ $t("editDescription") }}</span>
                        </button>
                    </template>
                </div>

                <!-- Attachments: the add button sits below the list when one
                     exists, otherwise it stands on its own. -->
                <div v-if="attachments.length > 0 || writeAccess" class="mb-4">
                    <div v-if="attachments.length > 0" class="mb-2">
                        <h3
                            class="text-xl font-bold text-dark dark:text-white mb-2"
                        >
                            {{ $t("attachments") }}
                        </h3>
                        <ul class="space-y-2">
                            <li
                                v-for="attachment in attachments"
                                :key="attachment.id"
                                class="flex w-full items-center gap-1 bg-dark/10 dark:bg-white/10 px-3 py-2 rounded-xl"
                            >
                                <!-- Click the name to view images/PDFs in the
                                     modal; other types fall back to download. -->
                                <button
                                    type="button"
                                    @click="openAttachment(attachment)"
                                    class="fade-clip shrink grow min-w-0 px-3 py-2 text-left rounded-lg hover:text-primary-hover"
                                >
                                    {{ attachment.filename }}
                                </button>
                                <button
                                    type="button"
                                    @click="downloadAttachment(attachment)"
                                    v-tooltip="$t('download')"
                                    class="shrink-0 flex size-9 items-center justify-center rounded-lg hover:text-primary-hover"
                                >
                                    <Download class="size-5" />
                                </button>
                                <button
                                    v-if="writeAccess"
                                    type="button"
                                    @click="deleteAttachment(attachment)"
                                    v-tooltip="$t('remove')"
                                    class="shrink-0 flex size-9 items-center justify-center rounded-lg hover:text-primary-hover"
                                >
                                    <Trash2 class="size-5" />
                                </button>
                            </li>
                        </ul>
                    </div>
                    <button
                        v-if="writeAccess"
                        type="button"
                        class="flex gap-x-2 items-center hover:text-primary-hover"
                        @click="addAttachments = true"
                    >
                        <Paperclip class="size-5 shrink-0 grow-0" />
                        <div class="shrink grow">
                            {{ $t("addAttachments") }}
                        </div>
                    </button>
                </div>
                <CommentSection
                    :cardID="props.cardID"
                    :boardID="props.boardID"
                    :writeAccess="props.writeAccess"
                    :currentUserId="props.userID"
                    :initialComments="comments"
                    :activityVersion="activityVersion"
                    :highlightCommentId="props.highlightCommentId"
                    @comment-created="handleCommentCreated"
                    @comment-deleted="handleCommentDeleted"
                    @comment-updated="handleCommentContentUpdated"
                    @comments-refreshed="handleCommentsRefreshed"
                />
                <ImageWindow
                    v-model="imageModalOpen"
                    bare
                    :image-src="selectedImageSrc"
                    :alt="selectedImageAlt || 'Enlarged image'"
                    :source-rect="zoomSourceRect"
                />
            </div>
        </div>
        <div v-else>Loading...</div>
    </div>
</template>
<script setup lang="ts">
import { onResync, socket } from "~/lib/socket";
import { peopleOn } from "@/utils/boardFilter";
import {
    Check,
    CopyPlus,
    MoveRight,
    Archive,
    Trash2,
    Paperclip,
    Download,
    X,
    Pencil,
    Bell,
    Clock,
    UserPlus,
    Upload,
    Repeat,
    CircleCheck,
    CircleAlert,
} from "@lucide/vue";
import { Motion } from "motion-v";

// Dates render in the instance's timezone and language, identically on the
// server and in the browser — see the composable.
const { formatServerDate } = useServerDate();
const props = defineProps({
    card: Object,
    cardID: Number,
    boardID: Number,
    writeAccess: Boolean,
    userID: String,
    // The signed-in user, used to announce our presence on the card.
    currentUser: { type: Object, default: () => ({}) },
    // True only when opening a freshly created card for the first time, so the
    // editor is shown immediately instead of the read-only view.
    openInEditMode: Boolean,
    // A comment to scroll to and mark when the card is opened from a search
    // hit on that comment.
    highlightCommentId: { type: Number, default: null },
    // The board's areas and its cards by area, for the move dialog: it needs to
    // offer somewhere to move to, and the cards already there to place against.
    areas: { type: Array, default: () => [] },
    cardsByArea: { type: Object, default: () => ({}) },
    // The words this board is already using, held by the board page. They are
    // only ever offered when a label is added here — what this card wears is
    // this card's own business, and travels with the card.
    boardLabels: { type: Array, default: () => [] },
});

const nuxtApp = useNuxtApp();
const emits = defineEmits([
    "card-updated",
    "card-deleted",
    "card-duplicated",
    "card-moved",
    "comment-count-updated",
    // The board's label set changed from inside the card, so whoever owns that
    // list should re-read it.
    "labels-changed",
]);

// The board's and the dashboard's menu items, to the letter — the menu is the
// same one, so it should not be a different menu here.
const menuItemClass =
    "flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-dark hover:bg-primary/10 hover:text-primary dark:text-white";
const menuItemDestructiveClass =
    "flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-dark hover:bg-primary-hover/10 hover:text-primary-hover dark:text-white";

const boxOpen = defineModel();

// The card (incl. comments and attachment metadata) is prefetched on the
// board and passed in as a prop, so the modal renders instantly without an
// extra round trip.
const name = ref(props.card.name);
const content = ref(props.card.content);
const currentStatus = ref(!!props.card.status);

const cardTitle = ref(null);

// Code blocks written with the editor's Codeblock button get a copy button.
const renderedContent = ref<HTMLElement | null>(null);
useCodeCopy(renderedContent, () => ({
    copy: $t("copyCode"),
    copied: $t("codeCopied"),
    failed: $t("error_copyFailed"),
}));
const deleteModal = ref(false);

// --- Moving the card without dragging it --------------------------------
//
// Dragging is fine with a mouse and awkward on a phone, and awkward for
// everybody when the destination is far down a long column.
const moveModal = ref(false);
const moveAreaId = ref<number | null>(null);
const movePlacement = ref<"top" | "bottom" | "after">("bottom");
const moveAfterId = ref<number | null>(null);
const placementLabels = {
    top: "moveCardTop",
    bottom: "moveCardBottom",
    after: "moveCardAfter",
};

const openMove = () => {
    moveAreaId.value = Number(props.card?.area) || null;
    movePlacement.value = "bottom";
    moveAfterId.value = null;
    moveModal.value = true;
};

// What is already in the destination, without the card being moved — the list
// the chosen position is an index into, whichever area it ends up in.
const moveTargets = computed(() => {
    const list = props.cardsByArea?.[moveAreaId.value as any] ?? [];
    return list.filter((card: any) => Number(card.id) !== Number(props.cardID));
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
    emits("card-moved", {
        cardId: Number(props.cardID),
        fromAreaId: Number(props.card?.area),
        toAreaId: Number(moveAreaId.value),
        newIndex,
    });
    moveModal.value = false;
};
const addAttachments = ref(false);
const isDragging = ref(false); // highlight the drop zone while a file is over it
const fileInput = ref(null); // hidden <input type="file"> for click-to-select
// Write-access users see the read-only description with an "edit description"
// button by default; the editor is only shown right away for a freshly created
// card opened for the first time.
const editingDescription = ref(!!props.openInEditMode);
// A description being written is its writer's until they save it. Nothing of
// it goes to the server, and so to anybody else, before Save — or before the
// card is closed, which ends the writing too. Clicking beside the editor only
// takes the focus away. Until then every save of the card sends the
// description as it was, and a change from elsewhere does not replace the
// draft: whatever somebody else saved meanwhile is shown once the writer is
// done, if they changed nothing themselves. If they did, theirs is saved, as
// the last word always was.
const descriptionEditor = ref(null);
let descriptionOnServer = props.card.content;
let descriptionAtStart = props.card.content;
watch(editingDescription, (editing) => {
    if (editing) descriptionAtStart = content.value;
});
const descriptionToSend = () =>
    editingDescription.value ? descriptionOnServer : content.value;
// The editor writes Markdown back in its own spelling (`*` for `-`, say), so a
// description only opened and saved can differ from the one it started as by
// that alone.
const descriptionChanged = () => {
    const now = content.value || "";
    const start = descriptionAtStart || "";
    return now !== start && now !== htmlToMarkdown(markdownToHtml(start));
};
const saveDescription = async () => {
    descriptionEditor.value?.flush();
    editingDescription.value = false;
    if (descriptionChanged()) {
        await saveCard();
    } else {
        content.value = descriptionOnServer;
    }
};
// The card stays mounted through its closing animation, so it can still save.
watch(boxOpen, (open) => {
    if (!open && editingDescription.value) saveDescription();
});
const attachments = ref([...(props.card.attachments || [])]);
// The upload view's step — "choose", "sending" or "done" — and the files of
// the one upload there is at a time: each one's size and how much of it is
// through, from 0 to 1. See processFiles.
const uploadStage = ref("choose");
const sending = ref([]);
const attachedCount = ref(0);
const settledCount = ref(0);
// All of them together, by size. A file counts as through once the server has
// it on the card, or has turned it down; sent but not yet stored stops just
// short, so the ring is full only when the last one has arrived.
const uploadProgress = computed(() => {
    const weight = (file) => Math.max(file.size, 1);
    const total = sending.value.reduce((sum, file) => sum + weight(file), 0);
    if (!total) return 0;
    const through = sending.value.reduce(
        (sum, file) => sum + weight(file) * file.share,
        0,
    );
    return Math.floor((through / total) * 100);
});
const uploadingLabel = computed(() =>
    $t("uploadingFile", {
        done: Math.min(settledCount.value + 1, sending.value.length),
        total: sending.value.length,
    }),
);
// Opened again for more, the view starts at choosing.
watch(addAttachments, (open) => {
    if (open && uploadStage.value === "done") uploadStage.value = "choose";
});
const comments = ref(props.card.comments || []);
// Bumped after each saved change so the comment/activity timeline re-reads the
// entry the server just recorded.
const activityVersion = ref(0);

// --- Due date, assignee & reminders -------------------------------------
const dueDate = ref(props.card.dueDate || ""); // ISO string, or "" when unset
// Who is on the card, by id. The people themselves come from the board's
// member list once it has loaded, and until then from what the card arrived
// with — so the faces are right from the first frame.
const assignees = ref(peopleOn(props.card).map((person) => person.id));
const knownPeople = new Map(
    peopleOn(props.card).map((person) => [person.id, person]),
);
const reminders = ref([...(props.card.reminders || [])]);
const repeatEvery = ref(props.card.repeatEvery || ""); // "" when it does not repeat
const members = ref([]); // board members for the assignee picker
// The labels themselves rather than their ids: they are what the tile behind
// this modal draws, so a label added here reaches it without waiting for the
// board to re-read anything.
const cardLabels = ref([...(props.card.labels || [])]);

// Shared chip/button style for the metadata popover triggers. Filled when the
// field holds a value, subtler when it's still an "add" prompt.
const chipClass = (isSet) =>
    "flex items-center gap-1.5 text-sm px-3 py-1.5 rounded-lg text-dark dark:text-white " +
    (isSet
        ? "bg-primary/10 dark:bg-white/10 hover:bg-primary/20 dark:hover:bg-white/20"
        : "bg-dark/5 dark:bg-white/10 hover:bg-dark/10 dark:hover:bg-white/20");

const REMINDER_PRESETS = [
    { minutes: 0, label: "reminderAtDueTime" },
    { minutes: 5, label: "reminder5min" },
    { minutes: 15, label: "reminder15min" },
    { minutes: 30, label: "reminder30min" },
    { minutes: 60, label: "reminder1hour" },
    { minutes: 1440, label: "reminder1day" },
    { minutes: 10080, label: "reminder1week" },
];

const availableReminderPresets = computed(() =>
    REMINDER_PRESETS.filter((p) => !reminders.value.includes(p.minutes)),
);

const REPEAT_OPTIONS = [
    { value: "", label: "repeatNever" },
    { value: "day", label: "repeatDay" },
    { value: "week", label: "repeatWeek" },
    { value: "twoWeeks", label: "repeatTwoWeeks" },
    { value: "month", label: "repeatMonth" },
    { value: "year", label: "repeatYear" },
];
const repeatLabel = computed(
    () =>
        REPEAT_OPTIONS.find((option) => option.value === repeatEvery.value)
            ?.label ?? "repeatNever",
);

const reminderLabel = (minutes) => {
    const preset = REMINDER_PRESETS.find((p) => p.minutes === minutes);
    return preset ? $t(preset.label) : `${minutes} min`;
};

const assignedPeople = computed(() =>
    assignees.value.map(
        (id) =>
            members.value.find((m) => m.id === id) ??
            knownPeople.get(id) ?? { id, name: "?", image: null },
    ),
);
const assignedNames = computed(() =>
    assignedPeople.value.map((person) => person.name || "?").join(", "),
);

const toggleAssignee = (id) => {
    assignees.value = assignees.value.includes(id)
        ? assignees.value.filter((existing) => existing !== id)
        : [...assignees.value, id];
    saveCard();
};

const clearAssignees = () => {
    if (!assignees.value.length) return;
    assignees.value = [];
    saveCard();
};

const pad = (n) => String(n).padStart(2, "0");

// Map the stored ISO due date to/from the `datetime-local` input (local time).
const dueDateInput = computed({
    get() {
        if (!dueDate.value) return "";
        const d = new Date(dueDate.value);
        return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
    },
    set(value) {
        dueDate.value = value ? new Date(value).toISOString() : "";
    },
});

const formatDateTime = (iso) =>
    formatServerDate(iso, {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
    });

// The due date goes; the rhythm stays. A card that repeats every Monday goes on
// repeating every Monday, it just stops being due at a time.
const clearDueDate = () => {
    dueDate.value = "";
    saveCard();
};

const setRepeat = (every) => {
    if (repeatEvery.value === every) return;
    repeatEvery.value = every;
    saveCard();
};

const addReminder = (event) => {
    const raw = event.target.value;
    event.target.value = ""; // reset the picker back to the placeholder
    if (raw === "") return;
    const minutes = Number(raw);
    if (!Number.isFinite(minutes) || reminders.value.includes(minutes)) return;
    reminders.value.push(minutes);
    reminders.value.sort((a, b) => a - b);
    saveCard();
};

const removeReminder = (minutes) => {
    reminders.value = reminders.value.filter((m) => m !== minutes);
    saveCard();
};

// Click-to-enlarge for images in the read-only description, mirroring the
// behaviour of images in comments (CommentContent.vue).
const imageModalOpen = ref(false);
const selectedImageSrc = ref("");
const selectedImageAlt = ref("");
// Screen rect of the clicked image, so the lightbox can zoom from/to it.
const zoomSourceRect = ref(null);
const rectOf = (el) => {
    const r = el.getBoundingClientRect();
    return { left: r.left, top: r.top, width: r.width, height: r.height };
};
// Image attachments open in this lightbox. Base64 ones become a blob URL that
// we revoke when done (PDFs open in a new tab instead — see openAttachment).
let attachmentBlobUrl: string | null = null;
const revokeAttachmentBlob = () => {
    if (attachmentBlobUrl) {
        URL.revokeObjectURL(attachmentBlobUrl);
        attachmentBlobUrl = null;
    }
};

const handleDescriptionClick = (event) => {
    const target = event.target;
    if (target.tagName === "IMG") {
        event.preventDefault();
        zoomSourceRect.value = rectOf(target);
        selectedImageSrc.value = target.getAttribute("src") || "";
        selectedImageAlt.value = target.getAttribute("alt") || "";
        imageModalOpen.value = true;
        return;
    }
    // Let write-access users tick checklist items straight from the read-only
    // view; toggle the matching item in the stored content and persist it.
    if (target.matches?.('input[type="checkbox"]') && props.writeAccess) {
        event.preventDefault();
        const boxes = Array.from(
            event.currentTarget.querySelectorAll('input[type="checkbox"]'),
        );
        toggleChecklistItem(boxes.indexOf(target));
    }
};

// Toggle the Nth checklist checkbox and save it: a tick in the description as
// it is shown is a change made, not a draft. The content is Markdown, so
// render it to HTML, flip the box, then convert back.
const toggleChecklistItem = (index) => {
    if (index < 0) return;
    const doc = new DOMParser().parseFromString(
        markdownToHtml(content.value),
        "text/html",
    );
    const box = doc.querySelectorAll('input[type="checkbox"]')[index];
    if (!box) return;
    const li = box.closest("li");
    if (box.hasAttribute("checked")) {
        box.removeAttribute("checked");
        li?.setAttribute("data-checked", "false");
    } else {
        box.setAttribute("checked", "checked");
        li?.setAttribute("data-checked", "true");
    }
    content.value = htmlToMarkdown(doc.body.innerHTML);
    saveCard();
};

const handleCommentCreated = (newComment) => {
    // The dialog's own copy is what the comment section is rebuilt from when it
    // remounts, so a comment that is already here must not be added again.
    const merged = withComment(comments.value, newComment);
    if (merged === comments.value) return;
    comments.value = merged;
    emits("comment-count-updated", {
        cardId: props.cardID,
        commentCount: comments.value.length,
        comments: comments.value,
    });
    socket.emit("commentCountUpdated", {
        boardId: props.boardID,
        cardId: props.cardID,
        commentCount: comments.value.length,
    });
};

// The comment section re-fetched the list on open and found it had moved on
// (someone else commented after the board prefetched this card). Adopt it and
// pass it up, so the board's cached card and the tile's badge agree with what
// is on screen — and so reopening the card doesn't fall back to the old copy.
const handleCommentsRefreshed = (fresh) => {
    comments.value = uniqueComments(fresh);
    emits("comment-count-updated", {
        cardId: props.cardID,
        commentCount: fresh.length,
        comments: fresh,
    });
};

// A comment's content changed (e.g. a checklist item toggled). Keep the local
// list and — via the comment-count-updated channel — the board's prefetched
// card in sync, so reopening the card shows the change.
const handleCommentContentUpdated = (updatedComment) => {
    const index = comments.value.findIndex((c) => c.id === updatedComment.id);
    if (index !== -1) comments.value[index] = updatedComment;
    emits("comment-count-updated", {
        cardId: props.cardID,
        commentCount: comments.value.length,
        comments: comments.value,
    });
};

const handleCommentDeleted = (deletedCommentId) => {
    comments.value = comments.value.filter((c) => c.id !== deletedCommentId);
    emits("comment-count-updated", {
        cardId: props.cardID,
        commentCount: comments.value.length,
        comments: comments.value,
    });
    socket.emit("commentCountUpdated", {
        boardId: props.boardID,
        cardId: props.cardID,
        commentCount: comments.value.length,
    });
};

const toggleStatus = () => {
    currentStatus.value = !currentStatus.value;
    saveCard();
};

// Accepted attachment MIME types — shared by the drop handler and the file
// picker's `accept` filter.
const ATTACHMENT_TYPES = [
    "application/pdf",
    "application/msword",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/vnd.ms-excel",
    "text/csv",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "application/vnd.ms-powerpoint",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    "image/jpg",
    "image/jpeg",
    "image/png",
    "application/zip",
];
const attachmentAccept = ATTACHMENT_TYPES.join(",");

// Function to handle drag over event
const handleDragOver = (event) => {
    event.dataTransfer.dropEffect = "copy";
    isDragging.value = true;
};

// Upload and attach the given files (shared by drag-drop and the file picker).
// One upload at a time: they go one after the other, each is on the card as
// soon as it has arrived, and one that cannot be attached is named in a
// message while the others carry on. The ring says when it has filled, and
// the view moves on to what came of it.
const processFiles = async (files) => {
    if (uploadStage.value !== "choose") return;
    const toast = (message) => nuxtApp.callHook("app:toast", { message });

    const accepted = [];
    for (const file of files) {
        if (!ATTACHMENT_TYPES.includes(file.type)) {
            toast($t("wrongFileType"));
        } else if (file.size > MAX_ATTACHMENT_BYTES) {
            toast(
                $t("fileTooLarge", {
                    name: file.name,
                    max: MAX_ATTACHMENT_BYTES / 1024 / 1024,
                }),
            );
        } else {
            accepted.push(file);
        }
    }
    // Nothing to send: the view stays, for another choice.
    if (!accepted.length) return;

    sending.value = accepted.map((file) => ({ size: file.size, share: 0 }));
    attachedCount.value = 0;
    settledCount.value = 0;
    uploadStage.value = "sending";

    for (const [index, file] of accepted.entries()) {
        // Read back, so that what is changed below is what is drawn.
        const entry = sending.value[index];
        try {
            const filedata = await uploadFile(file, (share) => {
                entry.share = share * 0.98;
            });
            await attachFile({
                filename: file.name,
                filetype: file.type,
                filesize: file.size,
                filedata,
            });
            attachedCount.value += 1;
        } catch (error) {
            console.error("Failed to attach a file:", error);
            toast($t("uploadFailed", { name: file.name }));
        }
        entry.share = 1;
        settledCount.value += 1;
    }
};

// Put an uploaded file on the card. The card may have been closed while the
// file was on its way, and opened again and edited since: what this dialog
// last showed is old by then, and saving it would undo those edits. So the
// card is read again first, and the board and a dialog showing the card by now
// are told here what everyone else hears from the server.
let closed = false;
onBeforeUnmount(() => {
    closed = true;
});
const attachFile = async (file) => {
    if (closed) await readCard();
    const card = await sendCard([file]);
    if (!closed) return;
    const change = {
        boardId: props.boardID,
        card,
        attachments: attachments.value,
    };
    for (const tell of socket.listeners("updateCard")) tell(change);
};

// Function to handle drop event
const handleDrop = async (event) => {
    isDragging.value = false;
    await processFiles(event.dataTransfer.files);
};

// Function to handle click-to-select via the hidden file input
const handleFileSelect = async (event) => {
    // Copy out of the live FileList before resetting the input — clearing
    // `value` empties `event.target.files`, so processing must use the copy.
    const files = Array.from(event.target.files);
    // Reset so selecting the same file again still fires `change`.
    event.target.value = "";
    await processFiles(files);
};

// Download an attachment. The endpoint answers with `Content-Disposition:
// attachment` and the original filename, so the browser saves the file without
// opening or navigating anywhere.
//
// The link is created and clicked synchronously, with nothing awaited first:
// the previous version fetched the file and only then opened a tab, by which
// point the click that started it had expired, so Safari treated the tab as a
// popup and asked for permission before the download would run. Going straight
// to the endpoint also means the file is never pulled through memory as a
// base64 `data:` URL.
const downloadAttachment = (attachment) => {
    const link = document.createElement("a");
    link.href = `/api/data/attachment?id=${attachment.id}&download=1`;
    // Same-origin, so this is honoured as the saved name; the response header
    // says the same thing for the redirected legacy case.
    link.download = attachment.filename || "";
    link.rel = "noopener";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
};

// Open an attachment: images in the lightbox modal, PDFs in a new browser tab
// (in-page PDF iframes are unreliable on mobile). Those are the only two kinds
// a browser can display — a spreadsheet, a Word file or a zip can only be
// saved, so everything else downloads rather than opening a tab that would
// immediately turn into a download anyway.
//
// The type is known from the prefetched metadata, so both branches run
// synchronously and neither is mistaken for a popup.
const openAttachment = (attachment) => {
    const type = (attachment.filetype || "").toLowerCase();
    if (type === "application/pdf") {
        window.open(
            `/api/data/attachment?id=${attachment.id}&raw=1`,
            "_blank",
            "noopener",
        );
        return;
    }
    // The pictures the server shows in a tab (`showsInTab`), no others: an SVG
    // made into a `blob:` address here would run its scripts as the app, were
    // that address ever opened on its own.
    if (["image/png", "image/jpeg", "image/gif", "image/webp"].includes(type)) {
        openImageAttachment(attachment);
        return;
    }
    downloadAttachment(attachment);
};

// Fetch an image attachment and show it in the lightbox.
const openImageAttachment = async (attachment) => {
    try {
        const file = await $fetch(`/api/data/attachment?id=${attachment.id}`);
        revokeAttachmentBlob();
        const data = file.filedata || "";
        let src: string;
        if (data.startsWith("http") || data.startsWith("/")) {
            src = data; // stored as a URL/path
        } else {
            const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
            src = URL.createObjectURL(
                new Blob([bytes], { type: file.filetype }),
            );
            attachmentBlobUrl = src;
        }
        // No on-screen source thumbnail for attachments → scale from centre.
        zoomSourceRect.value = null;
        selectedImageSrc.value = src;
        selectedImageAlt.value = file.filename || "";
        imageModalOpen.value = true;
    } catch (error) {
        console.error("Failed to open attachment:", error);
    }
};

const deleteAttachment = async (attachment) => {
    try {
        await $fetch(`/api/data/attachment?id=${attachment.id}`, {
            method: "DELETE",
        });
        attachments.value = attachments.value.filter(
            (a) => a.id !== attachment.id,
        );
        // Keep the board tile's attachment count (and other viewers) in sync.
        emits("card-updated", {
            id: props.cardID,
            attachmentCount: attachments.value.length,
            attachments: attachments.value.map(({ filedata, ...meta }) => meta),
        });
        socket.emit("cardUpdated", {
            boardId: props.boardID,
            attachments: attachments.value,
            card: {
                id: props.cardID,
                attachmentCount: attachments.value.length,
            },
        });
    } catch (error) {
        console.error("Failed to delete attachment:", error);
    }
};

// Function to save the card data
// The title is a styled contenteditable, so a normal copy/cut puts the heading's
// rendered HTML (font size/weight/colour) on the clipboard — pasting it into an
// email or doc then carries that styling. Write only plain text instead.
const onTitleCopy = (e: ClipboardEvent) => {
    const text = window.getSelection()?.toString() ?? "";
    if (!text) return;
    e.preventDefault();
    e.clipboardData?.setData("text/plain", text);
    if (e.type === "cut") window.getSelection()?.deleteFromDocument();
};

const saveCard = async () => {
    try {
        await sendCard();
    } catch (err) {
        console.error("Failed to save card:", err);
    }
};

// The card as this dialog has it, sent to the server, with any `files` to add
// to it. Throws when the server does not take it.
const sendCard = async (files = []) => {
    if (cardTitle.value) {
        name.value = cardTitle.value.textContent || name.value;
    }
    const description = descriptionToSend();

    // Optimistically update the board immediately (while this modal is still
    // mounted) so a quick close→reopen shows the change even if the request —
    // and its post-save emit — outlives the modal.
    emits("card-updated", {
        id: props.cardID,
        name: name.value,
        content: description,
        status: currentStatus.value,
        dueDate: dueDate.value || null,
        repeatEvery: repeatEvery.value || null,
        assignees: [...assignedPeople.value],
        assignee: assignees.value[0] ?? null,
        assigneeName: assignedPeople.value[0]?.name ?? null,
        assigneeImage: assignedPeople.value[0]?.image ?? null,
        reminders: [...reminders.value],
        labels: cardLabels.value.map(({ id, name }) => ({ id, name })),
    });

    const response = await $fetch(`/api/data/card`, {
        method: "PUT",
        body: {
            cardID: props.cardID,
            name: name.value,
            content: description,
            status: currentStatus.value,
            files,
            dueDate: dueDate.value || null,
            repeatEvery: repeatEvery.value || null,
            assignees: assignees.value,
            reminders: reminders.value,
            labelIds: cardLabels.value.map((label) => label.id),
        },
    });
    descriptionOnServer = description;
    // The server decides what the card repeats as — it is the one that
    // knows whether the rhythm survived the edit.
    repeatEvery.value = response.card?.repeatEvery || "";
    // Update the attachments list with the new attachments
    if (response.attachments) {
        attachments.value = [...attachments.value, ...response.attachments];
    }

    // Include the prefetched comments and attachment metadata so the
    // board keeps a complete card object and the modal can be reopened
    // without a layout shift. The people on it come back from the server
    // with their names and pictures.
    emits("card-updated", {
        ...response.card,
        comments: comments.value,
        attachments: attachments.value.map(
            ({ filedata, ...meta }) => meta,
        ),
        reminders: response.card.reminders ?? reminders.value,
        labels: cardLabels.value.map(({ id, name }) => ({ id, name })),
    });
    socket.emit("cardUpdated", {
        boardId: props.boardID,
        attachments: attachments.value,
        card: response.card,
    });
    activityVersion.value += 1;
    return response.card;
};

// A second card with the same title, description, checklist, due date,
// reminders, assignee and attachments — and none of the comments, which are a
// conversation about one card rather than part of what the card is.
//
// The dialog closes on success: the copy is a different card, and leaving this
// one open over a board that now has two would say nothing about which is
// which. The board puts the new one directly under the original.
const duplicating = ref(false);

const duplicateCard = async () => {
    if (duplicating.value) return;
    duplicating.value = true;
    try {
        const data = await $fetch("/api/data/card-duplicate", {
            method: "POST",
            body: { cardID: props.cardID },
        });

        if (data.error) {
            await nuxtApp.callHook("app:toast", { message: data.error });
            return;
        }

        emits("card-duplicated", { card: data.card, after: props.card });
        socket.emit("cardCreated", {
            boardId: props.boardID,
            card: data.card,
            after: props.card?.id,
        });
        await nuxtApp.callHook("app:toast", {
            message: $t("cardDuplicated"),
        });
        boxOpen.value = false;
        setBodyScrollLock(false);
    } catch (err) {
        console.error("Failed to duplicate card:", err);
        await nuxtApp.callHook("app:toast", {
            message: $t("cardDuplicateFailed"),
        });
    } finally {
        duplicating.value = false;
    }
};

const deleteCard = async () => {
    try {
        const response = await $fetch(`/api/data/card`, {
            method: "DELETE",
            body: {
                cardID: props.cardID,
                name: name.value,
                content: content.value,
                status: currentStatus.value,
            },
        });

        await nuxtApp.callHook("app:toast", {
            message: $t("cardDeleted"),
        });
        boxOpen.value = false;
        setBodyScrollLock(false);
        emits("card-deleted", props.card);
        socket.emit("cardDeleted", {
            boardId: props.boardID,
            card: props.card,
        });
    } catch (err) {
        console.error("Failed to deleted card:", err);
    }
};

// Handle card updates from other users
const handleCardUpdated = (updatedCard, updatedAttachments) => {
    if (updatedCard.id === props.cardID) {
        name.value = updatedCard.name;
        // A description being written is left as it is (see saveDescription).
        if (updatedCard.content !== undefined) {
            descriptionOnServer = updatedCard.content;
            if (!editingDescription.value) content.value = updatedCard.content;
        }
        currentStatus.value = updatedCard.status;
        if (updatedCard.dueDate !== undefined)
            dueDate.value = updatedCard.dueDate || "";
        if (updatedCard.repeatEvery !== undefined)
            repeatEvery.value = updatedCard.repeatEvery || "";
        if (
            Array.isArray(updatedCard.assignees) ||
            updatedCard.assignee !== undefined
        ) {
            const people = peopleOn(updatedCard);
            for (const person of people) knownPeople.set(person.id, person);
            assignees.value = people.map((person) => person.id);
        }
        if (Array.isArray(updatedCard.reminders))
            reminders.value = [...updatedCard.reminders];
        if (Array.isArray(updatedCard.labels))
            cardLabels.value = [...updatedCard.labels];
        // Update attachments if they exist in the updated card
        if (updatedAttachments) {
            attachments.value = updatedAttachments;
        }
    }
};

// Load the board members for the assignee picker.
onMounted(async () => {
    if (!props.writeAccess) return;
    try {
        const data = await $fetch(
            `/api/data/members?boardId=${props.boardID}`,
        );
        if (data?.members) members.value = data.members;
    } catch (err) {
        console.error("Failed to load board members:", err);
    }
});

// Set up socket event listener for card updates (from other users). Keep a
// stable reference so it can actually be removed on unmount.
const onSocketUpdateCard = ({ card, attachments, boardId }) => {
    if (props.boardID === boardId && card.id === props.cardID) {
        handleCardUpdated(card, attachments);
    }
};
// --- Live presence -------------------------------------------------------
// Who else currently has this card open. The server tracks membership of the
// card's socket room; we send our identity on join and drop out on close.
const viewers = ref([]);
const otherViewers = computed(() =>
    viewers.value.filter((v) => v.id !== props.userID),
);

const onCardPresence = ({ cardID, users }) => {
    if (Number(cardID) === Number(props.cardID)) viewers.value = users || [];
};

// Announce ourselves to the card room. The identity comes from the page (which
// already resolved the session) rather than a fetch of our own: a fetch here
// races the mount, and when the modal is deep-linked via ?card= it loses that
// race, leaving the viewer invisible to everyone else.
const joinCardRoom = () => {
    const me = props.currentUser;
    socket.emit("joinCard", {
        cardID: props.cardID,
        boardID: props.boardID,
        user: me?.id
            ? {
                  id: me.id,
                  name: me.name,
                  image: me.image,
                  type: me.type || "human",
              }
            : undefined,
    });
};

onMounted(() => {
    socket.on("cardPresence", onCardPresence);
    // A reconnect gives us a new socket id, so the server no longer knows we
    // are here — re-announce instead of silently vanishing from the card.
    socket.on("connect", joinCardRoom);
    joinCardRoom();
});

onBeforeUnmount(() => {
    socket.off("cardPresence", onCardPresence);
    socket.off("connect", joinCardRoom);
    socket.emit("leaveCard", { cardID: props.cardID });
});

// The card as the server has it now, files and all.
const readCard = async () => {
    const fresh = await $fetch(`/api/data/card?cardID=${props.cardID}`);
    if (fresh?.card) handleCardUpdated(fresh.card, fresh.attachments);
};

// A card left open in a tab that was away shows what it was when the tab left.
// Back again, it reads itself — unless its description is being written at
// that moment, which is somebody's unsaved work and not to be replaced by the
// copy on the server. (That is a connection dropping under a person at work,
// not a tab coming back; the next save settles it either way.)
const resyncCard = async () => {
    if (editingDescription.value) return;
    try {
        await readCard();
    } catch (error) {
        console.error("Could not refresh the card:", error);
    }
};

let stopResync = () => {};
onMounted(() => {
    socket.on("updateCard", onSocketUpdateCard);
    stopResync = onResync(resyncCard);
});

onBeforeUnmount(() => {
    socket.off("updateCard", onSocketUpdateCard);
    stopResync();
    revokeAttachmentBlob();
});
</script>
