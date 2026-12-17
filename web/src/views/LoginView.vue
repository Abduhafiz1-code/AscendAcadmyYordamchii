<script setup>
import { reactive, ref } from "vue";
import { useRouter } from "vue-router";
import Icon from "../components/Icon.vue";
import api from "../api.js";
import { setUser, state } from "../store.js";
import { toast } from "../ui.js";

const router = useRouter();
const form = reactive({ step: 1, tgId: "", code: "" });
const busy = ref(false);

async function sendCode() {
  const tgId = String(form.tgId).trim();
  if (!/^\d{5,15}$/.test(tgId)) {
    toast("Telegram ID faqat raqamlardan iborat", "error");
    return;
  }
  busy.value = true;
  try {
    await api.login(tgId);
    form.tgId = tgId;
    form.step = 2;
    toast("Kod botdan yuborildi");
  } catch (error) {
    toast(error.message, "error");
  } finally {
    busy.value = false;
  }
}

async function verify() {
  if (!/^\d{6}$/.test(String(form.code).trim())) {
    toast("Kod 6 xonali bo'lishi kerak", "error");
    return;
  }
  busy.value = true;
  try {
    const result = await api.verify(form.tgId, form.code);
    setUser(result.user);
    toast("Xush kelibsiz, " + state.user.name);
    router.push({ name: "dashboard" });
  } catch (error) {
    toast(error.message, "error");
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="auth">
    <div class="auth-art">
      <div class="brand">
        <div class="brand-mark"><Icon name="trophy" /></div>
        <div>
          <div class="brand-name">Ascend Academy</div>
          <div class="brand-sub">Control room</div>
        </div>
      </div>
      <div>
        <h1 class="auth-headline">Botni <em>bitta joydan</em> boshqaring.</h1>
        <p class="auth-lead">
          Guruhlar, vazifalar, AI va reyting — hammasi bitta panelda. Ustoz faqat o'z guruhini
          boshqaradi, admin butun tizimni nazorat qiladi.
        </p>
      </div>
    </div>

    <div class="auth-side">
      <div class="auth-card">
        <template v-if="!api.configured">
          <div class="auth-title">Panel sozlanmagan</div>
          <p class="auth-sub">
            <code>web/.env</code> faylida <b>VITE_ASCEND_API_BASE</b>, <b>VITE_SUPABASE_URL</b> va
            <b>VITE_SUPABASE_ANON_KEY</b> ni to'ldiring.
          </p>
        </template>

        <template v-else-if="form.step === 1">
          <div class="auth-title">Panelga kirish</div>
          <p class="auth-sub">Telegram ID ingizni yozing. Bot shaxsiy chatga 6 xonali kod yuboradi.</p>
          <div class="auth-form">
            <div class="field">
              <label>Telegram ID</label>
              <input v-model="form.tgId" class="input" inputmode="numeric" placeholder="123456789" />
            </div>
            <button class="btn btn-primary" style="margin-top:4px" :disabled="busy" @click="sendCode">
              <Icon name="send" /> Kod yuborish
            </button>
            <div class="auth-help">
              ID ni bilmasangiz: botga <b>@userinfobot</b> yuboring yoki profildan oling. Bot sizga
              avval /start yuborgan bo'lishi kerak.
            </div>
          </div>
        </template>

        <template v-else>
          <div class="auth-title">Kodni kiriting</div>
          <p class="auth-sub">
            Kod botdan shaxsiy chatga keldi. Amal qilish vaqti 10 daqiqa.
          </p>
          <div class="auth-form">
            <div class="field">
              <label>Tasdiqlash kodi</label>
              <input v-model="form.code" class="input code-input" inputmode="numeric" maxlength="6" placeholder="000000" />
            </div>
            <button class="btn btn-primary" :disabled="busy" @click="verify"><Icon name="check" /> Kirish</button>
            <button class="btn btn-ghost" @click="form.step = 1">Boshqa ID bilan kirish</button>
          </div>
        </template>
      </div>
    </div>
  </div>
</template>
