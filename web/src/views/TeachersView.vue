<script setup>
import { onMounted, ref } from "vue";
import Icon from "../components/Icon.vue";
import LoadingBlock from "../components/LoadingBlock.vue";
import api from "../api.js";
import { copyText, initials, num, toast } from "../ui.js";

const teachers = ref([]);
const loading = ref(true);
const creating = ref(false);
const invite = ref(null);

onMounted(async () => {
  try {
    teachers.value = await api.teachers();
  } catch (error) {
    toast(error.message, "error");
  } finally {
    loading.value = false;
  }
});

async function createInvite() {
  creating.value = true;
  invite.value = null;
  try {
    invite.value = await api.createTeacherInvite();
    toast("Taklif havolasi yaratildi");
  } catch (error) {
    toast(error.message, "error");
  } finally {
    creating.value = false;
  }
}
</script>

<template>
  <LoadingBlock v-if="loading" />
  <div v-else>
    <div class="grid grid-3">
      <div v-for="teacher in teachers" :key="teacher.id" class="card">
        <div class="card-head">
          <div class="avatar" style="width:40px;height:40px;border-radius:12px">{{ initials(teacher.name) }}</div>
          <div>
            <div class="card-title">{{ teacher.name }}</div>
            <div class="card-sub">@{{ teacher.username }} · {{ teacher.last }}</div>
          </div>
          <div class="right"><span class="badge green">faol</span></div>
        </div>
        <div class="card-body">
          <div class="grid grid-3" style="gap:8px">
            <div>
              <div style="font-size:10px;color:var(--dim)">GURUH</div>
              <div style="font-size:18px;font-weight:700;font-family:var(--display)">{{ teacher.groups }}</div>
            </div>
            <div>
              <div style="font-size:10px;color:var(--dim)">O'QUVCHI</div>
              <div style="font-size:18px;font-weight:700;font-family:var(--display)">{{ num(teacher.students) }}</div>
            </div>
            <div>
              <div style="font-size:10px;color:var(--dim)">VAZIFA</div>
              <div style="font-size:18px;font-weight:700;font-family:var(--display)">{{ teacher.tasks }}</div>
            </div>
          </div>
          <div style="display:flex;gap:6px;margin-top:14px">
            <button class="btn btn-sm"><Icon name="chat" :size="13" /> Yozish</button>
            <button class="btn btn-sm btn-ghost"><Icon name="user" :size="13" /> Profil</button>
          </div>
        </div>
      </div>
    </div>

    <div class="card mt-16">
      <div class="card-head">
        <div>
          <div class="card-title">Ustoz taklif qilish</div>
          <div class="card-sub">Havola 2 kun amal qiladi va bir martalik</div>
        </div>
        <div class="right">
          <button class="btn btn-primary btn-sm" :disabled="creating" @click="createInvite">
            <Icon name="plus" /> {{ creating ? "Yaratilmoqda..." : "Havola yaratish" }}
          </button>
        </div>
      </div>
      <div class="card-body">
        <div class="note">
          <Icon name="link" />
          <div>
            Havolani ustozga yuboring. U botga kirsa, ustoz roli saqlanadi va faqat o'zi qo'shilgan
            guruhlarda vazifa bera oladi.
          </div>
        </div>
        <div v-if="invite">
          <div class="note green">
            <Icon name="check" />
            <div>
              Havola yaratildi ({{ invite.days }} kun, bir martalik):<br />
              <a :href="invite.link" style="color:var(--green);word-break:break-all">{{ invite.link }}</a>
            </div>
          </div>
          <button class="btn btn-sm" style="margin-top:8px" @click="copyText(invite.link)">
            <Icon name="copy" :size="13" /> Havolani nusxalash
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
