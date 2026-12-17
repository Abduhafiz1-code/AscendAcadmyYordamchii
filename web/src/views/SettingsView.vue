<script setup>
import { onMounted, reactive, ref } from "vue";
import Icon from "../components/Icon.vue";
import LoadingBlock from "../components/LoadingBlock.vue";
import api from "../api.js";
import { state } from "../store.js";
import { toast } from "../ui.js";

const settings = ref(null);
const loading = ref(true);
const saving = ref(false);
const form = reactive({});

const NUMBERS = {
  points: [
    ["self_study_points", "Self study", "har vazifa"],
    ["bot_task_points", "Bot vazifasi", "har vazifa"],
    ["daily_penalty", "Kunlik jarima", "bajarilmasa"],
    ["penalty_min_percent", "Past natija chegarasi", "%"],
    ["remedial_due_hours", "Qo'shimcha vazifa muddati", "soat"],
    ["optional_task_points", "Ixtiyoriy vazifa", "ball"],
    ["optional_tasks_per_day", "Ixtiyoriy limit", "kuniga"],
  ],
  timing: [
    ["default_due_hours", "Standart muddat", "soat"],
    ["reminder_hours_before", "Eslatma", "muddatdan oldin, soat"],
    ["max_resubmit_attempts", "Qayta urinish", "marta"],
    ["ai_tutor_per_day", "AI savol limiti", "kuniga"],
  ],
  ai: [
    ["ai_min_confidence", "Ishonch", "0–1"],
    ["min_legibility", "Qo'lyozma", "0–1"],
    ["min_audio_confidence", "Ovoz", "0–1"],
  ],
  joint: [
    ["joint_study_points", "Ball", "har biriga"],
    ["joint_study_min_minutes", "Minimal davomiylik", "daqiqa"],
    ["joint_study_max_per_day", "Kunlik urinish", "marta"],
    ["joint_study_min_confidence", "Ishonch", "0–1"],
  ],
};

onMounted(async () => {
  try {
    const data = await api.settings();
    settings.value = data;
    Object.assign(form, data);
  } catch (error) {
    toast(error.message, "error");
  } finally {
    loading.value = false;
  }
});

async function save() {
  saving.value = true;
  const patch = {};
  for (const [key, value] of Object.entries(form)) {
    patch[key] = key === "tz" || key === "ai_model"
      ? String(value ?? "").trim() || null
      : (typeof value === "boolean" ? value : Number(value));
  }
  try {
    await api.saveSettings(patch);
    toast("Sozlamalar saqlandi");
  } catch (error) {
    toast(error.message, "error");
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <LoadingBlock v-if="loading && !settings" />
  <div v-else>
    <div class="grid grid-2">
      <div class="card">
        <div class="card-head">
          <div><div class="card-title">Ball va jarima</div><div class="card-sub">O'quvchi qancha ball oladi</div></div>
        </div>
        <div class="card-body grid grid-2" style="gap:14px">
          <div v-for="[key, label, hint] in NUMBERS.points" :key="key" class="field">
            <div class="label-row"><label>{{ label }}</label><span class="hint">{{ hint }}</span></div>
            <input v-model.number="form[key]" class="input" type="number" step="1" />
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-head">
          <div><div class="card-title">Muddat va eslatma</div><div class="card-sub">Vazifa qancha vaqt amal qiladi</div></div>
        </div>
        <div class="card-body grid grid-2" style="gap:14px">
          <div v-for="[key, label, hint] in NUMBERS.timing" :key="key" class="field">
            <div class="label-row"><label>{{ label }}</label><span class="hint">{{ hint }}</span></div>
            <input v-model.number="form[key]" class="input" type="number" step="1" />
          </div>
          <div class="field">
            <div class="label-row"><label>Vaqt mintaqasi</label></div>
            <input v-model="form.tz" class="input" />
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-head">
          <div><div class="card-title">AI chegaralari</div><div class="card-sub">AI qachon ustozga yuboradi</div></div>
        </div>
        <div class="card-body grid grid-2" style="gap:14px">
          <div v-for="[key, label, hint] in NUMBERS.ai" :key="key" class="field">
            <div class="label-row"><label>{{ label }}</label><span class="hint">{{ hint }}</span></div>
            <input v-model.number="form[key]" class="input" type="number" step="0.01" />
          </div>
          <div class="field">
            <div class="label-row"><label>Model</label></div>
            <input v-model="form.ai_model" class="input" />
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-head">
          <div><div class="card-title">Birgalikda o'qish</div><div class="card-sub">Skrinshot bilan isbot</div></div>
        </div>
        <div class="card-body grid grid-2" style="gap:14px">
          <div v-for="[key, label, hint] in NUMBERS.joint" :key="key" class="field">
            <div class="label-row"><label>{{ label }}</label><span class="hint">{{ hint }}</span></div>
            <input v-model.number="form[key]" class="input" type="number" step="0.01" />
          </div>
        </div>
      </div>
    </div>

    <div class="grid grid-2 mt-16">
      <div class="card">
        <div class="card-head">
          <div><div class="card-title">Yoqish / o'chirish</div><div class="card-sub">Bot xatti-harakati</div></div>
        </div>
        <div class="card-body" style="display:flex;flex-direction:column;gap:12px">
          <label class="switch">
            <input v-model="form.ai_enabled" type="checkbox" /><span class="track"></span>
            <span class="switch-text">AI bilan avtomatik baholash</span>
          </label>
          <label class="switch">
            <input v-model="form.fallback_ai_enabled" type="checkbox" /><span class="track"></span>
            <span class="switch-text">Zaxira AI (Groq)</span>
          </label>
          <label class="switch">
            <input v-model="form.joint_study_enabled" type="checkbox" /><span class="track"></span>
            <span class="switch-text">Birgalikda o'qish</span>
          </label>
        </div>
      </div>

      <div class="card">
        <div class="card-head">
          <div><div class="card-title">Rollar va huquqlar</div><div class="card-sub">Kim nimani ko'radi</div></div>
        </div>
        <div class="card-body">
          <div class="note green">
            <Icon name="shield" />
            <div><b>Admin</b> — dasturchi. Hamma guruh, AI va tizim xatolarini ko'radi. Ustoz yoki o'quvchi bo'la olmaydi.</div>
          </div>
          <div class="note mt-16">
            <Icon name="user" />
            <div><b>Ustoz</b> — o'zi qo'shgan guruhlarda vazifa beradi va bot matnlarini boshqaradi. Kod xatolarini ko'rmaydi.</div>
          </div>
          <div class="note mt-16">
            <Icon name="users" />
            <div><b>O'quvchi</b> — faqat o'z natijasi va reytingni ko'radi. Guruhda janjal qilsa, ustoz xabar yuboradi.</div>
          </div>
        </div>
      </div>
    </div>

    <div style="display:flex;gap:8px;margin-top:18px;align-items:center">
      <button class="btn btn-primary" :disabled="saving" @click="save"><Icon name="check" /> Sozlamalarni saqlash</button>
      <span style="font-size:11.5px;color:var(--dim)">Saqlanganda bot darhol yangi qiymatlarni oladi</span>
      <button v-if="state.user?.role === 'admin'" class="btn btn-danger btn-sm" style="margin-left:auto">
        <Icon name="alert" :size="13" /> Barcha jazo ballarini tozalash
      </button>
    </div>
  </div>
</template>
