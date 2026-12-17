import { createRouter, createWebHashHistory } from "vue-router";
import { state, isAdmin } from "./store.js";

import Login from "./views/LoginView.vue";
import Dashboard from "./views/DashboardView.vue";
import Rating from "./views/RatingView.vue";
import Groups from "./views/GroupsView.vue";
import Messages from "./views/MessagesView.vue";
import Tasks from "./views/TasksView.vue";
import Ai from "./views/AiView.vue";
import Students from "./views/StudentsView.vue";
import Teachers from "./views/TeachersView.vue";
import Issues from "./views/IssuesView.vue";
import Settings from "./views/SettingsView.vue";
import PublicRating from "./views/PublicRatingView.vue";

const routes = [
  { path: "/", redirect: "/dashboard" },
  { path: "/login", name: "login", component: Login, meta: { public: true } },
  {
    path: "/r/:slug",
    name: "public",
    component: PublicRating,
    meta: { public: true },
  },
  { path: "/dashboard", name: "dashboard", component: Dashboard },
  { path: "/rating", name: "rating", component: Rating },
  { path: "/groups", name: "groups", component: Groups },
  { path: "/messages", name: "messages", component: Messages },
  { path: "/tasks", name: "tasks", component: Tasks },
  { path: "/ai", name: "ai", component: Ai },
  { path: "/students", name: "students", component: Students },
  { path: "/teachers", name: "teachers", component: Teachers, meta: { admin: true } },
  { path: "/issues", name: "issues", component: Issues, meta: { admin: true } },
  { path: "/settings", name: "settings", component: Settings },
  { path: "/:pathMatch(.*)*", redirect: "/dashboard" },
];

const router = createRouter({
  history: createWebHashHistory(),
  routes,
  scrollBehavior: () => ({ top: 0 }),
});

router.beforeEach((to) => {
  if (to.meta.public) return true;
  if (!state.user) return { name: "login" };
  if (to.meta.admin && !isAdmin()) return { name: "dashboard" };
  return true;
});

export default router;
