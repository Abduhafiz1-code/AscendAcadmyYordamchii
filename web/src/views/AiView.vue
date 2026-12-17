<script setup>
import { computed, onMounted, reactive, ref } from "vue";
import Icon from "../components/Icon.vue";
import LoadingBlock from "../components/LoadingBlock.vue";
import api from "../api.js";
import { one, toast, when } from "../ui.js";

const data = ref(null);
const loading = ref(true);
const testing = ref(false);
const testResult = ref(null);
const saving = ref(false);

const form = reactive({ enabled: true, fallback: true, confidence: 72, model: "" });

onMounted(async () => {
  try {
    const result = await api.ai();
    data.value = result;
    form.enabled = Boolean(result.enabled);
    form.fallback = Boolean(result.fallback);
    form.confidence = Math.round((result.confidence || 0.7) * 100);
    form.model = result.model || "";
  } catch (error) {
    toast(error.message, "error");
  } finally {
    loading.value = false;
  }
});

const providers = computed(() => (data.value ? data.value.providers : []));
const decisions = computed(() => (data.value ? data.value.decisions : []));

async function testAi() {
  testing.value = true;
  testResult.value = { pending: true };
  try {
    const result = await api.testAi();
    testResult.value = { ok: true, ms: result.ms || 0, answer: result.answer || "Javob keldi" };
  } catch (error) {
    testResult.value = { ok: false, message: error.message };
  } finally {
    testing.value = false;
  }
}

async function save() {
  saving.value = true;
  try {
    await api.saveSettings({
      ai_min_confidence: Number(form.confidence) / 100,
      ai_model: form.model.trim() || null,
      ai_enabled: form.enabled,
      fallback_ai_enabled: form.fallback,
    });
    toast("AI sozlamalari saqlandi");
  } catch (error) {
    toast(error.message, "error");
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <LoadingBlock v-if="loading" />
  <div v-else>
    <div class="grid grid-2-1">
      <div class="card">
        <div class="card-head">
          <div>
            <div class="card-title">Provayderlar</div>
            <div class="card-sub">Asosiy va zaxira AI holati</div>
          </div>
          <div class="right">
            <button class="btn btn-sm" :disabled="testing" @click="testAi"><Icon name="spark" :size="13" /> Sinab ko'rish</button>
          </div>
        </div>
        <div class="card-body" style="display:flex;flex-direction:column;gap:10px">
          <div
            v-for="provider in providers"
            :key="provider.name"
            class="ai-provider"
            :class="{ groq: provider.name.toLowerCase().includes('groq') }"
          >
            <div class="ai-logo">{{ provider.name[0] }}</div>
            <div style="min-width:0">
              <div class="ai-name">{{ provider.name }}</div>
              <div class="ai-meta">{{ provider.model }} · {{ provider.ms }} ms</div>
            </div>
            <div style="margin-left:auto;display:flex;align-items:center;gap:8px">
              <span class="status-dot" :class="{ ok: provider.ok }"></span>
              <span style="font-size:11px" :style="{ color: provider.ok ? 'var(--green)' : 'var(--red)' }">
                {{ provider.ok ? "ishlayapti" : "xato" }}
              </span>
            </div>
          </div>

          <div v-if="testResult">
            <div v-if="testResult.pending" class="note">
              <Icon name="refresh" /><div>AI javobi kutilmoqda…</div>
            </div>
            <div v-else-if="testResult.ok" class="note green">
              <Icon name="check" /><div><b>Javob {{ testResult.ms }} ms</b><br />{{ testResult.answer }}</div>
            </div>
            <div v-else class="note amber">
              <Icon name="alert" /><div>{{ testResult.message }}</div>
            </div>
          </div>

          <label class="switch" style="margin-top:6px">
            <input v-model="form.enabled" type="checkbox" />
            <span class="track"></span>
            <span class="switch-text">AI bilan avtomatik baholash</span>
          </label>
          <label class="switch">
            <input v-model="form.fallback" type="checkbox" />
            <span class="track"></span>
            <span class="switch-text">Gemini ishlamasa Groq zaxirasiga o'tish</span>
          </label>
        </div>
      </div>

      <div class="card">
        <div class="card-head">
          <div>
            <div class="card-title">Sozlama</div>
            <div class="card-sub">Baholash chegaralari</div>
          </div>
        </div>
        <div class="card-body">
          <div class="field">
            <div class="label-row">
              <label>Ishonch chegarasi</label>
              <span class="hint">{{ form.confidence }}%</span>
            </div>
            <input v-model.number="form.confidence" class="range" type="range" min="40" max="95" />
          </div>
          <div class="field mt-16">
            <label>Model</label>
            <input v-model="form.model" class="input" />
          </div>
          <div class="note amber mt-16">
            <Icon name="alert" />
            <div>Ishonch past bo'lsa javob ustozga ketadi. Bu qiymatni oshirsangiz, qo'lda tekshirish ko'payadi.</div>
          </div>
          <button class="btn btn-primary" :disabled="saving" style="width:100%;margin-top:14px" @click="save">
            <Icon name="check" /> Saqlash
          </button>
        </div>
      </div>
    </div>

    <div class="card mt-16">
      <div class="card-head">
        <div>
          <div class="card-title">So'nggi AI qarorlari</div>
          <div class="card-sub">Qaysi provayder va qancha ishonch bilan baholadi</div>
        </div>
        <div class="right">
          <router-link class="btn btn-sm btn-ghost" :to="{ name: 'issues' }">
            Muammolar <Icon name="external" :size="13" />
          </router-link>
        </div>
      </div>
      <div class="table-wrap mt-16">
        <table class="data">
          <thead>
            <tr><th>O'quvchi</th><th>Turi</th><th class="num">Ball</th><th>Ishonch</th><th>Provayder</th><th>Vaqt</th></tr>
          </thead>
          <tbody>
            <tr v-for="(row, index) in decisions" :key="index">
              <td>{{ row.name }}</td>
              <td><span class="badge">{{ row.kind }}</span></td>
              <td class="num">
                <span v-if="row.score == null" class="badge amber">qo'lda</span>
                <b v-else>{{ one(row.score) }}</b>
              </td>
              <td>
                <div style="display:flex;align-items:center;gap:8px">
                  <div class="progress" style="width:70px"><i :style="{ width: Math.round((row.confidence || 0) * 100) + '%' }"></i></div>
                  <span class="mono" style="font-size:11px;color:var(--muted)">{{ Math.round((row.confidence || 0) * 100) }}%</span>
                </div>
              </td>
              <td><span class="badge" :class="row.provider === 'groq' ? 'amber' : 'blue'">{{ row.provider }}</span></td>
              <td style="color:var(--dim)">{{ when(row.time) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </div>
</template>
