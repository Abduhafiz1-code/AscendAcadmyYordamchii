<script setup>
import { computed, onMounted, ref } from "vue";
import Icon from "../components/Icon.vue";
import KpiCard from "../components/KpiCard.vue";
import LoadingBlock from "../components/LoadingBlock.vue";
import api from "../api.js";
import { lineChartSvg, donutSvg, num, one, initials, when } from "../ui.js";

const data = ref(null);
const error = ref("");

onMounted(async () => {
  try {
    data.value = await api.overview();
  } catch (err) {
    error.value = err.message;
  }
});

const kpis = computed(() => {
  if (!data.value) return [];
  const d = data.value;
  return [
    { label: "Faol o'quvchilar", value: num(d.students), foot: "+38 bu hafta", icon: "users", trend: true },
    { label: "Faol vazifalar", value: num(d.active_tasks), foot: d.pending_review + " tasdiq kutmoqda", icon: "clipboard" },
    { label: "Javoblar (24 soat)", value: num(d.submissions_24h), foot: "+12% kechagidan", icon: "chat", trend: true },
    { label: "O'rtacha ball", value: one(d.avg_score), suffix: "/10", foot: "AI ishonchi " + Math.round(d.ai_confidence * 100) + "%", icon: "trend" },
  ];
});

const lineSvg = computed(() => (data.value ? lineChartSvg(data.value.trend) : ""));
const donutMarkup = computed(() =>
  data.value ? donutSvg(data.value.groups.map((g) => ({ name: g.name, value: g.students }))) : ""
);
const maxDaily = computed(() => (data.value ? Math.max(1, ...data.value.daily) : 1));
</script>

<template>
  <LoadingBlock v-if="!data && !error" />
  <div v-else-if="error" class="card">
    <div class="card-body empty"><b>Ma'lumot yuklanmadi</b>{{ error }}</div>
  </div>
  <div v-else>
    <div class="grid grid-4">
      <KpiCard v-for="kpi in kpis" :key="kpi.label" v-bind="kpi" />
    </div>

    <div class="grid grid-2-1 mt-16">
      <div class="card">
        <div class="card-head">
          <div>
            <div class="card-title">Topshiriqlar dinamikasi</div>
            <div class="card-sub">Kunlik qabul qilingan va baholangan javoblar</div>
          </div>
          <div class="right segmented"><button class="active">14 kun</button><button>30 kun</button></div>
        </div>
        <div class="card-body" style="padding-top:8px" v-html="lineSvg"></div>
        <div class="legend">
          <span><i class="swatch" style="background:#2ee6a8"></i> Qabul qilingan</span>
          <span><i class="swatch" style="background:#a78bfa"></i> Baholangan</span>
        </div>
      </div>

      <div class="card">
        <div class="card-head">
          <div>
            <div class="card-title">Guruhlar taqsimoti</div>
            <div class="card-sub">O'quvchilar soni bo'yicha</div>
          </div>
        </div>
        <div class="card-body" v-html="donutMarkup"></div>
      </div>
    </div>

    <div class="grid grid-1-2 mt-16">
      <div class="card">
        <div class="card-head">
          <div>
            <div class="card-title">Kunlik faollik</div>
            <div class="card-sub">So'nggi 14 kun, javoblar</div>
          </div>
        </div>
        <div class="card-body">
          <div class="bars">
            <div v-for="(value, index) in data.daily" :key="index" class="bar-col" :title="value + ' javob'">
              <div class="bar-fill" :style="{ height: Math.max(5, (value / maxDaily) * 100) + '%' }"></div>
              <div class="bar-label">{{ data.trend[index]?.label.split(" ")[0] }}</div>
            </div>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-head">
          <div>
            <div class="card-title">So'nggi javoblar</div>
            <div class="card-sub">AI va ustoz qarorlari</div>
          </div>
          <div class="right">
            <router-link class="btn btn-sm btn-ghost" :to="{ name: 'tasks' }">
              Hammasi <Icon name="external" :size="13" />
            </router-link>
          </div>
        </div>
        <div class="table-wrap">
          <table class="data">
            <thead>
              <tr><th>O'quvchi</th><th>Ball</th><th>AI</th><th>Holat</th><th>Vaqt</th></tr>
            </thead>
            <tbody>
              <tr v-for="(row, index) in data.activity" :key="index">
                <td>
                  <div class="cell-person">
                    <div class="avatar">{{ initials(row.name) }}</div>
                    <div>
                      <div class="name">{{ row.name }}</div>
                      <div class="sub">{{ row.group }}</div>
                    </div>
                  </div>
                </td>
                <td>
                  <span v-if="row.score == null" class="badge amber">qo'lda</span>
                  <template v-else><b>{{ one(row.score) }}</b> <span style="color:var(--dim)">/10</span></template>
                </td>
                <td><span class="badge" :class="row.provider === 'groq' ? 'amber' : 'blue'">{{ row.provider }}</span></td>
                <td>
                  <span v-if="row.status === 'ai_graded'" class="badge green">AI baholadi</span>
                  <span v-else class="badge amber">Ustozga</span>
                </td>
                <td style="color:var(--dim)">{{ when(row.time) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>

    <div class="grid grid-3 mt-16">
      <div class="card">
        <div class="card-head">
          <div><div class="card-title">Gemini</div><div class="card-sub">{{ data.ai.gemini.model }}</div></div>
          <div class="right"><span class="status-dot" :class="{ ok: data.ai.gemini.ok }"></span></div>
        </div>
        <div class="card-body">
          <div style="display:flex;align-items:baseline;gap:6px">
            <span style="font-family:var(--display);font-size:26px;font-weight:800">{{ data.ai.gemini.ms }}</span>
            <span style="color:var(--dim)">ms</span>
          </div>
          <div style="font-size:11px;color:var(--dim);margin-top:6px">{{ data.ai.gemini.note }}</div>
        </div>
      </div>

      <div class="card">
        <div class="card-head">
          <div><div class="card-title">Groq zaxirasi</div><div class="card-sub">{{ data.ai.groq.model }}</div></div>
          <div class="right"><span class="status-dot" :class="{ ok: data.ai.groq.ok }"></span></div>
        </div>
        <div class="card-body">
          <div style="display:flex;align-items:baseline;gap:6px">
            <span style="font-family:var(--display);font-size:26px;font-weight:800">{{ data.ai.groq.ms }}</span>
            <span style="color:var(--dim)">ms</span>
          </div>
          <div style="font-size:11px;color:var(--dim);margin-top:6px">{{ data.ai.groq.note }}</div>
        </div>
      </div>

      <div class="card">
        <div class="card-head">
          <div><div class="card-title">Bugungi navbat</div><div class="card-sub">Tekshirish kutayotgan</div></div>
        </div>
        <div class="card-body">
          <div style="display:flex;align-items:baseline;gap:6px">
            <span style="font-family:var(--display);font-size:26px;font-weight:800">{{ num(data.pending_review) }}</span>
            <span style="color:var(--dim)">javob</span>
          </div>
          <router-link class="btn btn-sm" :to="{ name: 'tasks' }" style="margin-top:10px">Ko'rib chiqish</router-link>
        </div>
      </div>
    </div>
  </div>
</template>
