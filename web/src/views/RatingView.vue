<script setup>
import { computed, onMounted, reactive, ref } from "vue";
import { useRouter } from "vue-router";
import Icon from "../components/Icon.vue";
import LoadingBlock from "../components/LoadingBlock.vue";
import api from "../api.js";
import { groupList } from "../store.js";
import { PERIOD_LABEL, copyText, fmtDate, initials, num, one, toast } from "../ui.js";

const router = useRouter();
const list = ref([]);
const students = ref([]);
const groups = ref([]);
const loading = ref(true);
const busy = ref(false);
const result = ref(null);

const form = reactive({
  title: "Hafta 50 — eng faol o'quvchilar",
  period: "week",
  group_name: "",
  share: true,
});

onMounted(async () => {
  try {
    const [ratingList, studentList, groupRows] = await Promise.all([api.ratings(), api.students(), groupList()]);
    list.value = ratingList;
    students.value = studentList;
    groups.value = groupRows;
  } catch (error) {
    toast(error.message, "error");
  } finally {
    loading.value = false;
  }
});

const rows = computed(() =>
  students.value.slice().sort((a, b) => b.points - a.points).slice(0, 10)
);

async function publish() {
  busy.value = true;
  result.value = null;
  try {
    const response = await api.publishRating({
      title: form.title.trim() || "Haftalik reyting",
      period: form.period,
      group_name: form.group_name || null,
      share: form.share,
    });
    const link = response.link || api.publicUrl(response.rating.slug);
    result.value = {
      link,
      share: form.share,
      sent: response.sent || 0,
    };
    toast("Reyting e'lon qilindi");
    list.value = await api.ratings();
  } catch (error) {
    toast(error.message, "error");
  } finally {
    busy.value = false;
  }
}

function openPreview() {
  router.push({ name: "public", params: { slug: "preview" } });
}
</script>

<template>
  <LoadingBlock v-if="loading" />
  <div v-else>
    <div class="grid grid-2-1">
      <div class="card">
        <div class="card-head">
          <div>
            <div class="card-title">Reyting e'lon qilish</div>
            <div class="card-sub">Havola yaratiladi va guruhlarga yuboriladi</div>
          </div>
        </div>
        <div class="card-body" style="display:flex;flex-direction:column;gap:14px">
          <div class="grid grid-2">
            <div class="field">
              <label>Sarlavha</label>
              <input v-model="form.title" class="input" />
            </div>
            <div class="field">
              <label>Davr</label>
              <select v-model="form.period" class="select">
                <option value="week">Haftalik</option>
                <option value="month">Oylik</option>
                <option value="all">Umumiy</option>
              </select>
            </div>
            <div class="field">
              <label>Guruh</label>
              <select v-model="form.group_name" class="select">
                <option value="">Hamma guruh</option>
                <option v-for="group in groups" :key="group.title" :value="group.title">{{ group.title }}</option>
              </select>
            </div>
            <div class="field">
              <label>Ko'rinish</label>
              <select class="select">
                <option value="10">Top 10</option>
                <option value="20">Top 20</option>
              </select>
            </div>
          </div>

          <label class="switch">
            <input v-model="form.share" type="checkbox" />
            <span class="track"></span>
            <span class="switch-text">E'lon qilinganda barcha bog'langan guruhlarga havola yuborilsin</span>
          </label>

          <div class="note">
            <Icon name="link" />
            <div>
              Havolani Telegramga yuborasizmi yoki yo'qmi — o'zingiz hal qilasiz. Havola ochiq:
              o'quvchi ro'yxatdan o'tmasdan ko'radi.
            </div>
          </div>

          <div style="display:flex;gap:8px">
            <button class="btn btn-primary" :disabled="busy" @click="publish">
              <Icon name="send" /> E'lon qilish va havola olish
            </button>
            <button class="btn" @click="openPreview">Ko'rish</button>
          </div>

          <div v-if="result">
            <div class="note green">
              <Icon name="check" />
              <div>
                Reyting e'lon qilindi<span v-if="result.share"> va {{ result.sent }} guruhga yuborildi</span>.<br />
                <a :href="result.link" style="color:var(--green);word-break:break-all">{{ result.link }}</a>
              </div>
            </div>
            <button class="btn btn-sm" style="margin-top:8px" @click="copyText(result.link)">
              <Icon name="copy" :size="13" /> Havolani nusxalash
            </button>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-head">
          <div>
            <div class="card-title">Jonli ko'rinish</div>
            <div class="card-sub">O'quvchi ko'radigan sahifa</div>
          </div>
        </div>
        <div class="card-body">
          <div style="border:1px solid var(--line);border-radius:14px;padding:16px;text-align:center;background:rgba(5,8,12,.6)">
            <div style="font-size:10px;letter-spacing:1.6px;color:var(--green);text-transform:uppercase;font-weight:600">
              Hafta 50
            </div>
            <div style="font-family:var(--display);font-size:18px;font-weight:800;margin-top:6px">
              Eng faol o'quvchilar
            </div>
            <div style="display:flex;justify-content:center;gap:10px;margin-top:14px">
              <div v-for="(row, index) in rows.slice(0, 3)" :key="index" style="width:64px">
                <div
                  class="avatar"
                  style="margin:0 auto;border-radius:14px;width:38px;height:38px"
                  :style="index === 0 ? 'background:linear-gradient(150deg,#ffe9a3,#f5b73c);color:#0b1017' : ''"
                >{{ index + 1 }}</div>
                <div style="font-size:10px;color:var(--dim);margin-top:6px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">
                  {{ row.name.split(" ")[0] }}
                </div>
              </div>
            </div>
          </div>
          <button class="btn btn-sm" style="width:100%;margin-top:10px" @click="openPreview">
            <Icon name="external" :size="13" /> To'liq sahifani ochish
          </button>
        </div>
      </div>
    </div>

    <div class="grid grid-1-2 mt-16">
      <div class="card">
        <div class="card-head">
          <div>
            <div class="card-title">Joriy reyting</div>
            <div class="card-sub">Top 10 · umumiy ball</div>
          </div>
        </div>
        <div class="card-body" style="padding-top:10px">
          <div class="table-wrap">
            <table class="data">
              <thead>
                <tr><th>#</th><th>O'quvchi</th><th>Guruh</th><th class="num">Ball</th><th class="num">Vazifa</th><th class="num">Jarima</th></tr>
              </thead>
              <tbody>
                <tr v-for="(row, index) in rows" :key="row.id || row.name">
                  <td><span class="place-chip" :class="index < 3 ? 'p' + (index + 1) : ''">{{ index + 1 }}</span></td>
                  <td>
                    <div class="cell-person">
                      <div class="avatar">{{ initials(row.name) }}</div>
                      <div>
                        <div class="name">{{ row.name }}</div>
                        <div class="sub">@{{ row.username }}</div>
                      </div>
                    </div>
                  </td>
                  <td>{{ row.group }}</td>
                  <td class="num"><b>{{ one(row.points) }}</b></td>
                  <td class="num">{{ row.tasks }}</td>
                  <td class="num" :style="{ color: row.penalty ? 'var(--red)' : 'var(--dim)' }">
                    {{ row.penalty ? "−" + row.penalty : "—" }}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-head">
          <div>
            <div class="card-title">E'lonlar tarixi</div>
            <div class="card-sub">Har bir havola doimiy ishlaydi</div>
          </div>
        </div>
        <div class="table-wrap">
          <table class="data">
            <thead>
              <tr><th>Reyting</th><th>Holat</th><th class="num">Ko'rgan</th><th>Sana</th><th class="num"></th></tr>
            </thead>
            <tbody>
              <tr v-for="item in list" :key="item.slug">
                <td>
                  <div style="font-weight:600">{{ item.title }}</div>
                  <div style="font-size:11px;color:var(--dim)">
                    {{ PERIOD_LABEL[item.period] || item.period }} · {{ item.group_name || "hamma guruh" }}
                  </div>
                </td>
                <td>
                  <span class="badge" :class="item.announced ? 'green' : 'amber'">
                    {{ item.announced ? "Guruhlarga yuborilgan" : "Faqat havola" }}
                  </span>
                </td>
                <td class="num">{{ num(item.views) }}</td>
                <td style="color:var(--dim)">{{ fmtDate(item.published_at) }}</td>
                <td class="num">
                  <button class="btn btn-sm" @click="copyText(api.publicUrl(item.slug))">
                    <Icon name="copy" :size="13" /> Havola
                  </button>
                </td>
              </tr>
              <tr v-if="list.length === 0">
                <td colspan="5" class="empty">Hali e'lon qilinmagan</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  </div>
</template>
