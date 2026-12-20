<template>
    <!-- Two-factor sign-in for one's own account. Switching it either way
         takes a code from the account's mailbox (see change.ts on the server):
         on, so nobody locks themselves out with an address that does not
         work; off, so a session left open somewhere cannot take it away. -->
    <div id="two-factor">
        <h2 class="text-3xl sm:text-5xl text-dark dark:text-white mt-12 mb-5">
            {{ $t("twoFactor") }}
        </h2>
        <ContentBox>
            <p v-if="status && !status.hasPassword" class="text-gray text-sm">
                {{ $t("twoFactorSso") }}
            </p>
            <template v-else-if="status">
                <p class="text-gray mb-5 text-sm">
                    {{ $t("twoFactorIntro", { email: status.email }) }}
                </p>
                <div class="flex flex-wrap items-center gap-3">
                    <ShieldCheck
                        v-if="status.enabled"
                        class="text-primary size-5 shrink-0"
                    />
                    <Shield v-else class="text-gray size-5 shrink-0" />
                    <p
                        class="text-dark min-w-0 grow dark:text-white"
                        data-two-factor-state
                    >
                        {{ stateText }}
                    </p>
                    <button
                        v-if="!status.required && !pending && status.own"
                        type="button"
                        class="text-primary hover:bg-primary/10 shrink-0 rounded-lg px-3 py-1.5 text-sm"
                        @click="ask(false)"
                    >
                        {{ $t("twoFactorSwitchOff") }}
                    </button>
                    <button
                        v-else-if="!status.required && !pending"
                        type="button"
                        class="bg-primary hover:bg-primary-hover shrink-0 rounded-lg px-4 py-2 text-sm text-white disabled:opacity-50"
                        :disabled="!status.available"
                        @click="ask(true)"
                    >
                        {{ $t("twoFactorSwitchOn") }}
                    </button>
                </div>
                <p
                    v-if="!status.enabled && !status.available"
                    class="text-gray mt-3 text-sm"
                >
                    {{ $t("twoFactorUnavailable") }}
                </p>
                <form
                    v-if="pending !== null"
                    class="mt-5 space-y-3"
                    @submit.prevent="confirm"
                >
                    <p class="text-sm text-dark dark:text-white">
                        {{
                            pending
                                ? $t("twoFactorConfirmOn", { email: status.email })
                                : $t("twoFactorConfirmOff", { email: status.email })
                        }}
                    </p>
                    <!-- Stretched, so the button is as tall as the field. -->
                    <div class="flex flex-wrap items-stretch gap-3">
                        <input
                            ref="field"
                            type="text"
                            inputmode="numeric"
                            autocomplete="one-time-code"
                            maxlength="9"
                            required
                            :aria-label="$t('twoFactorCode')"
                            class="form-control !w-44 text-center text-lg tracking-[0.3em] tabular-nums"
                            v-model="code"
                        />
                        <button
                            type="submit"
                            class="bg-primary hover:bg-primary-hover rounded-lg px-4 py-2 text-sm text-white"
                        >
                            {{ $t("twoFactorConfirm") }}
                        </button>
                    </div>
                    <div class="flex flex-wrap gap-x-5 gap-y-2 text-sm">
                        <button
                            type="button"
                            class="text-primary dark:text-gray hover:text-primary-hover"
                            @click="cancel"
                        >
                            {{ $t("cancel") }}
                        </button>
                        <button
                            type="button"
                            class="text-primary dark:text-gray hover:text-primary-hover"
                            @click="ask(pending)"
                        >
                            {{ $t("twoFactorResend") }}
                        </button>
                    </div>
                </form>
            </template>
        </ContentBox>
    </div>
</template>

<script setup lang="ts">
import { Shield, ShieldCheck } from "@lucide/vue";

type Status = {
    own: boolean;
    required: "instance" | "admin" | null;
    enabled: boolean;
    email: string;
    available: boolean;
    hasPassword: boolean;
};

const nuxtApp = useNuxtApp();
const status = ref<Status | null>(null);
// While a code is on its way: true to switch on, false to switch off.
const pending = ref<boolean | null>(null);
const code = ref("");
const field = ref<HTMLInputElement | null>(null);

const { data } = await useFetch<Status>("/api/auth/two-factor/status");
status.value = data.value ?? null;

const stateText = computed(() => {
    if (!status.value) return "";
    if (status.value.required === "instance") return $t("twoFactorRequiredInstance");
    if (status.value.required === "admin") return $t("twoFactorRequiredAdmin");
    return status.value.own ? $t("twoFactorStateOn") : $t("twoFactorStateOff");
});

const toast = (message: string) => nuxtApp.callHook("app:toast", { message });
const failed = (e: any) => {
    const error = String(e?.data?.error || "");
    toast(error ? $t("error_" + error) : $t("error_UPDATING_USER"));
    return error;
};

const apply = (own: boolean) => {
    if (!status.value) return;
    status.value.own = own;
    status.value.enabled = own || status.value.required !== null;
};

const ask = async (on: boolean) => {
    try {
        const answer: any = await $fetch("/api/auth/two-factor/change", {
            method: "POST",
            body: { on },
        });
        if (answer?.sent) {
            pending.value = on;
            code.value = "";
            await nextTick();
            field.value?.focus();
        } else if (typeof answer?.own === "boolean") {
            // It already was the way asked for — from another tab, say.
            apply(answer.own);
            pending.value = null;
        }
    } catch (e) {
        failed(e);
    }
};

const confirm = async () => {
    if (pending.value === null) return;
    try {
        const answer: any = await $fetch("/api/auth/two-factor/change", {
            method: "POST",
            body: { on: pending.value, code: code.value },
        });
        apply(!!answer?.own);
        pending.value = null;
        code.value = "";
        await toast(answer?.own ? $t("twoFactorSwitchedOn") : $t("twoFactorSwitchedOff"));
    } catch (e) {
        code.value = "";
        if (failed(e) === "two_factor_expired") pending.value = null;
        else field.value?.focus();
    }
};

const cancel = () => {
    pending.value = null;
    code.value = "";
};
</script>
