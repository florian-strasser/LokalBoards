<template>
    <div>
        <ul
            v-if="editor"
            class="editor-toolbar flex gap-2 flex-wrap py-0.5 mb-1"
        >
            <li>
                <button
                    type="button"
                    @click="editor.chain().focus().toggleBold().run()"
                    :disabled="!editor.can().chain().focus().toggleBold().run()"
                    class="block hover:text-primary-hover"
                    :class="{ 'text-primary': editor.isActive('bold') }"
                    v-tooltip="$t('editorBold')"
                >
                    <Bold class="size-5" />
                </button>
            </li>
            <li>
                <button
                    type="button"
                    @click="editor.chain().focus().toggleItalic().run()"
                    :disabled="
                        !editor.can().chain().focus().toggleItalic().run()
                    "
                    class="block hover:text-primary-hover"
                    :class="{ 'text-primary': editor.isActive('italic') }"
                    v-tooltip="$t('editorItalic')"
                >
                    <Italic class="size-5" />
                </button>
            </li>
            <li>
                <button
                    type="button"
                    @click="editor.chain().focus().toggleStrike().run()"
                    :disabled="
                        !editor.can().chain().focus().toggleStrike().run()
                    "
                    class="block hover:text-primary-hover"
                    :class="{ 'text-primary': editor.isActive('strike') }"
                    v-tooltip="$t('editorStrike')"
                >
                    <Strikethrough class="size-5" />
                </button>
            </li>
            <li>
                <button
                    type="button"
                    @click="toggleLink"
                    class="block hover:text-primary-hover"
                    :class="{ 'text-primary': editor.isActive('link') }"
                    v-tooltip="$t('editorLink')"
                >
                    <LinkIcon class="size-5" />
                </button>
            </li>
            <li>
                <button
                    type="button"
                    @click="editor.chain().focus().toggleBulletList().run()"
                    class="block hover:text-primary-hover"
                    :class="{ 'text-primary': editor.isActive('bulletList') }"
                    v-tooltip="$t('editorBulletList')"
                >
                    <List class="size-5" />
                </button>
            </li>
            <li>
                <button
                    type="button"
                    @click="editor.chain().focus().toggleOrderedList().run()"
                    class="block hover:text-primary-hover"
                    :class="{
                        'text-primary': editor.isActive('orderedList'),
                    }"
                    v-tooltip="$t('editorOrderedList')"
                >
                    <ListOrdered class="size-5" />
                </button>
            </li>
            <li>
                <button
                    type="button"
                    @click="editor.chain().focus().toggleTaskList().run()"
                    class="block hover:text-primary-hover"
                    :class="{
                        'text-primary': editor.isActive('taskList'),
                    }"
                    v-tooltip="$t('editorCheckList')"
                >
                    <ListChecks class="size-5" />
                </button>
            </li>
            <li>
                <button
                    type="button"
                    @click="addImage"
                    class="block hover:text-primary-hover"
                    :class="{ 'text-primary': editor.isActive('image') }"
                    v-tooltip="$t('editorImage')"
                >
                    <FileImage class="size-5" />
                </button>
            </li>
            <li>
                <button
                    type="button"
                    @click="editor.chain().focus().toggleCodeBlock().run()"
                    class="block hover:text-primary-hover"
                    :class="{ 'text-primary': editor.isActive('codeBlock') }"
                    v-tooltip="$t('editorCodeblock')"
                >
                    <Code class="size-5" />
                </button>
            </li>
            <li class="editor-emoji">
                <!-- A popover rather than a row in the toolbar: it floats over
                     the text, so it can hold every emoji instead of the eight
                     that fitted before the row started pushing the editor down.
                     Typing `:` and a name finds them too, without the mouse.
                     Not on a touch screen (`editor-emoji` in main.css): the
                     keyboard there has emoji of its own. -->
                <PopoverMenu>
                    <template #trigger>
                        <button
                            type="button"
                            class="block hover:text-primary-hover"
                            v-tooltip="$t('editorEmojis')"
                        >
                            <Smile class="size-5" />
                        </button>
                    </template>
                    <template #default="{ close }">
                        <EmojiPicker @pick="(name) => insertEmoji(name, close)" />
                    </template>
                </PopoverMenu>
            </li>
        </ul>
        <!-- `editor-box`: see main.css. It is there for Safari, which otherwise
             paints a selection of one emoji across the whole line. -->
        <EditorContent :editor="editor" class="editor-box" />
        <!-- The address of a new link: a dialog of the app's own rather than
             the browser's prompt. -->
        <ModalWindow v-model="linkDialog" nested>
            <form @submit.prevent="applyLink" class="space-y-5 text-left">
                <InputField
                    type="text"
                    :label="$t('editorLinkAddress')"
                    v-model="linkHref"
                    ref="linkField"
                />
                <input
                    type="submit"
                    :disabled="!linkAccepted"
                    class="bg-primary hover:bg-primary-hover disabled:opacity-60 w-full cursor-pointer rounded-lg px-6 py-3 text-center text-white"
                    :value="$t('editorLinkAdd')"
                />
            </form>
        </ModalWindow>
    </div>
</template>
<script setup lang="ts">
import {
    Bold,
    Italic,
    Strikethrough,
    LinkIcon,
    List,
    ListOrdered,
    FileImage,
    Code,
    ListChecks,
    Smile,
} from "@lucide/vue";
import { useEditor, EditorContent } from "@tiptap/vue-3";
import { Placeholder } from "@tiptap/extensions";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import Image from "@tiptap/extension-image";
import { Link } from "@tiptap/extension-link";
import Emoji from "@tiptap/extension-emoji";
import { editorEmojis } from "~/composables/useEmojiIndex";
import FileHandler from "@tiptap/extension-file-handler";
import StarterKit from "@tiptap/starter-kit";

const model = defineModel();
const emojiIndex = useEmojiIndex();

const editor = useEditor({
    // The model is Markdown; TipTap works in HTML, so convert on load/save.
    content: markdownToHtml(model.value),
    extensions: [
        StarterKit.configure({
            Heading: false,
            // Ours, below.
            link: false,
        }),
        // A link ends where its address ends. Tiptap makes the mark inclusive
        // while it links addresses as they are typed, so whatever was typed
        // right after a link — or in front of one that opens the paragraph —
        // joined it, and a description starting with an address could become
        // one long link. Linking as you type does not need it: an address is
        // linked when a space follows it, whatever is around it.
        //
        // And a click puts the caret in a link, as in any other text, rather
        // than opening it: the saved card opens it.
        Link.extend({ inclusive: false }).configure({ openOnClick: false }),
        Placeholder.configure({
            placeholder: $t("writeSomething"),
        }),
        Image.configure({
            allowBase64: false, // Disable base64, we'll use URLs
        }),
        Emoji.configure({
            // Written to be drawn in colour; see `editorEmojis`.
            emojis: editorEmojis,
            enableEmoticons: true,
            suggestion: emojiSuggestion(
                () => emojiIndex.entries.value,
                emojiIndex.loadLanguage,
            ),
        }),
        FileHandler.configure({
            // Take the paste and stop, rather than uploading the image and
            // letting the editor paste the clipboard's HTML on top of it.
            //
            // "Copy image" in a browser puts two things on the clipboard: the
            // picture itself, and a scrap of `text/html` holding an `<img>` that
            // points back where it came from. Without this the handler below
            // uploads the file *and* returns the paste to ProseMirror, which
            // then inserts that `<img>` as well — two pictures, of which only
            // the uploaded one survives a save, because the other one points at
            // a page that is not ours.
            //
            // The handler only ever sees pastes that carry a file of an allowed
            // type, so text and HTML on their own paste exactly as before.
            consumePasteEvent: true,
            allowedMimeTypes: [
                "image/png",
                "image/jpg",
                "image/jpeg",
                "image/gif",
                "image/webp",
                "image/avif",
            ],
            onDrop: async (currentEditor, files, pos) => {
                for (const file of files) {
                    try {
                        const response = await uploadImage(file);
                        if (response.image) {
                            currentEditor
                                .chain()
                                .insertContentAt(pos, {
                                    type: "image",
                                    attrs: {
                                        src: response.image,
                                    },
                                })
                                .focus()
                                .run();
                        }
                    } catch (error) {
                        console.error("Failed to upload image:", error);
                        // Fallback to base64 if upload fails
                        const fileReader = new FileReader();
                        fileReader.readAsDataURL(file);
                        fileReader.onload = () => {
                            currentEditor
                                .chain()
                                .insertContentAt(pos, {
                                    type: "image",
                                    attrs: {
                                        src: fileReader.result,
                                    },
                                })
                                .focus()
                                .run();
                        };
                    }
                }
                model.value = htmlToMarkdown(editor.value.getHTML());
            },
            onPaste: async (currentEditor, files) => {
                for (const file of files) {
                    try {
                        const response = await uploadImage(file);
                        if (response.image) {
                            currentEditor
                                .chain()
                                .insertContentAt(
                                    currentEditor.state.selection.anchor,
                                    {
                                        type: "image",
                                        attrs: {
                                            src: response.image,
                                        },
                                    },
                                )
                                .focus()
                                .run();
                        }
                    } catch (error) {
                        console.error("Failed to upload image:", error);
                        // Fallback to base64 if upload fails
                        const fileReader = new FileReader();
                        fileReader.readAsDataURL(file);
                        fileReader.onload = () => {
                            currentEditor
                                .chain()
                                .insertContentAt(
                                    currentEditor.state.selection.anchor,
                                    {
                                        type: "image",
                                        attrs: {
                                            src: fileReader.result,
                                        },
                                    },
                                )
                                .focus()
                                .run();
                        };
                    }
                }
                model.value = htmlToMarkdown(editor.value.getHTML());
            },
        }),
        TaskList,
        TaskItem,
    ],
    // The emoji on offer are the ones this device can draw, which the emoji
    // extension has just worked out.
    onCreate: ({ editor: created }) => {
        emojiIndex.build(created.storage.emoji.isSupported);
    },
    onBlur: () => flush(),
    injectCSS: false,
});
// The text is handed to the model when the editor loses focus, not on every
// keystroke. Whoever needs it before that — a card closed with Escape while the
// caret is still in it — asks for it with flush().
const flush = () => {
    if (editor.value) model.value = htmlToMarkdown(editor.value.getHTML());
};
defineExpose({ flush });
// In a link, the button takes it away — all of it, wherever the caret is in
// it. Anywhere else it asks for an address and links the selected words, or
// puts the address in as a link of its own.
const linkDialog = ref(false);
const linkHref = ref("");
const linkField = ref();
const toggleLink = async () => {
    if (editor.value.isActive("link")) {
        editor.value.chain().focus().unsetLink().run();
        return;
    }
    linkHref.value = "";
    linkDialog.value = true;
    await nextTick();
    linkField.value?.$el?.querySelector("input")?.focus();
};
// An address typed without a scheme is taken to be a web address; one the
// link refuses (`javascript:` and the like) cannot be added.
const linkAddress = computed(() => {
    const href = linkHref.value.trim();
    if (!href) return "";
    return /^([a-z][a-z0-9+.-]*:|\/|#)/i.test(href) ? href : `https://${href}`;
});
const linkAccepted = computed(
    () => !!linkAddress.value && !!editor.value?.can().setLink({ href: linkAddress.value }),
);
const applyLink = () => {
    if (!linkAccepted.value) return;
    const href = linkAddress.value;
    linkDialog.value = false;
    const chain = editor.value.chain().focus();
    if (editor.value.state.selection.empty) {
        chain.insertContent({ type: "text", text: href, marks: [{ type: "link", attrs: { href } }] }).run();
    } else {
        chain.setLink({ href }).run();
    }
};
// However the dialog closes, the caret goes back where it was.
watch(linkDialog, (open) => {
    if (!open) editor.value?.commands.focus();
});
const addImage = async () => {
    const url = window.prompt("URL");
    if (url) {
        if (url.startsWith("http") || url.startsWith("/")) {
            // If it's already a URL, use it directly
            editor.value.chain().focus().setImage({ src: url }).run();
        } else {
            // If it's a local file path, upload it first
            try {
                const fileInput = document.createElement("input");
                fileInput.type = "file";
                fileInput.accept = "image/*";
                fileInput.onchange = async (e) => {
                    const file = (e.target as HTMLInputElement).files?.[0];
                    if (file) {
                        const response = await uploadImage(file);
                        if (response.image) {
                            editor.value
                                .chain()
                                .focus()
                                .setImage({ src: response.image })
                                .run();
                        }
                    }
                };
                fileInput.click();
            } catch (error) {
                console.error("Failed to upload image:", error);
            }
        }
    }
};

const uploadImage = async (file: File) => {
    try {
        const formData = new FormData();
        formData.append("image", file);

        const response = await $fetch("/api/upload/image", {
            method: "POST",
            body: formData,
        });

        if (!response.success) {
            throw new Error("Failed to upload image");
        }

        if (response.success && response.imageUrl) {
            return { image: response.imageUrl };
        } else {
            throw new Error("Invalid response from server");
        }
    } catch (error) {
        console.error("Image upload failed:", error);
        return { error: `Error uploading image: ${error.message}` };
    }
};

const insertEmoji = (name: string, close: () => void) => {
    close();
    editor.value?.chain().focus().setEmoji(name).run();
};

// Watch for external changes to modelValue
watch(
    () => model.value,
    (value) => {
        if (!editor.value) return;

        // Compare in Markdown terms since the model is Markdown but the editor
        // holds HTML — otherwise every external set would clobber the caret.
        const isSame =
            htmlToMarkdown(editor.value.getHTML()) === (value || "");
        if (isSame) {
            return;
        }

        editor.value.commands.setContent(markdownToHtml(value));
    },
    { immediate: false },
);
</script>
