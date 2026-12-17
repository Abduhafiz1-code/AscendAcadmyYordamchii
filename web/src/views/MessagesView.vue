<script setup>
import { computed, onMounted, ref } from "vue";
import Icon from "../components/Icon.vue";
import LoadingBlock from "../components/LoadingBlock.vue";
import api from "../api.js";
import { toast } from "../ui.js";

const templates = ref([]);
const activeKey = ref("");
const body = ref("");
const loading = ref(true);
const busy = ref(false);
const savedLabel = ref("Saqlangan");

const textarea = ref(null);

const active = computed(() => templates.value.find((t) => t.key === activeKey.value) || templates.value[0] || null);

const sample = {
  name: "Muhayyo",
  group: "IELTS 7.5 — kechki",
  teacher: "Dilnoza",
  title: "Writing Task 2",
  points: "0.5",
  hours: "1",
  count: "4",
  names: "@javohir_i, @aziza_t",
  period: "Hafta 49",
  link: api.publicUrl("hafta-49"),
  reason: "rasm xira chiqdi",
};

const preview = computed(() =>
  body.value.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, key) => (sample[key] != null ? sample[key] : "{{" + key + "}}"))
);

onMounted(async () => {
  try {
    templates.value = await api.templates();
    activeKey.value = templates.value[0]?.key || "";
    body.value = templates.value[0]?.body || "";
  } catch (error) {
    toast(error.message, "error");
  } finally {
    loading.value = false;
  }
});

function token(placeholder) {
  return "{" + "{" + placeholder + "}" + "}";
}

function select(item) {
  activeKey.value = item.key;
  body.value = item.body;
  savedLabel.value = "Saqlangan";
}

function insertPlaceholder(key) {
  const token = "{{" + key + "}}";
  const node = textarea.value;
  const start = node ? node.selectionStart ?? body.value.length : body.value.length;
  const end = node ? node.selectionEnd ?? start : start;
  body.value = body.value.slice(0, start) + token + body.value.slice(end);
  savedLabel.value = "O'zgargan";
}

async function save() {
  if (!active.value) return;
  busy.value = true;
  try {
    await api.saveTemplate({ key: active.value.key, body: body.value });
    const stored = templates.value.find((t) => t.key === active.value.key);
    if (stored) stored.body = body.value;
    savedLabel.value = "Saqlandi";
    toast("Xabar matni saqlandi");
  } catch (error) {
    toast(error.message, "error");
  } finally {
    busy.value = false;
  }
}

async function reset() {
  if (!active.value) return;
  try {
    const result = await api.resetTemplate(active.value.key);
    body.value = result.template ? result.template.body : active.value.body;
    toast("Standart matn qaytarildi");
  } catch (error) {
    toast(error.message, "error");
  }
}
</script>

<template>
  <LoadingBlock v-if="loading" />
  <div v-else class="grid grid-1-2">
    <div class="card">
      <div class="card-head">
        <div>
          <div class="card-title">Xabar turlari</div>
          <div class="card-sub">Bot qanday gapirishini siz hal qilasiz</div>
        </div>
      </div>
      <div class="list">
        <button
          v-for="item in templates"
          :key="item.key"
          class="list-row"
          style="text-align:left;border:0;width:100%;cursor:pointer"
          :style="{ background: item.key === activeKey ? 'rgba(46,230,168,.06)' : 'transparent' }"
          @click="select(item)"
        >
          <div class="avatar" style="border-radius:11px"><Icon :name="item.icon || 'chat'" :size="15" /></div>
          <div class="list-main">
            <div class="list-title">{{ item.title }}</div>
            <div class="list-sub">{{ item.body.replace(/\n/g, ' ').slice(0, 46) }}…</div>
          </div>
          <span class="badge" :class="item.key === activeKey ? 'green' : ''">tahrir</span>
        </button>
      </div>
    </div>

    <div class="card">
      <div class="card-head">
        <div>
          <div class="card-title">{{ active?.title }}</div>
          <div class="card-sub">O'zgarish guruhga darhol ta'sir qiladi</div>
        </div>
        <div class="right"><span class="badge green">{{ savedLabel }}</span></div>
      </div>
      <div class="card-body">
        <div class="field">
          <div class="label-row">
            <label>Matn</label>
            <span class="hint">{{ body.length }} belgi</span>
          </div>
          <textarea ref="textarea" v-model="body" class="textarea" style="min-height:170px" @input="savedLabel = 'O\'zgargan'"></textarea>
        </div>

        <div style="margin-top:12px">
          <div style="font-size:11px;color:var(--muted);margin-bottom:7px;font-weight:600">
            O'zgaruvchilar — bosing va matnga qo'shiladi
          </div>
          <div class="chip-row">
            <button
              v-for="placeholder in active?.placeholders || []"
              :key="placeholder"
              class="chip placeholder-chip"
              @click="insertPlaceholder(placeholder)"
            >{{ token(placeholder) }}</button>
          </div>
        </div>

        <div style="margin-top:16px">
          <div style="font-size:11px;color:var(--muted);margin-bottom:7px;font-weight:600">Ko'rinishi (Telegramda)</div>
          <div style="border:1px solid var(--line);border-radius:14px;padding:14px;background:rgba(5,8,12,.55);font-size:12.5px;line-height:1.65;white-space:pre-wrap">{{ preview }}</div>
        </div>

        <div style="display:flex;gap:8px;margin-top:16px">
          <button class="btn btn-primary" :disabled="busy" @click="save"><Icon name="check" /> Saqlash</button>
          <button class="btn" @click="reset"><Icon name="refresh" /> Standartga qaytarish</button>
        </div>
      </div>
    </div>
  </div>
</template>
