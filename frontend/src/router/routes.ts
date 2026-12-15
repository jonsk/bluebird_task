import type { RouteRecordRaw } from 'vue-router'
import type { RoleCode } from '@/utils/constants'

declare module 'vue-router' {
  interface RouteMeta {
    title?: string
    requiresAuth?: boolean
    roles?: RoleCode[]
    /** 左栏分组单一来源：'task' | 'note'（缺省按任务处理） */
    module?: 'task' | 'note'
    /** note 列表 scope（4 值集合的子集；NoteListView/useNoteList 唯一输入） */
    scope?: 'mine' | 'subordinate' | 'visible' | 'all'
    /** note 周期：DAY=工作日志（缺省）；WEEK=每周工作记录（同一套页面组件，靠 meta 分流） */
    period?: 'DAY' | 'WEEK'
    /** 该页固定浅色（登录 / 回调），不跟随用户主题；与 theme-init.js 的 AUTH_PATHS 保持一致 */
    forceLight?: boolean
  }
}

const DefaultLayout = () => import('@/layouts/DefaultLayout.vue')
const AdminLayout = () => import('@/layouts/AdminLayout.vue')
const TaskView = () => import('@/views/task/TaskView.vue')

/** 声明式路由（03 §4.3）。五大任务视图统一 TaskView，按 route.name 经 ROUTE_SCOPE_MAP 取 scope。 */
export const routes: RouteRecordRaw[] = [
  {
    path: '/login',
    name: 'login',
    component: () => import('@/views/auth/LoginView.vue'),
    meta: { title: '登录', requiresAuth: false, forceLight: true },
  },
  {
    path: '/oauth/success',
    name: 'oidcSuccess',
    component: () => import('@/views/auth/OidcSuccessView.vue'),
    meta: { title: '登录中', requiresAuth: false, forceLight: true },
  },
  {
    path: '/',
    component: DefaultLayout,
    redirect: '/index',
    meta: { requiresAuth: true },
    children: [
      { path: 'index', name: 'index', component: TaskView, meta: { title: '我的一天' } },
      { path: 'myJoin', name: 'myJoin', component: TaskView, meta: { title: '我@Ta的任务' } },
      { path: 'myDo', name: 'myDo', component: TaskView, meta: { title: '分配给我的任务' } },
      { path: 'myCollect', name: 'myCollect', component: TaskView, meta: { title: '我的收藏' } },
      { path: 'allTask', name: 'allTask', component: TaskView, meta: { title: '全部任务' } },
      {
        path: 'calendar',
        name: 'calendar',
        component: () => import('@/views/task/CalendarView.vue'),
        meta: { title: '日历' },
      },
      /** 回收站（左栏底部垃圾桶入口，任务 + 工作日志统一）：只看自己删的，彻底删除仅 ADMIN。 */
      {
        path: 'recycle',
        name: 'recycle',
        component: () => import('@/views/recycle/RecycleView.vue'),
        meta: { title: '回收站' },
      },
      {
        path: 'weekly-reports',
        name: 'WeeklyReport',
        component: () => import('@/views/weekly/WeeklyReportView.vue'),
        meta: { module: 'note', title: 'AI周工作总结', requiresAuth: true },
      },
      /**
       * 工作日志（note）。**声明顺序是硬约束**：静态段必须排在 `notes/:id(\d+)` 之前，
       * 否则 `/notes/calendar` 会被 `:id` 吞（`\d+` 只能挡住字母段，不能作为依赖）。
       */
      {
        path: 'notes',
        name: 'NoteHome',
        component: () => import('@/views/note/NoteHomeView.vue'),
        meta: { module: 'note', scope: 'mine', title: '每日工作记录', requiresAuth: true },
      },
      {
        path: 'notes/subordinate',
        name: 'NoteSubordinate',
        component: () => import('@/views/note/NoteSubordinateView.vue'),
        meta: { module: 'note', scope: 'subordinate', title: '员工日志', requiresAuth: true },
      },
      {
        path: 'notes/calendar',
        name: 'NoteCalendar',
        component: () => import('@/views/note/NoteCalendarView.vue'),
        meta: { module: 'note', title: '日志日历', requiresAuth: true },
      },
      {
        path: 'notes/:id(\\d+)',
        name: 'NoteDetail',
        component: () => import('@/views/note/NoteDetailView.vue'),
        meta: { module: 'note', title: '日志详情', requiresAuth: true },
      },
      /**
       * 每周工作记录：和工作日志同一套页面组件，靠 `meta.period` 分流（一周一条）。
       * 与 AI 生成的「AI周工作总结」(`weekly-reports`) 是两件互不相干的事。
       */
      {
        path: 'weekly-notes',
        name: 'WeeklyNoteHome',
        component: () => import('@/views/note/WeeklyNoteView.vue'),
        meta: {
          module: 'note',
          scope: 'mine',
          period: 'WEEK',
          title: '每周工作记录',
          requiresAuth: true,
        },
      },
      {
        path: 'weekly-notes/subordinate',
        name: 'WeeklyNoteSubordinate',
        component: () => import('@/views/note/NoteSubordinateView.vue'),
        meta: {
          module: 'note',
          scope: 'subordinate',
          period: 'WEEK',
          title: '员工周记录',
          requiresAuth: true,
        },
      },
      /**
       * 自由笔记：独立模块（不复用 note 表），无周期、仅自己可见。
       *
       * 地址形态与 `/weekly-notes` 对齐：层级走**路径段**而不是 query。
       *   /notebooks                          → 落到第一本、第一条
       *   /notebooks/381942931820544          → 指定笔记本
       *   /notebooks/381942931820544/381943011020800 → 笔记本 + 笔记
       * 两个段都用 `\d+` 限定（雪花 ID 全是数字），因此不会和任何静态段冲突。
       */
      {
        path: 'notebooks/:bookId(\\d+)?/:pageId(\\d+)?',
        name: 'Notebook',
        component: () => import('@/views/notebook/NotebookView.vue'),
        meta: { module: 'note', title: '笔记', requiresAuth: true },
      },
    ],
  },
  /**
   * 后台（独立布局，2026-10-18 用户拍板）：不带任务左栏，左侧固定导航。
   * 可见范围按角色收窄：概览=三者皆可，用户与机构=ADMIN/USER_MANAGER，
   * Casdoor 与常规设置=仅 ADMIN，日志=ADMIN/AUDITOR。
   */
  {
    path: '/admin',
    component: AdminLayout,
    meta: { requiresAuth: true, roles: ['ADMIN', 'AUDITOR', 'USER_MANAGER'] },
    children: [
      {
        path: '',
        name: 'adminOverview',
        component: () => import('@/views/admin/AdminOverview.vue'),
        meta: { title: '概览' },
      },
      {
        path: 'users',
        name: 'adminUsers',
        component: () => import('@/views/admin/OrgManage.vue'),
        meta: { title: '用户与机构', roles: ['ADMIN', 'USER_MANAGER'] },
      },
      {
        path: 'casdoor',
        name: 'adminCasdoor',
        component: () => import('@/views/admin/CasdoorConfig.vue'),
        meta: { title: 'Casdoor 对接', roles: ['ADMIN'] },
      },
      {
        path: 'ai',
        name: 'adminAi',
        component: () => import('@/views/admin/AiConfig.vue'),
        meta: { title: 'AI 配置', roles: ['ADMIN'] },
      },
      {
        path: 'notes',
        name: 'adminNotes',
        component: () => import('@/views/note/NoteAllView.vue'),
        meta: { module: 'note', scope: 'all', title: '全部日志', roles: ['ADMIN'] },
      },
      {
        path: 'logs',
        name: 'adminLogs',
        component: () => import('@/views/admin/AdminLogs.vue'),
        meta: { title: '日志', roles: ['ADMIN', 'AUDITOR'] },
      },
      {
        path: 'settings',
        name: 'adminSettings',
        component: () => import('@/views/admin/AdminSettings.vue'),
        meta: { title: '常规设置', roles: ['ADMIN'] },
      },
    ],
  },
  /* 旧路径兼容：/admin/org → /admin/users，/admin/audit → /admin/logs */
  { path: '/admin/org', redirect: '/admin/users' },
  { path: '/admin/audit', redirect: '/admin/logs' },
  {
    path: '/403',
    name: 'forbidden',
    component: () => import('@/views/error/ForbiddenView.vue'),
    meta: { title: '无权限', requiresAuth: false },
  },
  {
    path: '/:pathMatch(.*)*',
    name: 'notFound',
    component: () => import('@/views/error/NotFoundView.vue'),
    meta: { title: '页面不存在', requiresAuth: false },
  },
]
