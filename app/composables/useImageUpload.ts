// Uploads a picture the app shows itself and returns its address, or null when
// it could not be uploaded, which it has then told the reader.
//
// There is no second way to keep the picture. Written into the text or the
// board as a `data:` URL, it got past the limits the server had just applied,
// and everybody who could see the board loaded it with every list of boards.
export function useImageUpload() {
    const nuxtApp = useNuxtApp();
    const t = nuxtApp.$i18n.t;
    const toast = (message: string) => nuxtApp.callHook("app:toast", { message });

    return async (file: File, purpose = "content"): Promise<string | null> => {
        if (file.size > MAX_IMAGE_BYTES) {
            toast(t("fileTooLarge", { name: file.name, max: MAX_IMAGE_BYTES / 1024 / 1024 }));
            return null;
        }
        try {
            const body = new FormData();
            body.append("file", file);
            body.append("purpose", purpose);
            const { imageUrl } = await $fetch<{ imageUrl: string }>("/api/upload/image", {
                method: "POST",
                body,
            });
            return imageUrl;
        } catch (error) {
            console.error("Failed to upload an image:", error);
            toast(t("uploadFailed", { name: file.name }));
            return null;
        }
    };
}
