<script setup>
import { onMounted, ref } from "vue";
import { useRoute } from "vue-router";
import Icon from "../components/Icon.vue";
import LoadingBlock from "../components/LoadingBlock.vue";
import api from "../api.js";
import { PERIOD_LABEL, fmtDate, initials, num, one } from "../ui.js";

const route = useRoute();
const data = ref(null);
const error = ref("");

onMounted(async () => {
  try {
    data.value = await api.publicRating(route.params.slug || "preview");
  } catch (err) {
    error.value = err.message;
  }
});

const top = () => (data.value ? data.value.rows.slice(0, 3) : []);
const rest = () => (data.value ? data.value.rows.slice(3) : []);
const podiumOrder = (index) => [1, 0, 2].map((slot) => top()[slot]);
</script>

<template>
  <div class="public">
    <div class="public-top">
      <div class="brand-mark"><Icon name="trophy" /></div>
      <div>
        <div class="brand-name">Ascend Academy</div>
        <div class="brand-sub">Reyting</div>
      </div>
      <div style="margin-left:auto">
        <router-link class="btn btn-sm" :to="{ name: 'dashboard' }">Panel</router-link>
      </div>
    </div>

    <div class="public-wrap">
      <LoadingBlock v-if="!data && !error" />
      <div v-else-if="error" class="card">
        <div class="card-body empty"><b>Reyting topilmadi</b>{{ error }}</div>
      </div>
      <template v-else>
        <div class="public-hero">
          <div class="public-kicker">
            {{ PERIOD_LABEL[data.period] || "Reyting" }}{{ data.group_name ? " · " + data.group_name : "" }}
          </div>
          <h1 class="public-title">{{ data.title }}</h1>
          <div class="public-sub">{{ fmtDate(data.published_at) }} · {{ num(data.rows.length) }} o'quvchi</div>
        </div>

        <div class="podium">
          <div
            v-for="(row, index) in podiumOrder()"
            :key="index"
            class="podium-card"
            :class="['gold', 'silver', 'bronze'][(row?.place || index + 1) - 1] || 'gold'"
          >
            <template v-if="row">
              <div class="podium-rank">{{ row.place }}-o'rin</div>
              <div class="podium-avatar">{{ initials(row.name) }}</div>
              <div class="podium-name">{{ row.name }}</div>
              <div class="podium-group">{{ row.group }}</div>
              <div class="podium-points">{{ one(row.points) }}<small>ball</small></div>
            </template>
          </div>
        </div>

        <div class="card">
          <div class="table-wrap">
            <table class="data">
              <thead>
                <tr><th>#</th><th>O'quvchi</th><th>Guruh</th><th class="num">Vazifa</th><th class="num">Ball</th></tr>
              </thead>
              <tbody>
                <tr v-for="row in rest()" :key="row.place">
                  <td><span class="place-chip">{{ row.place }}</span></td>
                  <td>
                    <div class="cell-person">
                      <div class="avatar">{{ initials(row.name) }}</div>
                      <div class="name">{{ row.name }}</div>
                    </div>
                  </td>
                  <td style="color:var(--muted)">{{ row.group }}</td>
                  <td class="num">{{ row.tasks }}</td>
                  <td class="num"><b>{{ one(row.points) }}</b></td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <div class="public-foot">Reyting har yakshanba yangilanadi.<br />Ascend Academy · Telegram bot</div>
      </template>
    </div>
  </div>
</template>
