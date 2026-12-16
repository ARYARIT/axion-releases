<script setup lang="ts">
import { computed, ref } from "vue";
import { supabase } from "../lib/supabase";
import { emailOk, nicknameIssue, passwordIssues } from "../lib/validators";
import { t } from "../lib/i18n";

const mode = ref<"login" | "register">("login");
const email = ref("");
const password = ref("");
const password2 = ref("");
const nickname = ref("");
const busy = ref(false);
const error = ref("");
const info = ref("");
const nickState = ref<"" | "checking" | "free" | "taken">("");

const pwIssues = computed(() => passwordIssues(password.value));

function switchMode(m: "login" | "register") {
  mode.value = m;
  error.value = "";
  info.value = "";
}

function translate(msg: string) {
  if (msg.includes("Invalid login credentials")) return t("Неверная почта или пароль");
  if (msg.includes("Email not confirmed")) return t("Почта не подтверждена. Проверьте письмо.");
  if (msg.includes("Database error saving new user")) return t("Этот ник только что заняли, выберите другой");
  if (msg.toLowerCase().includes("rate limit")) return t("Слишком много попыток, подождите немного");
  return msg;
}

async function checkNickname() {
  if (nicknameIssue(nickname.value)) {
    nickState.value = "";
    return false;
  }
  nickState.value = "checking";
  const { data, error: e } = await supabase.rpc("nickname_available", { n: nickname.value });
  if (e) {
    nickState.value = "";
    error.value = t("Не удалось проверить ник. Проверьте интернет.");
    return false;
  }
  nickState.value = data ? "free" : "taken";
  return !!data;
}

async function submit() {
  error.value = "";
  info.value = "";
  const mail = email.value.trim().toLowerCase();
  if (!emailOk(mail)) {
    error.value = t("Введите корректную почту");
    return;
  }
  busy.value = true;
  try {
    if (mode.value === "login") {
      const { error: e } = await supabase.auth.signInWithPassword({
        email: mail,
        password: password.value,
      });
      if (e) error.value = translate(e.message);
      return;
    }

    const nickProblem = nicknameIssue(nickname.value);
    if (nickProblem) {
      error.value = nickProblem;
      return;
    }
    if (pwIssues.value.length) {
      error.value = t("Слабый пароль: {issue}", { issue: pwIssues.value[0] });
      return;
    }
    if (password.value !== password2.value) {
      error.value = t("Пароли не совпадают");
      return;
    }
    if (!(await checkNickname())) {
      if (nickState.value === "taken") error.value = t("Этот ник уже занят");
      return;
    }

    const { data, error: e } = await supabase.auth.signUp({
      email: mail,
      password: password.value,
      options: {
        data: { nickname: nickname.value },
        emailRedirectTo: "https://nexussmc.netlify.app",
        },
    });
    if (e) {
      error.value = translate(e.message);
      return;
    }
    if (data.user && data.user.identities?.length === 0) {
      error.value = t("Эта почта уже зарегистрирована. Войдите в аккаунт.");
      return;
    }
    if (!data.session) {
      info.value = t("Мы отправили письмо на вашу почту. Подтвердите её и войдите.");
      password.value = "";
      password2.value = "";
      mode.value = "login";
    }
  } finally {
    busy.value = false;
  }
}

const msCode = ref<{ userCode: string; verificationUri: string } | null>(null);
const copied = ref(false);

async function microsoftSignIn() {
  error.value = "";
  info.value = "";
  const api = (window as any).api;
  if (!api?.msLogin) {
    error.value = t("Вход через Microsoft доступен только в приложении");
    return;
  }
  busy.value = true;
  const off = api.onMsDeviceCode((d: { userCode: string; verificationUri: string }) => {
    msCode.value = d;
  });
  try {
    const res = await api.msLogin();
    if (!res.ok) {
      error.value = res.error;
      return;
    }
    const { data, error: fe } = await supabase.functions.invoke("smart-task", {
      body: { accessToken: res.accessToken },
    });
    if (fe || !data?.token_hash) {
      error.value = t("Не удалось войти в аккаунт Axion. Попробуйте ещё раз.");
      console.error("minecraft-login failed:", fe ?? data);
      return;
    }
    const { error: ve } = await supabase.auth.verifyOtp({
      token_hash: data.token_hash,
      type: "magiclink",
    });
    if (ve) error.value = translate(ve.message);
  } finally {
    off?.();
    msCode.value = null;
    busy.value = false;
  }
}

function cancelMicrosoft() {
  (window as any).api?.msCancel?.();
}

async function copyCode() {
  if (!msCode.value) return;
  await navigator.clipboard.writeText(msCode.value.userCode);
  copied.value = true;
  setTimeout(() => (copied.value = false), 1500);
}

function windowAction(a: "minimize" | "close") {
  (window as any).electronAPI?.[a]?.();
}
</script>

<template>
  <main class="auth-shell">
    <header class="auth-bar">
      <strong>AXION</strong>
      <div class="auth-bar-buttons">
        <button type="button" @click="windowAction('minimize')">—</button>
        <button type="button" class="close" @click="windowAction('close')">×</button>
      </div>
    </header>

    <form class="auth-card" @submit.prevent="submit">
      <h1>{{ mode === "login" ? t("Вход в Axion") : t("Создание аккаунта") }}</h1>

      <div class="auth-tabs">
        <button type="button" :class="{ active: mode === 'login' }" @click="switchMode('login')">{{ t("Есть аккаунт") }}</button>
        <button type="button" :class="{ active: mode === 'register' }" @click="switchMode('register')">{{ t("Нет аккаунта") }}</button>
      </div>

      <label v-if="mode === 'register'">
        {{ t("Никнейм") }}
        <input
          v-model="nickname"
          maxlength="16"
          autocomplete="off"
          :placeholder="t('Например, Blociz')"
          @blur="checkNickname"
          @input="nickState = ''"
        />
        <small v-if="nickState === 'checking'">{{ t("Проверяем ник...") }}</small>
        <small v-else-if="nickState === 'free'" class="ok">{{ t("Ник свободен") }}</small>
        <small v-else-if="nickState === 'taken'" class="bad">{{ t("Ник уже занят") }}</small>
        <small v-else>{{ t("3–16 символов: латиница, цифры, _") }}</small>
      </label>

      <label>
        {{ t("Почта") }}
        <input v-model="email" type="email" autocomplete="email" placeholder="you@example.com" />
      </label>

      <label>
        {{ t("Пароль") }}
        <input v-model="password" type="password" autocomplete="current-password" />
        <small v-if="mode === 'register' && password && pwIssues.length" class="bad">
          {{ pwIssues.join(", ") }}
        </small>
        <small v-else-if="mode === 'register' && password" class="ok">{{ t("Надёжный пароль") }}</small>
      </label>

      <label v-if="mode === 'register'">
        {{ t("Повторите пароль") }}
        <input v-model="password2" type="password" autocomplete="new-password" />
      </label>

      <p v-if="error" class="auth-error">{{ error }}</p>
      <p v-if="info" class="auth-info">{{ info }}</p>

      <button class="auth-submit" :disabled="busy">
        {{ busy ? t("Подождите...") : mode === "login" ? t("ВОЙТИ") : t("СОЗДАТЬ АККАУНТ") }}
      </button>

      <div class="auth-or"><span>{{ t("или") }}</span></div>

      <div v-if="msCode" class="auth-code">
        <p>
          {{ t("В браузере откроется страница Microsoft. Если не открылась, перейдите на") }}
          <b>{{ msCode.verificationUri }}</b> {{ t("и введите код:") }}
        </p>
        <strong @click="copyCode" :title="t('Нажмите, чтобы скопировать')">{{ msCode.userCode }}</strong>
        <small>{{ copied ? t("Скопировано") : t("Нажмите на код, чтобы скопировать") }}</small>
        <button type="button" class="auth-ms" @click="cancelMicrosoft">{{ t("Отмена") }}</button>
      </div>

      <button v-else type="button" class="auth-ms" :disabled="busy" @click="microsoftSignIn">
        {{ t("Войти через Microsoft") }}
      </button>
    </form>
  </main>
</template>

<style scoped>
.auth-shell {
  position: fixed;
  inset: 0;
  background: var(--bg);
  color: #f4ece6;
  display: flex;
  align-items: center;
  justify-content: center;
}
.auth-bar {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 40px;
  padding: 0 12px 0 20px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  -webkit-app-region: drag;
}
.auth-bar-buttons { display: flex; gap: 4px; -webkit-app-region: no-drag; }
.auth-bar-buttons button {
  width: 36px; height: 28px; border: 0; background: transparent;
  color: inherit; cursor: pointer; font-size: 16px;
}
.auth-bar-buttons button:hover { background: rgba(255, 255, 255, 0.1); }
.auth-bar-buttons .close:hover { background: #c0392b; }
.auth-card {
  width: 400px;
  padding: 32px;
  background: #1a1013;
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: 12px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}
h1 { margin: 0; font-size: 22px; }
.auth-tabs { display: flex; gap: 6px; }
.auth-tabs button {
  flex: 1; padding: 9px; border: 1px solid rgba(255, 255, 255, 0.12);
  background: transparent; color: inherit; border-radius: 8px; cursor: pointer;
}
.auth-tabs button.active { background: #ff9d2e; color: #1a0f05; border-color: #ff9d2e; font-weight: 700; }
label { display: flex; flex-direction: column; gap: 5px; font-size: 13px; }
input {
  padding: 11px 12px; border-radius: 8px; border: 1px solid rgba(255, 255, 255, 0.14);
  background: var(--bg); color: inherit; font-size: 14px; outline: none;
}
input:focus { border-color: #ff9d2e; }
small { opacity: 0.6; font-size: 12px; }
small.ok { color: #5fd07a; opacity: 1; }
small.bad { color: #ff6b5e; opacity: 1; }
.auth-error { margin: 0; color: #ff6b5e; font-size: 13px; }
.auth-info { margin: 0; color: #ffc46b; font-size: 13px; }
.auth-submit {
  padding: 12px; border: 0; border-radius: 8px; background: #ff9d2e;
  color: #1a0f05; font-weight: 800; cursor: pointer; letter-spacing: 0.5px;
}
.auth-submit:disabled { opacity: 0.6; cursor: default; }
.auth-or { text-align: center; font-size: 12px; opacity: 0.5; }
.auth-ms {
  padding: 11px; border-radius: 8px; border: 1px solid rgba(255, 255, 255, 0.18);
  background: transparent; color: inherit; cursor: pointer;
}
.auth-ms:hover { background: rgba(255, 255, 255, 0.06); }
.auth-ms:disabled { opacity: 0.6; cursor: default; }
.auth-code {
  display: flex; flex-direction: column; align-items: center; gap: 8px; text-align: center;
  padding: 14px; border-radius: 8px; background: var(--bg); border: 1px solid rgba(255, 157, 46, 0.4);
}
.auth-code p { margin: 0; font-size: 13px; opacity: 0.8; }
.auth-code strong {
  font-size: 28px; letter-spacing: 4px; color: #ff9d2e; cursor: pointer; user-select: all;
}
.auth-code .auth-ms { width: 100%; }
</style>