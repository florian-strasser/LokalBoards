<template>
    <!-- The second step of signing in: the code that was just e-mailed. It
         takes the place of the password form in the same box, so the page
         does not change under the person between the two steps. -->
    <form @submit.prevent="submit" class="relative space-y-4" data-two-factor>
        <p class="text-sm text-dark dark:text-white">
            {{ $t("twoFactorSent", { email: props.email }) }}
        </p>
        <label class="block w-full space-y-1">
            <div class="text-sm">
                {{ $t("twoFactorCode")
                }}<span class="text-primary ml-1">*</span>
            </div>
            <!-- one-time-code lets a phone offer the code from the mail as it
                 arrives; numeric brings up the number pad. -->
            <input
                ref="field"
                type="text"
                inputmode="numeric"
                autocomplete="one-time-code"
                maxlength="9"
                required
                class="form-control w-full text-center text-xl tracking-[0.4em] tabular-nums"
                v-model="code"
            />
        </label>
        <input
            type="submit"
            class="block w-full rounded-lg px-4 py-2 bg-primary hover:bg-primary-hover text-white disabled:opacity-60"
            :disabled="busy"
            :value="$t('loginBtn')"
        />
        <div class="flex items-center justify-between gap-4 text-sm">
            <button
                type="button"
                class="text-primary dark:text-gray hover:text-primary-hover"
                @click="emit('back')"
            >
                {{ $t("back") }}
            </button>
            <button
                type="button"
                class="text-primary dark:text-gray hover:text-primary-hover"
                @click="resend"
            >
                {{ $t("twoFactorResend") }}
            </button>
        </div>
    </form>
</template>
<script setup lang="ts">
const props = defineProps<{
    // The address the code went to: the one just typed, so nothing the server
    // says is needed to show it.
    email: string;
    // Where to go once signed in, passed back with the code.
    callbackURL?: string;
}>();
const emit = defineEmits<{
    done: [callbackURL: string | undefined];
    back: [];
}>();

const nuxtApp = useNuxtApp();
const code = ref("");
const busy = ref(false);
const field = ref<HTMLInputElement | null>(null);

onMounted(() => field.value?.focus());

const toast = (message: string) =>
    nuxtApp.callHook("app:toast", { message });

// A code that has run out, or was tried too often, cannot be helped from
// here: the password is needed again for a new one.
const errorOf = (e: any) => String(e?.data?.error || "");

const submit = async () => {
    if (busy.value) return;
    busy.value = true;
    try {
        const answer: any = await $fetch("/api/auth/two-factor/verify", {
            method: "POST",
            body: { code: code.value, callbackURL: props.callbackURL },
        });
        emit("done", answer?.data?.callbackURL);
    } catch (e) {
        const error = errorOf(e);
        await toast(error ? $t("error_" + error) : $t("error_authentication_failed"));
        code.value = "";
        if (error === "two_factor_expired") emit("back");
        else field.value?.focus();
    } finally {
        busy.value = false;
    }
};

const resend = async () => {
    try {
        await $fetch("/api/auth/two-factor/resend", { method: "POST" });
        await toast($t("twoFactorResent"));
        field.value?.focus();
    } catch (e) {
        const error = errorOf(e);
        await toast(error ? $t("error_" + error) : $t("error_authentication_failed"));
        if (error === "two_factor_expired" || error === "two_factor_send_limit") {
            emit("back");
        }
    }
};
</script>
