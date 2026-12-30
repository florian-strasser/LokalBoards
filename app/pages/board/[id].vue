<template>
    <div
        class="flex flex-col justify-between"
        :class="
            boardStyle === 'kanban' || boardStyle === 'mindmap'
                ? 'h-svh overflow-hidden'
                : 'min-h-svh'
        "
    >
        <!-- A mind map runs on up behind the header and the title rather than
             stopping at an edge below them, so on that layout they float above
             it: the map is seen through the space around their controls, and a
             press on that space goes through to the map — a card that has
             ended up behind the title is still a card you can open or drag.
             Only the controls themselves take a press (`pointer-events-auto`,
             here on the filter and the menu, in AppHeader on its three). -->
        <AppHeader :floating="boardStyle === 'mindmap'" />
        <div
            class="w-full pt-12 pb-7 grow-0 shrink-0"
            :class="{
                'relative z-20 pointer-events-none': boardStyle === 'mindmap',
            }"
        >
            <Connection
                :userID="userID"
                :boardID="boardID"
                @board-updated="handleBoardUpdated"
                @board-members-updated="handleBoardMembersUpdated"
                @board-deleted="handleBoardDeleted"
                @areas-updated="handleAreasUpdated"
                @card-created="handleCardCreated"
                @card-updated="handleCardUpdated"
                @card-moved="handleCardMoved"
                @card-orderd="handleCardOrderd"
                @card-deleted="handleCardDeleted"
                @area-created="handleNewArea"
                @area-updated="handleAreaUpdated"
                @area-deleted="handleDeleteArea"
                @comment-count-updated="handleCommentCountUpdated"
                @presence-updated="handlePresenceUpdated"
                @map-moved="handleMapMoved"
            />
            <div class="container">
                <div
                    v-if="accessError"
                    class="bg-primary text-white text-center py-3 px-6 rounded-lg"
                >
                    {{ accessError }}
                </div>
                <!-- Title and menu share one row: wrapping the menu onto its
                     own line cost a whole band of vertical space on a phone.
                     min-w-0 lets a long board name wrap inside its column
                     instead of pushing the menu away. -->
                <div v-else class="flex justify-between items-start gap-4">
                    <h1
                        class="min-w-0 text-3xl sm:text-5xl text-dark dark:text-white"
                    >
                        {{ boardName }}
                    </h1>
                    <!-- One menu instead of a row of icon buttons: it keeps the
                         header compact on small screens and new actions cost a
                         list entry rather than another icon to tell apart.
                         The owner manages the board; everyone else can take a
                         copy of it and show themselves out (a board needs its
                         owner, so there is no "leave" for them — they archive
                         it instead). -->
                    <!-- The wrapper carries the one-line height that aligns
                         the button with the title's first line. ActionMenu's own
                         root must stay a plain block: its dropdown sets no `top`
                         and relies on its static position to sit below. -->
                    <div
                        v-if="!accessError"
                        class="pointer-events-auto flex h-9 shrink-0 items-center gap-2 sm:h-12"
                    >
                    <BoardFilter
                        v-model="boardFilter"
                        :labels="boardLabels"
                        :assignees="filterAssignees"
                    />
                    <ActionMenu
                        :tooltip="$t('moreOptions')"
                        :data-onboarding="
                            userID === boardUser ? 'invite' : undefined
                        "
                    >
                        <template v-if="userID === boardUser">
                            <button
                                type="button"
                                @click="openModal"
                                :class="menuItemClass"
                            >
                                <Pencil class="size-4 shrink-0" />
                                {{ $t("boardSettings") }}
                            </button>
                            <button
                                type="button"
                                @click="openInviteModal"
                                :class="menuItemClass"
                            >
                                <UserRoundPlus class="size-4 shrink-0" />
                                {{ $t("inviteUsers") }}
                            </button>
                            <button
                                type="button"
                                @click="duplicateModal = true"
                                :class="menuItemClass"
                            >
                                <CopyPlus class="size-4 shrink-0" />
                                {{ $t("duplicateBoard") }}
                            </button>
                        </template>
                        <!-- For everybody who can see the board: every card
                             and file in it is something they could already
                             open one at a time. -->
                        <button
                            type="button"
                            @click="exportBoard"
                            :class="menuItemClass"
                        >
                            <Download class="size-4 shrink-0" />
                            {{ $t("exportBoard") }}
                        </button>
                        <button
                            type="button"
                            @click="exportBoardCsv"
                            :class="menuItemClass"
                        >
                            <FileSpreadsheet class="size-4 shrink-0" />
                            {{ $t("exportSpreadsheet") }}
                        </button>
                        <template v-if="userID === boardUser">
                            <button
                                type="button"
                                @click="archiveModal = true"
                                :class="menuItemClass"
                            >
                                <ArchiveRestore class="size-4 shrink-0" />
                                {{ $t("archive") }}
                            </button>
                            <button
                                type="button"
                                @click="openDeleteBoard"
                                :class="menuItemDestructiveClass"
                            >
                                <Archive class="size-4 shrink-0" />
                                {{ $t("deleteBoard") }}
                            </button>
                        </template>
                        <button
                            v-else
                            type="button"
                            @click="openLeaveBoard"
                            :class="menuItemDestructiveClass"
                        >
                            <Ban class="size-4 shrink-0" />
                            {{ $t("leaveBoard") }}
                        </button>
                    </ActionMenu>
                    </div>
                </div>
            </div>
        </div>
        <!-- An archived board still opens from a link or a bookmark: refusing
             to show somebody their own board is a strange way to tell them it
             is safe. So it says what it is instead, and the owner can put it
             back from here. -->
        <div
            v-if="boardArchived && !accessError"
            class="bg-primary/10 mx-8 mb-2 flex flex-wrap items-center gap-3 rounded-lg px-4 py-3 dark:bg-white/10"
            :class="{ 'relative z-20': boardStyle === 'mindmap' }"
        >
            <ArchiveRestore class="text-primary size-5 shrink-0" />
            <span class="text-dark grow dark:text-white">{{
                $t("boardArchivedNotice")
            }}</span>
            <button
                v-if="userID === boardUser"
                type="button"
                class="bg-primary hover:bg-primary-hover rounded-lg px-3 py-1.5 text-sm text-white"
                @click="restoreBoard"
            >
                {{ $t("restore") }}
            </button>
        </div>
        <div
            ref="boardScroller"
            class="@container w-full grow min-h-0 bg-slate dark:bg-dark"
            :class="{
                'overflow-x-auto overflow-y-hidden': boardStyle !== 'mindmap',
                'overflow-visible': boardStyle === 'mindmap',
                'pb-10': boardStyle === 'todo',
                // `scroll-pl-8` matches the areas wrapper's own `px-8`: without
                // it a snapped area's left edge lands flush with the scroll
                // container's edge rather than at the same 2rem inset as
                // everything else on the page, including the header's logo.
                'snap-x snap-mandatory scroll-pl-8':
                    boardStyle === 'kanban' && !areaSnapSuspended,
            }"
            :style="
                anyModalOpen && boardStyle !== 'mindmap'
                    ? {
                          overflowX: 'hidden',
                          paddingBottom: horizontalScrollbar
                              ? `${horizontalScrollbar}px`
                              : undefined,
                      }
                    : undefined
            "
        >
            <!-- The horizontal padding lives on the areas wrapper itself (not a
                 wrapping .container) and, for kanban, the wrapper is sized to
                 w-max so its right padding is part of the scroll width. That
                 keeps a 2rem gutter on both ends — at maximum scroll the last
                 area lines up with the header's right edge instead of running to
                 the viewport edge (Safari otherwise drops a flex container's
                 padding-right on overflow). -->
            <MindMap
                v-if="!accessError && boardStyle === 'mindmap'"
                :boardID="boardID"
                :boardName="boardName"
                :board="boardNode"
                :areas="areas"
                :cards="cards"
                :writeAccess="writeAccess"
                :userID="userID"
                :filtering="filtering"
                :cardVisible="cardVisible"
                :unreadCardIds="unreadCardIds"
                v-model:cardModal="cardModal"
                @card-created="handleLocalCardCreated"
                @card-moved="handleCardMovedByDialog"
                @area-new="createAreaOnMap"
                @area-renamed="updateAreaName"
                @area-deleted="openDeleteAreaModal"
                @card-menu="openCardMenu"
                v-model:renamingCardId="renamingCardId"
                :renameCard="renameCard"
            />
            <div
                v-else-if="!accessError"
                ref="areasWrapper"
                data-onboarding="areas"
                class="px-8"
                :class="{
                    'flex h-full w-max items-start gap-x-5 pt-4 pb-8':
                        boardStyle === 'kanban',
                    'mt-4 space-y-5': boardStyle === 'todo',
                }"
            >
                    <div
                        v-for="(area, areaIndex) in areas"
                        :key="area.id"
                        class="p-4 space-y-1 rounded-lg bg-white dark:bg-slate"
                        :class="{
                            'flex max-h-full min-h-0 w-92 max-w-[calc(100cqw-4rem)] shrink-0 grow-0 flex-col snap-start':
                                boardStyle == 'kanban',
                            'w-full': boardStyle == 'todo',
                        }"
                    >
                        <div class="flex justify-between items-center">
                            <input
                                v-model="area.name"
                                @blur="updateAreaName(area)"
                                :disabled="!writeAccess"
                                class="font-bold bg-transparent text-dark dark:text-white focus:outline-none shrink grow"
                            />
                            <!-- How many cards are in this column — and, while
                                 a filter is on, how many of them you are being
                                 shown, so a column that has gone quiet is
                                 telling you why. -->
                            <span
                                v-if="cards[area.id]?.length"
                                class="text-gray shrink-0 grow-0 px-2 text-sm tabular-nums"
                            >
                                <template v-if="filtering"
                                    >{{ visibleCount(area.id) }} / </template
                                >{{ cards[area.id].length }}
                            </span>
                            <button
                                v-if="writeAccess"
                                @click="openDeleteAreaModal(area.id)"
                                class="text-primary hover:text-primary-hover shrink-0 grow-0"
                                v-tooltip="$t('deleteAreaButton')"
                            >
                                <Archive class="size-5" />
                            </button>
                        </div>
                        <div
                            v-if="cards[area.id]"
                            :data-area-id="area.id"
                            class="card-wrapper -mx-1 -mt-1"
                            :class="{
                                // A scroll container clips whatever leaves it,
                                // on both axes — a browser told to scroll one
                                // direction stops overflow escaping the other.
                                // The unread marker is a `ring-2`, drawn 2px
                                // *outside* the card's box, so it was being
                                // shaved off at every edge of the list. This
                                // padding is the room it is drawn into, and it
                                // keeps the scrollbar off the cards.
                                //
                                // The sides and the top give that space back
                                // (`-mx-1 -mt-1`) so the cards stay where the
                                // column's own `space-y-1` puts them. The
                                // bottom keeps it: there the padding is the gap
                                // between the last card and the button below.
                                'min-h-0 grow overflow-y-auto':
                                    boardStyle === 'kanban',
                            }"
                        >
                            <!-- `card-list` carries the padding, and does so
                                 from CSS rather than from a binding on
                                 `cards[area.id]`: SortableJS drops a card by
                                 moving the element itself, so this list can hold
                                 a card while that array still says it is empty.
                                 A binding left the freshly dropped card
                                 unpadded — 8px wider than the column and sitting
                                 4px high — until the page was reloaded. -->
                            <div class="card-list space-y-1">
                                <!-- Hidden rather than left out of the
                                     list: SortableJS drags the DOM children it
                                     is given, and a filtered array would have
                                     it computing positions in a list the board
                                     does not actually hold. Dragging keeps
                                     working while a filter is on, and lands
                                     where it looks like it landed. -->
                                <CardTile
                                    v-for="card in cards[area.id]"
                                    :key="card.id"
                                    :card="card"
                                    :class="{
                                        hidden:
                                            filtering &&
                                            !cardVisible(card) &&
                                            renamingCardId !== card.id,
                                    }"
                                    :has-unread="unreadCardIds.has(card.id)"
                                    :viewers="viewersFor(card.id)"
                                    :renaming="renamingCardId === card.id"
                                    :rename="renameCard"
                                    v-model="cardModal"
                                    @contextmenu="openCardMenu($event, card.id)"
                                    @renamed="renamingCardId = null"
                                />
                            </div>
                        </div>
                        <NewCardForm
                            v-if="writeAccess"
                            :data-onboarding="
                                areaIndex === 0 ? 'new-card' : undefined
                            "
                            :boardID="boardID * 1"
                            :areaID="area.id"
                            :userID="userID"
                            @card-created="handleLocalCardCreated"
                        />
                    </div>
                    <div
                        v-if="writeAccess"
                        :class="{
                            // Always a column's width, open or not: sizing it
                            // to its content while idle made the whole board jump
                            // sideways the moment the form appeared.
                            'w-92 max-w-[calc(100cqw-4rem)] shrink-0 grow-0 snap-start':
                                boardStyle == 'kanban',
                            'w-full': boardStyle == 'todo',
                        }"
                    >
                        <button
                            v-if="!newAreaCreation"
                            @click="createNewArea"
                            data-onboarding="new-area"
                            class="bg-white dark:bg-slate text-dark dark:text-white hover:bg-primary-hover hover:text-white p-4 rounded-lg flex w-full items-center gap-x-1"
                        >
                            <Plus :stroke-width="1.5" class="size-5" /><span>{{
                                $t("createNewArea")
                            }}</span>
                        </button>
                        <form
                            v-else
                            @submit.prevent="createArea"
                            class="bg-white dark:bg-slate p-4 rounded-lg"
                        >
                            <input
                                v-model="newAreaName"
                                ref="newAreaInput"
                                :placeholder="$t('enterAnAreaName')"
                                class="font-bold bg-transparent text-dark dark:text-white focus:outline-none w-full"
                            />
                            <div class="flex gap-x-1 mt-2">
                                <input
                                    type="submit"
                                    class="bg-primary hover:bg-primary-hover px-4 py-2 rounded-lg text-white"
                                    :value="$t('createArea')"
                                />
                                <button
                                    type="button"
                                    @click="newAreaCreation = false"
                                    class="px-4 bg-primary/10 dark:bg-white/10 text-primary dark:text-white hover:bg-primary-hover hover:text-white rounded-lg"
                                >
                                    <X class="size-5" />
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
        </div>
        <ModalWindow v-model="optionsActive">
            <!-- The same form the dashboard's tile menu opens. -->
            <BoardSettingsForm
                :board="{
                    id: boardID * 1,
                    name: boardName,
                    style: boardStyle,
                    status: boardStatus,
                    image: boardImage,
                    color: boardColor,
                }"
                :userID="userID"
                @saved="onBoardSaved"
            />
        </ModalWindow>
        <ModalWindow v-if="userID === boardUser" v-model="deleteModal">
            <h2 class="text-4xl text-dark dark:text-white mb-3">
                {{ $t("deleteBoardTitle") }}
            </h2>
            <p class="mb-6">{{ $t("deleteBoardText") }}</p>
            <button
                @click="deleteBoard"
                type="button"
                class="button bg-primary hover:bg-primary-hover w-full text-center px-6 py-3 rounded-lg text-white cursor-pointer"
            >
                {{ $t("deleteBoardBtn") }}
            </button>
        </ModalWindow>
        <ModalWindow v-if="userID !== boardUser" v-model="leaveModal">
            <h2 class="text-4xl text-dark dark:text-white mb-3">
                {{ $t("leaveBoardTitle") }}
            </h2>
            <p class="mb-6">{{ $t("leaveBoardText") }}</p>
            <button
                @click="leaveBoard"
                type="button"
                class="button bg-primary hover:bg-primary-hover w-full text-center px-6 py-3 rounded-lg text-white cursor-pointer"
            >
                {{ $t("leaveBoardBtn") }}
            </button>
        </ModalWindow>
        <ModalWindow v-if="userID === boardUser" v-model="inviteModal">
            <InviteModal :boardID="boardID" :invitations="invitations" />
        </ModalWindow>
        <DuplicateBoardModal
            v-model="duplicateModal"
            :boardID="boardID * 1"
            :sourceName="boardName"
            @duplicated="(board) => navigateTo(`/board/${board.id}`)"
        />
        <ArchiveModal
            v-model="archiveModal"
            :boardID="boardID * 1"
            @restored="reloadAreas"
        />
        <ModalWindow v-model="deleteAreaModal">
            <h2 class="text-4xl text-dark dark:text-white mb-3">
                {{ $t("deleteAreaHeadline") }}
            </h2>
            <p class="mb-6">{{ $t("deleteAreaText") }}</p>
            <button
                @click="deleteArea(deleteAreaModal)"
                type="button"
                class="button bg-primary hover:bg-primary-hover w-full text-center px-6 py-3 rounded-lg text-white cursor-pointer"
            >
                {{ $t("deleteAreaButton") }}
            </button>
        </ModalWindow>
        <!-- What a right click on a card offers: see `openCardMenu`. -->
        <ContextMenu ref="contextMenu" />
        <ModalWindow v-model="moveCardModal">
            <MoveCardForm
                v-if="menuCard"
                :key="menuAsked"
                :card="menuCard"
                :areas="areas"
                :cardsByArea="cards"
                @cancel="moveCardModal = false"
                @moved="
                    (move) => {
                        moveCardModal = false;
                        handleCardMovedByDialog(move);
                    }
                "
            />
        </ModalWindow>
        <ModalWindow v-model="deleteCardModal">
            <h2 class="text-4xl text-dark dark:text-white mb-4">
                {{ $t("deleteCardTitle") }}
            </h2>
            <button
                @click="deleteCard(menuCard)"
                type="button"
                class="button bg-primary hover:bg-primary-hover w-full text-center px-6 py-3 rounded-lg text-white cursor-pointer"
            >
                {{ $t("deleteCardBtn") }}
            </button>
        </ModalWindow>
        <ModalWindow v-model="cardModalOpen" :hideClose="true" wide>
            <CardModal
                v-if="cardModal && selectedCard"
                :card="selectedCard"
                :cardID="cardModal"
                :boardID="boardID * 1"
                :writeAccess="writeAccess"
                :userID="userID"
                :currentUser="session.data.user"
                :openInEditMode="editCardId === cardModal"
                :highlightCommentId="highlightComment"
                :areas="areas"
                :cardsByArea="cards"
                :boardLabels="boardLabels"
                @labels-changed="loadLabels"
                v-model="cardModalOpen"
                @card-updated="handleCardUpdated"
                @delete-card="deleteCard(selectedCard)"
                @duplicate-card="duplicateCard(selectedCard)"
                @card-moved="handleCardMovedByDialog"
                @comment-count-updated="handleCommentCountUpdated"
            />
        </ModalWindow>
    </div>
</template>
<script setup lang="ts">
import { onResync, socket } from "~/lib/socket";
import {
    assigneesOf,
    filterFromQuery,
    isFiltering,
    matchesFilter,
    sameFilter,
    sameQuery,
    withFilterQuery,
} from "@/utils/boardFilter";
import Sortable from "sortablejs";
import {
    Archive,
    ArchiveRestore,
    CopyPlus,
    Download,
    Maximize2,
    MoveRight,
    Pencil,
    UserRoundPlus,
    Ban,
    X,
    FileSpreadsheet,
} from "@lucide/vue";
import { Plus } from "@lucide/vue";

const nuxtApp = useNuxtApp();

const { data: session } = await useFetch("/api/auth/get-session");
const userID = session.value.data.user.id;

const route = useRoute();
const boardID = ref(route.params.id);

const boardName = ref($t("untitledBoard"));
const boardUser = ref(false);
// An archived board is off everybody's dashboard but still opens from a link or
// a bookmark, because refusing to show somebody their own board is a strange
// way to tell them it is safe. What it does instead is say so, at the top.
const boardArchived = ref(false);

const restoreBoard = async () => {
    try {
        await $fetch("/api/data/archive", {
            method: "POST",
            body: { type: "board", id: boardID.value * 1 },
        });
        boardArchived.value = false;
        await nuxtApp.callHook("app:toast", { message: $t("boardRestored") });
    } catch (err) {
        console.error("Could not restore this board:", err);
    }
};
const boardStyle = ref("kanban");
// Where the board's own node sits when it is drawn as a mind map — the root
// everything else hangs off. Empty until somebody drags it.
const boardNode = reactive({ mapX: null, mapY: null });
const boardStatus = ref("private");
const boardImage = ref(null);
const boardColor = ref(null);

const accessError = ref("");
const optionsActive = ref(false);

const deleteModal = ref(false);
const deleteAreaModal = ref(false);
const inviteModal = ref(false);
const invitations = ref([]);

// Add fetchInvitations function
const fetchInvitations = async () => {
    try {
        const { data, error } = await useFetch(
            `/api/data/invite?boardId=${boardID.value}&userId=${userID}`,
            {
                method: "GET",
            },
        );

        if (error.value) {
            console.error("Error fetching invitations:", error.value);
        } else if (data.value?.invitations) {
            invitations.value = data.value.invitations;
        }
    } catch (err) {
        console.error("Error:", err);
    }
};

const areasWrapper = ref(null);
// Lock horizontal scrolling of the board while a modal is open.
const { isOpen: anyModalOpen } = useModalOpen();

// Hiding the board's horizontal scrollbar while a dialog is open gives its
// height back to the content, and since the areas are sized to the space
// available they grow by exactly that much — the columns jump taller as the
// dialog opens and back as it closes. The same trick the page's scroll lock
// uses: measure the bar and re-add its size as padding, so the box the areas
// are measured against does not change.
//
// Measured on the way in, while the bar is still there — once `overflow-x` is
// hidden it is gone and the measurement reads zero. The watcher runs before the
// style is applied, which is what makes that possible.
const boardScroller = ref<HTMLElement | null>(null);
const horizontalScrollbar = ref(0);

watch(anyModalOpen, (open) => {
    const el = boardScroller.value;
    if (!open || !el) return;
    // `offsetHeight - clientHeight` is the scrollbar *and* the borders; this
    // element has none today, but reading the difference as "the scrollbar"
    // would quietly start over-compensating the day it gets one.
    const style = getComputedStyle(el);
    const borders =
        parseFloat(style.borderTopWidth) + parseFloat(style.borderBottomWidth);
    horizontalScrollbar.value = Math.max(
        0,
        el.offsetHeight - el.clientHeight - borders,
    );
});
const areas = ref([]);
const cards = ref({});

// What the board is currently showing. Held here and applied in the browser to
// the cards already loaded — and kept in the address, so a filtered board is a
// link that opens filtered. See the watchers beside the card's own parameter.
const boardFilter = ref(filterFromQuery(route.query));
const filtering = computed(() => isFiltering(boardFilter.value));
const cardVisible = (card) => matchesFilter(card, boardFilter.value);
const visibleCount = (areaId) =>
    (cards.value[areaId] || []).filter(cardVisible).length;
const filterAssignees = computed(() =>
    assigneesOf(Object.values(cards.value).flat(), $t("unassigned")),
);

// Guided-tour progress: advance when the user completes each step's action.
const onboarding = useOnboarding();
watch(
    () => areas.value.length,
    (n) => {
        if (n >= 2) onboarding.advance("create-areas");
    },
);
watch(
    () =>
        Object.values(cards.value).reduce(
            (sum, list) => sum + (list?.length || 0),
            0,
        ),
    (n) => {
        if (n >= 1) onboarding.advance("add-card");
    },
);

// The header bell's unread state; refreshed whenever this page marks
// notifications read.
const { refresh: refreshNotifications } = useNotifications();

const cardModal = ref(false);

// Card ids on this board that still have unread notifications for the user;
// drives the "unread changes" highlight on the card tiles.
const unreadCardIds = ref(new Set());

// Load which cards on this board still have unread notifications for this user.
// The words this board is already using. Held here rather than in the card
// modal so a label typed on one card is offered on the next one opened, without
// a reload — nothing on the board is driven by this list, it is only what gets
// suggested.
const boardLabels = ref([]);

// With the visitor's cookie when the page is drawn on the server: a plain
// `$fetch` there goes out without it, was refused, and wrote an error to the
// server's log on every board anybody opened. In the browser it is `$fetch`.
const requestFetch = useRequestFetch();

const loadLabels = async () => {
    try {
        const data = await requestFetch(
            `/api/data/labels?boardId=${boardID.value}`,
        );
        boardLabels.value = data?.labels ?? [];
    } catch (err) {
        console.error("Could not load the board's labels:", err);
    }
};

const refreshUnreadCards = async () => {
    try {
        // Just the ids, and just this board's: asking for the notifications
        // themselves meant downloading every message the account had ever
        // received — with its actor and avatar — to end up with this handful.
        const res = await $fetch(
            `/api/data/notifications?unreadCards=1&boardId=${boardID.value}`,
        );
        const ids = new Set(res?.cardIds || []);
        // A card that's already open is being read; never highlight it.
        if (cardModal.value) ids.delete(cardModal.value);
        unreadCardIds.value = ids;
    } catch (err) {
        console.error("Error loading unread cards:", err);
    }
};

// Opening a card marks its notifications read; opening the board marks the
// board-level (non-card) ones read. See server/api/data/notifications.ts.
// The header bell reads the same shared state, so refresh it once the server
// has been updated — otherwise its unread dot keeps glowing until a reload.
const markCardNotificationsRead = (cardId) =>
    $fetch(`/api/data/notifications?cardId=${cardId}`, {
        method: "PATCH",
    })
        .then(() => refreshNotifications(userID))
        .catch((err) =>
            console.error("Error marking card notifications read:", err),
        );
const markBoardNotificationsRead = () =>
    $fetch(`/api/data/notifications?boardId=${boardID.value}`, {
        method: "PATCH",
    })
        .then(() => refreshNotifications(userID))
        .catch((err) =>
            console.error("Error marking board notifications read:", err),
        );

// Drives the modal's open/close animation. `cardModal` (the card id) is kept a
// little longer so the card content stays mounted through the close animation
// (otherwise the box would collapse mid-exit).
const cardModalOpen = ref(false);
let cardModalCloseTimer;
watch(cardModal, (id) => {
    if (id) {
        cardModalOpen.value = true;
        // Viewing a card clears its unread highlight and marks it read.
        unreadCardIds.value.delete(id);
        markCardNotificationsRead(id);
    }
});
watch(cardModalOpen, (isOpen) => {
    clearTimeout(cardModalCloseTimer);
    // Clearing the id (which unmounts the content) is deferred so the card
    // stays mounted through the close animation. The watch on `cardModal`
    // below then updates the URL and resets edit mode.
    if (!isOpen) {
        cardModalCloseTimer = setTimeout(() => {
            cardModal.value = false;
        }, 450);
    }
});

// Id of a card just created in this session that should open directly in edit
// mode the first time it is opened. Cleared once that card's modal is closed.
const editCardId = ref(null);

// The currently opened card, resolved from the already-loaded board data so
// the modal can render instantly without refetching.
const selectedCard = computed(() => findCard(cardModal.value));

// A card of this board by its id, in whichever area it is now.
const findCard = (id) => {
    if (!id) return null;
    for (const areaId in cards.value) {
        const found = cards.value[areaId].find((card) => card.id === id);
        if (found) return found;
    }
    return null;
};

const newAreaName = ref("");
const newAreaCreation = ref(false);
const newAreaInput = ref(null);

const writeAccess = ref(false);

const router = useRouter();

// The filter and the address follow each other. Changing the filter replaces
// the address rather than adding to the history, so Back leaves the board
// instead of taking the chips off one at a time; changing the address — Back
// itself, or a filtered link to this board followed while it is open — sets
// the filter.
watch(boardFilter, (filter) => {
    const query = withFilterQuery(route.query, filter);
    if (!sameQuery(query, route.query)) router.replace({ query });
});
watch(
    () => route.query,
    (query) => {
        const incoming = filterFromQuery(query);
        if (!sameFilter(incoming, boardFilter.value))
            boardFilter.value = incoming;
    },
);

const exportBoard = () =>
    startDownload(`/api/data/board-export?boardId=${boardID.value}`);
// The cards as rows, for a spreadsheet.
const exportBoardCsv = () =>
    startDownload(
        `/api/data/board-export?boardId=${boardID.value}&format=csv`,
    );

// Sync cardModal with query param
if (route.query.card) {
    cardModal.value = route.query.card * 1;
}

// A search hit on a comment links to the comment itself, not just its card:
// `?card=12&comment=34` opens the card and scrolls that comment into view.
const highlightComment = ref(
    route.query.comment ? route.query.comment * 1 : null,
);
watch(
    () => route.query.comment,
    (id) => {
        highlightComment.value = id ? id * 1 : null;
    },
);

// Watch for modal changes and update URL
watch(cardModal, (newVal, oldVal) => {
    if (newVal) {
        router.push({ query: { ...route.query, card: newVal } });
    } else {
        const { card, comment, ...rest } = route.query;
        highlightComment.value = null;
        router.push({ query: rest });
        // Once the freshly created card has been opened and closed, subsequent
        // opens should show the normal read-only view.
        if (oldVal && oldVal === editCardId.value) {
            editCardId.value = null;
        }
    }
});

// Open/close the card modal when the `card` query changes without a full page
// load — e.g. clicking a notification for a card on the board you're already
// viewing (same route, so setup doesn't re-run), or Back with a card open.
// Guarded so it doesn't loop with the watcher above that writes the query.
watch(
    () => route.query.card,
    (card) => {
        const id = card ? card * 1 : false;
        if (id === cardModal.value) return;
        if (id) {
            cardModal.value = id;
            setBodyScrollLock(true);
        } else if (cardModalOpen.value) {
            // Closed the way the dialog's own button closes it: through the
            // animation, which clears the id once it has run. Clearing the id
            // here instead took the card out of a dialog that nothing told to
            // close, and left an empty box over the board catching every click.
            cardModalOpen.value = false;
        } else {
            cardModal.value = false;
        }
    },
);

const createNewArea = async () => {
    newAreaName.value = "";
    newAreaCreation.value = true;
    nextTick(() => {
        if (newAreaInput.value) {
            newAreaInput.value.focus();
        }
    });
};

const handleCardUpdated = (updatedCard) => {
    // A card arriving from somebody else may be wearing a word this board has
    // not seen yet. Learning it here is what keeps the list offered when adding
    // a label current for everyone on the board, rather than only for whoever
    // typed it.
    if (Array.isArray(updatedCard.labels)) {
        const known = new Set(boardLabels.value.map((label) => label.id));
        const arrivals = updatedCard.labels.filter(
            (label) => label?.id && !known.has(label.id),
        );
        if (arrivals.length)
            boardLabels.value = [...boardLabels.value, ...arrivals];
    }

    // Locate the card by id across all areas — the payload may omit `area`
    // (e.g. an optimistic update from the modal).
    for (const areaId in cards.value) {
        const list = cards.value[areaId];
        const index = list.findIndex((card) => card.id === updatedCard.id);
        if (index !== -1) {
            // Merge instead of replace so prefetched comments/attachments are
            // preserved when the payload doesn't include them.
            list[index] = { ...list[index], ...updatedCard };
            return;
        }
    }
};

const handleCardMoved = (movedCard) => {
    const cardId = movedCard.cardId;
    const fromArray = movedCard.fromAreaId;
    const toArray = movedCard.toAreaId;
    const newIndex = movedCard.newIndex;
    const currentIndex = cards.value[fromArray].findIndex(
        (item) => item.id === cardId * 1,
    );
    if (currentIndex === -1) {
        console.error("Item not found in the array.");
    } else {
        const [itemToMove] = cards.value[fromArray].splice(currentIndex, 1);
        // The card says which area it is in, wherever it was moved from: what
        // is done with it next goes by that.
        itemToMove.area = Number(toArray);
        cards.value[toArray].splice(newIndex, 0, itemToMove);
    }
};

const handleCardOrderd = (orderdCard) => {
    const newIndex = orderdCard.newIndex;
    const currentIndex = cards.value[orderdCard.areaId].findIndex(
        (item) => item.id === orderdCard.cardId * 1,
    );
    if (currentIndex === -1) {
        console.error("Item not found in the array.");
    } else {
        const [itemToMove] = cards.value[orderdCard.areaId].splice(
            currentIndex,
            1,
        );
        cards.value[orderdCard.areaId].splice(newIndex, 0, itemToMove);
    }
};

// Looked for by id in every area, not in the one the card names: it may come
// from somebody whose page has not heard yet that the card was moved.
const handleCardDeleted = (card) => {
    for (const areaId in cards.value) {
        const index = cards.value[areaId].findIndex(
            (item) => item.id === card.id,
        );
        if (index !== -1) {
            cards.value[areaId].splice(index, 1);
            return;
        }
    }
};

// A right click on a card, in any of the three layouts: what the open card's ⋮
// offers and renaming it, without opening it first. Somebody who may only read
// the board can do none of it, and gets the browser's own menu as before.
const contextMenu = ref(null);
const menuCardId = ref(null);
const menuCard = computed(() => findCard(menuCardId.value));
// The card whose name is being typed over, where the card is.
const renamingCardId = ref(null);
const moveCardModal = ref(false);
const deleteCardModal = ref(false);
// Counts the dialogs asked for, so that the move form starts anew each time.
const menuAsked = ref(0);

const openCardMenu = (event, id) => {
    if (!writeAccess.value) return;
    const ask = (dialog) => () => {
        menuCardId.value = id;
        menuAsked.value += 1;
        dialog.value = true;
    };
    contextMenu.value?.open(event, [
        {
            label: $t("openCard"),
            icon: Maximize2,
            onSelect: () => (cardModal.value = id),
        },
        {
            label: $t("renameCard"),
            icon: Pencil,
            onSelect: () => (renamingCardId.value = id),
        },
        {
            label: $t("moveCard"),
            icon: MoveRight,
            onSelect: ask(moveCardModal),
        },
        {
            label: $t("duplicateCard"),
            icon: CopyPlus,
            onSelect: () => duplicateCard(findCard(id)),
        },
        {
            label: $t("deleteCardBtn"),
            icon: Archive,
            destructive: true,
            onSelect: ask(deleteCardModal),
        },
    ]);
};

// Saving a card replaces its description, state and due date along with its
// name, so they are read fresh and sent back as they are: a tile that has
// missed a change must not undo it by being renamed.
const renameCard = async (cardID, name) => {
    const { card } = await $fetch(`/api/data/card?cardID=${cardID}`);
    const saved = await $fetch("/api/data/card", {
        method: "PUT",
        body: {
            cardID,
            name,
            content: card.content,
            status: card.status,
            dueDate: card.dueDate,
        },
    });
    handleCardUpdated(saved.card);
    socket.emit("cardUpdated", {
        boardId: boardID.value * 1,
        card: saved.card,
    });
};

// A second card with the same title, description, checklist, due date,
// reminders, people and attachments, and none of the comments, which are a
// conversation about one card rather than part of what the card is.
//
// An open card closes: the copy is a different card, and leaving this one open
// over a board that now has two would say nothing about which is which. The
// copy goes directly under the original.
let duplicating = false;
const duplicateCard = async (card) => {
    if (!card || duplicating) return;
    duplicating = true;
    try {
        const { card: copy } = await $fetch("/api/data/card-duplicate", {
            method: "POST",
            body: { cardID: card.id },
        });
        cardModalOpen.value = false;
        handleCardDuplicated({ card: copy, after: card });
        socket.emit("cardCreated", {
            boardId: boardID.value * 1,
            card: copy,
            after: card.id,
        });
        await nuxtApp.callHook("app:toast", { message: $t("cardDuplicated") });
    } catch (err) {
        console.error("Failed to duplicate card:", err);
        await nuxtApp.callHook("app:toast", {
            message: $t("cardDuplicateFailed"),
        });
    } finally {
        duplicating = false;
    }
};

const deleteCard = async (card) => {
    if (!card) return;
    deleteCardModal.value = false;
    try {
        await $fetch("/api/data/card", {
            method: "DELETE",
            body: { cardID: card.id },
        });
        cardModalOpen.value = false;
        handleCardDeleted(card);
        socket.emit("cardDeleted", { boardId: boardID.value * 1, card });
        await nuxtApp.callHook("app:toast", { message: $t("cardDeleted") });
    } catch (err) {
        console.error("Could not delete the card:", err);
        await nuxtApp.callHook("app:toast", { message: $t("error") });
    }
};

// The move dialog decided where the card should go; this carries it out. The
// drop handler has SortableJS to move the element for it — nothing has touched
// the page here, so the local lists are updated through the same two handlers
// the socket uses when somebody else moves a card.
const handleCardMovedByDialog = async ({
    cardId,
    fromAreaId,
    toAreaId,
    newIndex,
}) => {
    if (!cards.value[fromAreaId]) return;
    if (!cards.value[toAreaId]) cards.value[toAreaId] = [];

    const sameArea = Number(fromAreaId) === Number(toAreaId);
    if (sameArea) {
        handleCardOrderd({ areaId: toAreaId, cardId, newIndex });
    } else {
        handleCardMoved({ cardId, fromAreaId, toAreaId, newIndex });
    }

    try {
        if (sameArea) {
            await $fetch("/api/data/cardOrder", {
                method: "POST",
                body: { cardId, areaId: toAreaId, newIndex },
            });
            socket.emit("cardOrderd", {
                boardId: boardID.value,
                cardId,
                areaId: toAreaId,
                newIndex,
            });
        } else {
            await $fetch("/api/data/cardMove", {
                method: "POST",
                body: { cardId, fromAreaId, toAreaId, newIndex },
            });
            socket.emit("cardMoved", {
                boardId: boardID.value,
                cardId,
                fromAreaId,
                toAreaId,
                newIndex,
            });
        }
        await nuxtApp.callHook("app:toast", { message: $t("cardMoved") });
    } catch (error) {
        console.error("Error moving card:", error);
        await nuxtApp.callHook("app:toast", { message: $t("moveCardFailed") });
    }
};

// The map has no column to type a name into, so a new area arrives with one to
// be typed over on the node itself.
const createAreaOnMap = async () => {
    newAreaName.value = $t("newAreaName");
    await createArea();
};

// Somebody else dragged a branch. Written into the same places the board's own
// data holds, so the map redraws whether or not it is the layout in front of
// this person right now.
const applyMapNodes = (nodes) => {
    for (const node of nodes || []) {
        if (node.kind === "board") {
            boardNode.mapX = node.x;
            boardNode.mapY = node.y;
        } else if (node.kind === "area") {
            const area = areas.value.find(
                (item) => Number(item.id) === Number(node.id),
            );
            if (area) {
                area.mapX = node.x;
                area.mapY = node.y;
            }
        } else if (node.kind === "card") {
            for (const list of Object.values(cards.value)) {
                const card = list.find(
                    (item) => Number(item.id) === Number(node.id),
                );
                if (card) {
                    card.mapX = node.x;
                    card.mapY = node.y;
                    break;
                }
            }
        }
    }
};

const handleMapMoved = ({ boardId, nodes }) => {
    if (Number(boardId) !== Number(boardID.value)) return;
    applyMapNodes(nodes);
};

const createArea = async () => {
    try {
        const data = await $fetch("/api/data/area", {
            method: "POST",
            body: {
                boardId: boardID.value,
                name: newAreaName.value,
            },
        });
        if (data.area) {
            newAreaName.value = "";
            nextTick(() => {
                if (newAreaInput.value) {
                    newAreaInput.value.focus();
                }
            });
            areas.value.push(data.area);

            socket.emit("areaCreated", {
                boardId: boardID.value,
                area: data.area,
            });
            await fetchCardsForArea(data.area.id);
            await nextTick(); // Wait for the DOM to update
            initSort();
            // Should enable sorting for cards within the area at this point
            await nuxtApp.callHook("app:toast", {
                message: $t("areaCreated"),
            });
        }
    } catch (err) {
        console.error("Error creating area:", err);
    }
};

const handleNewArea = async (area) => {
    areas.value.push(area);
    await nextTick(); // Wait for the DOM to update
    initSort();
};

const handleAreaUpdated = async (area) => {
    areas.value[areas.value.findIndex((item) => item.id === area.id)].name =
        area.name;
};

const handleDeleteArea = async (areaId) => {
    // Find the area with the matching ID
    const areaToDelete = areas.value.find((area) => area.id === areaId);

    if (areaToDelete) {
        areas.value = areas.value.filter((area) => area.id !== areaId);
    } else {
        console.error("Area not found with ID:", areaId);
    }
    //areas.value.push(area);
    await nextTick(); // Wait for the DOM to update
    // initSort();
};

// Fetch cards for a specific area
const archiveModal = ref(false);
const duplicateModal = ref(false);

// Re-read the board's columns and their cards. Used when something comes back
// out of the archive, which can put back a whole column at once.
const reloadAreas = async () => {
    try {
        const data = await $fetch(`/api/data/areas?boardId=${boardID.value}`);
        if (!data?.areas) return;
        areas.value = data.areas;
        // Asked again, not remembered: every area here may have been loaded
        // once already, and the point is what has changed since.
        await Promise.all(
            areas.value.map((area) =>
                fetchCardsForArea(area.id, { again: true }),
            ),
        );
    } catch (err) {
        console.error("Could not reload the board:", err);
    }
};

// Catching up after being away.
//
// A tab in the background hangs up after a minute and connects again when it is
// looked at (see `app/utils/socketRest.ts`); the same goes for a connection the
// network dropped for longer than the server remembers. Either way this page
// heard nothing of what happened in between, and used to go on showing the
// board as it was when it left until somebody reloaded it. So it reads the
// board again: what it is called and how it is laid out, its areas and cards,
// its labels, and which cards have something unread.
//
// The board may not be there to come back to — deleted, or this account taken
// off it. The server answers both the same way on purpose (somebody without
// access to a private board is told it does not exist, so that board numbers
// cannot be tried one after another), so this cannot tell them apart either and
// does not pretend to: the page says what loading it afresh would say.
const resyncBoard = async () => {
    if (accessError.value) return;
    try {
        const data = await $fetch(
            `/api/data/board?id=${boardID.value}&userId=${userID}`,
        );
        if (data?.board) {
            boardName.value = data.board.name;
            boardArchived.value = !!data.board.archivedAt;
            boardStyle.value = data.board.style || "kanban";
            boardNode.mapX = data.board.mapX ?? null;
            boardNode.mapY = data.board.mapY ?? null;
            boardStatus.value = data.board.status || "private";
            boardImage.value = data.board.image || null;
            boardColor.value = data.board.color || null;
            writeAccess.value = data.writeAccess;
        }
    } catch (err: any) {
        const status = err?.statusCode ?? err?.response?.status;
        if (status === 404 || status === 403) {
            cards.value = {};
            accessError.value =
                status === 404
                    ? "This board does not exist"
                    : "You don't have access to this board";
            return;
        }
        // Anything else is the network still finding its feet: what is on
        // screen stays, and the next connection tries again.
        console.error("Could not catch up on the board:", err);
        return;
    }
    await reloadAreas();
    loadLabels();
    refreshUnreadCards();
};

// `again` is for an area whose cards have been loaded before. `useFetch` is
// what loads them the first time, because it carries what the server rendered
// over to the browser instead of fetching it twice — and for the same reason it
// answers a second call for the same address from what it already holds,
// without asking the server. That is right while the page loads and wrong ever
// after: reloading a board that way fetched its areas and then showed each
// one's cards as they had been.
const fetchCardsForArea = async (areaId, { again = false } = {}) => {
    try {
        let fetched;
        if (again) {
            fetched = (await $fetch(`/api/data/cards?areaId=${areaId}`))?.cards;
        } else {
            const { data, error } = await useFetch(
                `/api/data/cards?areaId=${areaId}`,
                {
                    method: "GET",
                },
            );
            if (error.value) {
                console.error("Error fetching cards:", error.value);
                return;
            }
            fetched = data.value?.cards;
        }
        if (!fetched) return;
        // Ensure each card has a status field
        fetched.forEach((card) => {
            if (typeof card.status === "undefined") {
                card.status = false;
            }
        });
        cards.value[areaId] = fetched;
    } catch (err) {
        console.error("Error:", err);
    }
};

const updateAreaName = async (area) => {
    try {
        await $fetch("/api/data/area", {
            method: "POST",
            body: {
                id: area.id,
                boardId: boardID.value,
                name: area.name,
            },
        });
        socket.emit("areaUpdated", {
            boardId: boardID.value,
            area: area,
        });
    } catch (err) {
        console.error("Error updating area:", err);
    }
};
// Delete Area
const deleteArea = async (areaId) => {
    try {
        await $fetch(`/api/data/area?id=${areaId}&boardId=${boardID.value}`, {
            method: "DELETE",
        });

        // Remove the area from the local list
        areas.value = areas.value.filter((area) => area.id !== areaId);
        // Remove the cards for the area
        delete cards.value[areaId];
        deleteAreaModal.value = false;
        setBodyScrollLock(false);
        socket.emit("areaDeleted", {
            boardId: boardID.value,
            area: areaId,
        });

        await nuxtApp.callHook("app:toast", {
            message: $t("areaDeleted"),
        });
    } catch (err) {
        console.error("Error deleting area:", err);
    }
};

// The form seeds itself from the board it is given, so there is nothing to copy
// across here any more.
const openModal = () => {
    optionsActive.value = true;
    setBodyScrollLock(true);
};
const openDeleteAreaModal = (id) => {
    deleteAreaModal.value = id;
    setBodyScrollLock(true);
};
const openInviteModal = () => {
    inviteModal.value = true;
    setBodyScrollLock(true);
    // Final tour step — opening the invite dialog completes the walkthrough.
    onboarding.advance("invite");
};

// What the settings form reports, applied to the board on screen and passed on
// to everyone else looking at it. The colour and the image travel with it now:
// they were left out of the signal, so a board that changed colour stayed the
// old one on every other screen until a reload — and the dashboard tiles, which
// are mostly colour and image, would have shown nothing at all.
const onBoardSaved = async (board) => {
    boardName.value = board.name;
    boardStyle.value = board.style;
    boardStatus.value = board.status;
    boardImage.value = board.image;
    boardColor.value = board.color;
    optionsActive.value = false;
    setBodyScrollLock(false);

    socket.emit("boardUpdated", {
        boardID: boardID.value,
        boardName: board.name,
        boardStyle: board.style,
        boardStatus: board.status,
        boardImage: board.image,
        boardColor: board.color,
    });

    await nuxtApp.callHook("app:toast", { message: $t("boardSaved") });
};

const handleCardCreated = (card, after = null) => {
    if (!cards.value[card.area]) {
        cards.value[card.area] = [];
    }
    // Ensure the card has a status field
    if (typeof card.status === "undefined") {
        card.status = false;
    }
    // Guard against the same card being inserted more than once (e.g. a socket
    // signal received multiple times): update it in place if it already exists,
    // otherwise append it.
    const existingIndex = cards.value[card.area].findIndex(
        (existing) => existing.id === card.id,
    );
    if (existingIndex !== -1) {
        cards.value[card.area][existingIndex] = {
            ...cards.value[card.area][existingIndex],
            ...card,
        };
        return;
    }
    // Where the server put it: a new card at the bottom, a copy directly under
    // the card it was made from, which the signal names. Not worked out from
    // the cards' `sort` numbers — this list keeps the numbers it was loaded
    // with, and the server renumbers a column whenever a card in it moves, so
    // comparing the two put new cards in the middle of the column.
    const list = cards.value[card.area];
    const index = after
        ? list.findIndex((existing) => Number(existing.id) === Number(after))
        : -1;
    if (index === -1) list.push(card);
    else list.splice(index + 1, 0, card);
};

// A card created locally (via the new-card form) should open directly in edit
// mode the first time it is opened. Cards arriving via socket from other users
// go through handleCardCreated and do not get this treatment.
// The copy goes directly under the card it was made from, which is where the
// server put it too. Falls back to the ordinary append if the original is not
// in the list for some reason.
const handleCardDuplicated = ({ card, after }) => {
    const list = cards.value[card.area];
    if (!list) return handleCardCreated(card);
    const index = list.findIndex((item) => item.id === after?.id);
    if (index === -1) return handleCardCreated(card);
    if (list.some((item) => item.id === card.id)) return;
    list.splice(index + 1, 0, card);
};

const handleLocalCardCreated = (card) => {
    editCardId.value = card.id;
    handleCardCreated(card);
};

// Somebody changed who is on this board. The permissions dialog reads from
// `invitations`, so it is re-read rather than guessed at from the signal.
const handleBoardMembersUpdated = async () => {
    if (boardUser.value === userID) await fetchInvitations();
};

const handleBoardUpdated = (board) => {
    boardName.value = board.boardName;
    boardStyle.value = board.boardStyle;
    boardStatus.value = board.boardStatus;
    if (board.boardImage !== undefined) boardImage.value = board.boardImage;
    if (board.boardColor !== undefined) boardColor.value = board.boardColor;
};

const handleAreasUpdated = (updatedAreas) => {
    areas.value = updatedAreas;
};

const handleBoardDeleted = async () => {
    cards.value = {};
    await nuxtApp.callHook("app:toast", {
        message: $t("boardHasBeenDeleted"),
    });
    await navigateTo("/dashboard/");
};

// Who is currently viewing each card, keyed by card id. A snapshot (on join)
// replaces the map wholesale; single-card updates patch one entry.
const cardViewers = ref({});

const handlePresenceUpdated = (entries, isSnapshot = false) => {
    const next = isSnapshot ? {} : { ...cardViewers.value };
    for (const { cardID, users } of entries) {
        if (users?.length) next[cardID] = users;
        else delete next[cardID];
    }
    cardViewers.value = next;
};

const viewersFor = (cardId) =>
    (cardViewers.value[cardId] || []).filter((v) => v.id !== userID);

const handleCommentCountUpdated = ({ cardId, commentCount, comments }) => {
    // Find the card and update its comment count
    for (const areaId in cards.value) {
        const cardIndex = cards.value[areaId].findIndex(
            (card) => card.id === cardId,
        );
        if (cardIndex !== -1) {
            cards.value[areaId][cardIndex].commentCount = commentCount;
            // When the full comments list is provided (modal interactions),
            // keep the prefetched card in sync so reopening shows no shift.
            if (comments) {
                cards.value[areaId][cardIndex].comments = [...comments];
            }
            break;
        }
    }
};

// Menu item styling, matching the dashboard's action menu. Destructive entries
// (delete, leave) take the deeper primary-hover shade, so they read as heavier
// than the routine ones without introducing a second hue.
const menuItemClass =
    "flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-dark hover:bg-primary/10 hover:text-primary dark:text-white";
const menuItemDestructiveClass =
    "flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-dark hover:bg-primary-hover/10 hover:text-primary-hover dark:text-white";

const openDeleteBoard = () => {
    deleteModal.value = true;
    setBodyScrollLock(true);
};

const leaveModal = ref(false);

const openLeaveBoard = () => {
    leaveModal.value = true;
    setBodyScrollLock(true);
};

// Leaving removes the caller's own invitation. The board itself is untouched —
// the owner still has it, and can invite them back.
const leaveBoard = async () => {
    try {
        await $fetch("/api/data/leaveBoard", {
            method: "POST",
            body: { boardId: boardID.value },
        });
        await nuxtApp.callHook("app:toast", { message: $t("boardLeft") });
        setBodyScrollLock(false);
        await navigateTo("/dashboard/");
    } catch (error) {
        console.error("Error leaving board:", error);
        await nuxtApp.callHook("app:toast", {
            message: $t("leaveBoardFailed"),
            type: "error",
        });
    }
};

const deleteBoard = async () => {
    try {
        const data = await $fetch(
            `/api/data/board?id=${boardID.value}&userId=${userID}`,
            {
                method: "DELETE",
            },
        );

        if (!data) {
            console.error("Error deleting board");
        } else {
            await nuxtApp.callHook("app:toast", {
                message: $t("boardDeleted"),
            });
            // Remove all cards when the board is deleted
            cards.value = {};
            socket.emit("boardDeleted", {
                boardID: boardID.value,
            });
            setBodyScrollLock(false);
            await navigateTo("/dashboard/");
        }
    } catch (err) {
        console.error("Error:", err);
    }
};

// The list SortableJS drags within is nested inside the element that carries
// `data-area-id`, so the id is read from whichever ancestor has it.
const areaIdOf = (el) => el?.closest?.("[data-area-id]")?.dataset?.areaId;

// SortableJS reaches an area or a card that has scrolled out of view by nudging
// `scrollLeft` in small steps while the pointer holds near an edge — and a
// mandatory snap re-settles the container to its nearest point on every one of
// those writes, which is the current point: the nudges never add up to
// anything and the drag looks stuck. Turning the snap off for the length of a
// drag is what lets that autoscroll actually get anywhere; it is back the
// moment the drag ends, in time for the next deliberate scroll to snap again.
const areaSnapSuspended = ref(false);


const initSort = () => {
    if (areasWrapper.value) {
        Array.from(areasWrapper.value.children).forEach((child) => {
            const scroller = child.querySelector(".card-wrapper");
            if (scroller) {
                // Only these lists. They are the ones that scroll their own
                // contents; anything else in the app that happens to get a
                // scrollbar is left alone.
                if (boardStyle.value === "kanban") attachScrollFade(scroller);
                // The cards live one level in, inside the element that carries
                // their spacing and padding — SortableJS has to be given that
                // one, since it drags its own direct children and the scroller
                // has exactly one of those.
                const el = (scroller.firstElementChild as HTMLElement) ?? scroller;
                const sortChild = Sortable.create(el, {
                    onStart: () => {
                        areaSnapSuspended.value = true;
                    },
                    group: "cards",
                    // A card being renamed is a form for the moment, and a
                    // press in it is for the text.
                    filter: "form",
                    preventOnFilter: false,
                    // A touch that starts on a card should be allowed to
                    // become a scroll. Without a delay SortableJS claims the
                    // gesture the moment a finger lands, so swiping the board
                    // on a phone picked a card up instead of scrolling. Holding
                    // still for a moment starts a drag; moving before that
                    // scrolls, and the threshold is what tells the two apart.
                    // Mouse drags are unaffected — the delay is touch-only.
                    delay: 250,
                    delayOnTouchOnly: true,
                    touchStartThreshold: 5,
                    onEnd: async (event) => {
                        areaSnapSuspended.value = false;
                        const cardId = event.item.dataset.cardId;
                        const fromAreaId = areaIdOf(event.from);
                        const toAreaId = areaIdOf(event.to);

                        // SortableJS has already moved the element, but the
                        // board's data still has the card where it started —
                        // and everything that counts cards reads the data. The
                        // area headers said a column held one card while it
                        // plainly held two, and the filter's "3 / 12" was wrong
                        // after every drag, for the person dragging only: a
                        // move from the dialog, or one arriving from somebody
                        // else, already changed the data and was fine.
                        //
                        // So the element goes back where it came from, the data
                        // changes, and Vue renders the move — the same path those
                        // two already take. Changing the data while leaving
                        // SortableJS's move in place would have Vue render the
                        // move a second time on top of it.
                        event.item.remove();
                        event.from.insertBefore(
                            event.item,
                            event.from.children[event.oldIndex] ?? null,
                        );

                        if (event.from !== event.to) {
                            // Card moved to a different area
                            onboarding.advance("move-card");
                            handleCardMoved({
                                cardId,
                                fromAreaId,
                                toAreaId,
                                newIndex: event.newIndex,
                            });

                            try {
                                await $fetch("/api/data/cardMove", {
                                    method: "POST",
                                    body: {
                                        cardId,
                                        fromAreaId,
                                        toAreaId,
                                        newIndex: event.newIndex,
                                    },
                                });

                                socket.emit("cardMoved", {
                                    boardId: boardID.value,
                                    cardId,
                                    fromAreaId,
                                    toAreaId,
                                    newIndex: event.newIndex,
                                });
                            } catch (error) {
                                console.error("Error moving card:", error);
                            }
                        } else {
                            // Card moved within the same area
                            const areaId = fromAreaId;
                            handleCardOrderd({
                                areaId,
                                cardId,
                                newIndex: event.newIndex,
                            });

                            try {
                                await $fetch("/api/data/cardOrder", {
                                    method: "POST",
                                    body: {
                                        cardId,
                                        areaId,
                                        newIndex: event.newIndex,
                                    },
                                });

                                socket.emit("cardOrderd", {
                                    boardId: boardID.value,
                                    cardId,
                                    areaId,
                                    newIndex: event.newIndex,
                                });
                            } catch (error) {
                                console.error(
                                    "Error updating card order:",
                                    error,
                                );
                            }
                        }
                    },
                });
            }
        });
        if (writeAccess.value) {
            const sortable = Sortable.create(areasWrapper.value, {
                onStart: () => {
                    areaSnapSuspended.value = true;
                },
                group: "areas",
                // A touch that starts on a card should be allowed to
                // become a scroll. Without a delay SortableJS claims the
                // gesture the moment a finger lands, so swiping the board
                // on a phone picked a card up instead of scrolling. Holding
                // still for a moment starts a drag; moving before that
                // scrolls, and the threshold is what tells the two apart.
                // Mouse drags are unaffected — the delay is touch-only.
                delay: 250,
                delayOnTouchOnly: true,
                touchStartThreshold: 5,
                // Don't start an area drag from a form field, so text can be
                // selected in the card/area name inputs. preventOnFilter:false
                // keeps the field's native mouse behaviour (focus/selection).
                filter: "input, textarea, [contenteditable]",
                preventOnFilter: false,
                onEnd: async (event) => {
                    areaSnapSuspended.value = false;
                    if (
                        event.oldIndex !== undefined &&
                        event.newIndex !== undefined
                    ) {
                        // Get the updated areas array with new order
                        const updatedAreas = [...areas.value];
                        // Remove the moved item
                        const movedItem = updatedAreas.splice(
                            event.oldIndex,
                            1,
                        )[0];
                        // Add the moved item at the new position
                        updatedAreas.splice(event.newIndex, 0, movedItem);
                        try {
                            // Call the API to update the order
                            await $fetch("/api/data/board", {
                                method: "PATCH",
                                body: {
                                    boardId: boardID.value,
                                    areas: updatedAreas,
                                },
                            });
                            // Update the local areas array
                            areas.value = updatedAreas;
                            socket.emit("areasUpdated", {
                                boardId: boardID.value,
                                areas: updatedAreas,
                            });
                        } catch (error) {
                            console.error("Error updating area order:", error);
                            // Optionally revert the local change if the API call fails
                            areas.value = [...updatedAreas];
                        }
                    }
                },
            });
        }
    }
};
// Fetch board
try {
    const { data, error } = await useFetch(
        `/api/data/board?id=${boardID.value}&userId=${userID}`,
        {
            method: "GET",
        },
    );

    if (error.value) {
        console.error("Error fetching board:", error.value);
        if (error.value.statusCode === 403) {
            accessError.value = "You don't have access to this board";
        }
        if (error.value.statusCode === 404) {
            accessError.value = "This board does not exist";
        }
    } else if (data.value?.board) {
        boardName.value = data.value.board.name;
        useHead({
            title: data.value.board.name,
        });
        boardUser.value = data.value.board.user;
        boardArchived.value = !!data.value.board.archivedAt;
        boardStyle.value = data.value.board.style || "kanban";
        boardNode.mapX = data.value.board.mapX ?? null;
        boardNode.mapY = data.value.board.mapY ?? null;
        boardStatus.value = data.value.board.status || "private";
        boardImage.value = data.value.board.image || null;
        boardColor.value = data.value.board.color || null;
        writeAccess.value = data.value.writeAccess;
        if (data.value.board.user === userID) await fetchInvitations();
    }
} catch (err) {
    useHead({
        title: $t("unknownBoard"),
    });
    console.error("Error:", err);
}
// Load cards for all areas when the board is loaded
if (!accessError.value) {
    try {
        const { data, error } = await useFetch(
            `/api/data/areas?boardId=${boardID.value}`,
            {
                method: "GET",
            },
        );

        if (error.value) {
            console.error("Error fetching areas:", error.value);
        } else if (data.value?.areas) {
            areas.value = data.value.areas;
            // Fetch cards for each area
            for (const area of areas.value) {
                await fetchCardsForArea(area.id);
            }
        }
    } catch (err) {
        console.error("Error:", err);
    }

    await loadLabels();
}
onMounted(() => {
    if (route.query.card) {
        // Clear a deep-linked card that isn't part of the loaded board data,
        // otherwise the modal would open empty and (with hideClose) be stuck.
        if (!selectedCard.value) {
            cardModal.value = false;
            cardModalOpen.value = false;
        } else {
            setBodyScrollLock(true);
        }
    }
    initSort();
    // Board opened: load which cards still have unread activity (for the
    // highlight) and clear the board's non-card notifications (e.g. invitations).
    refreshUnreadCards();
    markBoardNotificationsRead();
    stopResync = onResync(resyncBoard);
});
let stopResync = () => {};
onBeforeUnmount(() => stopResync());
</script>
