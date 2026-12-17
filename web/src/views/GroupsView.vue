<script setup>
import { computed, onMounted, ref } from "vue";
import Icon from "../components/Icon.vue";
import KpiCard from "../components/KpiCard.vue";
import LoadingBlock from "../components/LoadingBlock.vue";
import api from "../api.js";
import { state } from "../store.js";
import { initials, num, toast } from "../ui.js";

const data = ref(null);
const error = ref("");

onMounted(async () => {
  try {
    data.value = await api.groups();
    state.groups = data.value;
  } catch (err) {
    error.value = err.message;
  }
});

const totalStudents = computed(() => (data.value || []).reduce((sum, g) => sum + Number(g.students || 0), 0));
const activeCount = computed(() => (data.value || []).filter((g) => g.active).length);
const adminCount = computed(() => (data.value || []).filter((g) => g.bot_admin).length);

function notifyGroup(title) {
  toast("«" + title + "» uchun xabar matni: Xabarlar bo'limi");
}
</script>

<template>
  <LoadingBlock v-if="!data && !error" />
  <div v-else-if="error" class="card"><div class="card-body empty"><b>Yuklanmadi</b>{{ error }}</div></div>
  <div v-else>
    <div class="grid grid-3">
      <KpiCard label="Bog'langan guruh" :value="data.length" :foot="activeCount + ' faol'" icon="layers" />
      <KpiCard label="Jami o'quvchi" :value="num(totalStudents)" foot="barcha guruhlarda" icon="users" />
      <KpiCard label="Bot admin" :value="adminCount" :suffix="'/' + data.length" foot="mavzu ochish uchun shart" icon="shield" />
    </div>

    <div class="section-head mt-24">
      <div>
        <div class="section-title">Guruhlar</div>
        <div class="section-sub">Har bir guruh o'z vazifalari va xabarlari bilan ishlaydi</div>
      </div>
      <div class="right"><button class="btn btn-sm"><Icon name="plus" /> Guruh qo'shish</button></div>
    </div>

    <div class="grid grid-3">
      <div v-for="group in data" :key="group.chat_id" class="card">
        <div class="card-head">
          <div class="avatar" style="border-radius:12px">{{ initials(group.title) }}</div>
          <div style="min-width:0">
            <div class="card-title" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">{{ group.title }}</div>
            <div class="card-sub">{{ group.teacher || "ustoz yo'q" }}</div>
          </div>
          <div class="right">
            <span class="badge" :class="group.bot_admin ? 'green' : 'amber'">
              {{ group.bot_admin ? "bot admin" : "admin emas" }}
            </span>
          </div>
        </div>
        <div class="card-body">
          <div class="grid grid-3" style="gap:10px">
            <div>
              <div style="font-size:10px;color:var(--dim);text-transform:uppercase;letter-spacing:.8px">O'quvchi</div>
              <div style="font-family:var(--display);font-size:19px;font-weight:700">{{ num(group.students) }}</div>
            </div>
            <div>
              <div style="font-size:10px;color:var(--dim);text-transform:uppercase;letter-spacing:.8px">Vazifa</div>
              <div style="font-family:var(--display);font-size:19px;font-weight:700">{{ num(group.tasks) }}</div>
            </div>
            <div>
              <div style="font-size:10px;color:var(--dim);text-transform:uppercase;letter-spacing:.8px">Bo'lim</div>
              <div style="font-family:var(--display);font-size:19px;font-weight:700">{{ num(group.threads) }}</div>
            </div>
          </div>
          <div style="margin-top:14px">
            <div class="progress"><i :style="{ width: (group.tasks ? Math.min(100, Math.round((group.tasks / 6) * 100)) : 0) + '%' }"></i></div>
          </div>
          <div style="display:flex;gap:6px;margin-top:12px;flex-wrap:wrap">
            <button class="btn btn-sm" @click="notifyGroup(group.title)"><Icon name="chat" :size="13" /> Xabar yuborish</button>
            <button class="btn btn-sm btn-ghost"><Icon name="settings" :size="13" /> Sozlash</button>
          </div>
        </div>
      </div>
    </div>

    <div class="note mt-16">
      <Icon name="alert" />
      <div>
        Bot guruhda admin bo'lmasa, u mavzu ocholmaydi va vazifa e'lon qilmaydi. BotFather →
        Group Privacy → Turn off qiling.
      </div>
    </div>
  </div>
</template>
