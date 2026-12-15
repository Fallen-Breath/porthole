import { createRouter, createWebHistory } from 'vue-router'
import WorkspaceView from '../WorkspaceView.vue'

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes: [{ path: '/', component: WorkspaceView }],
})

export default router
