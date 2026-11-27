import { $t } from '@/plugins/i18n';

/** 数据看板模块 */
export default {
  path: '/admin/dashboard',
  name: 'AdminDashboard',
  redirect: '/admin/dashboard/overview',
  meta: {
    icon: 'ri:bar-chart-2-line',
    title: $t('menus.adminDashboard'),
    showLink: true,
    rank: 1
  },
  children: [
    {
      path: '/admin/dashboard/overview',
      name: 'AdminDashboardOverview',
      component: () => import('@/views/admin/dashboard/index.vue'),
      meta: {
        title: $t('menus.adminDashboard'),
        showLink: true
      }
    },
    {
      path: '/admin/dashboard/permissions',
      name: 'AdminPermissions',
      component: () => import('@/views/admin/permissions/index.vue'),
      meta: {
        title: $t('menus.adminPermissions'),
        showLink: true
      }
    },
    {
      path: '/admin/dashboard/notifications',
      name: 'AdminNotifications',
      component: () => import('@/views/admin/notifications/index.vue'),
      meta: {
        title: $t('menus.adminNotifications'),
        showLink: true
      }
    }
  ]
} satisfies RouteConfigsTable;
