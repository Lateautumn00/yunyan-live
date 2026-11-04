import { $t } from '@/plugins/i18n';

export default {
  path: '/admin/admins',
  name: 'AdminAdminsMgmt',
  redirect: '/admin/admins/list',
  meta: {
    icon: 'ri:admin-line',
    title: $t('menus.adminAdminsMgmt'),
    showLink: true,
    rank: 5,
    roles: ['admin']
  },
  children: [
    {
      path: '/admin/admins/list',
      name: 'AdminAdminsList',
      component: () => import('@/views/admin/admins/index.vue'),
      meta: {
        title: $t('menus.adminAdminsList'),
        showLink: true,
        roles: ['admin']
      }
    }
  ]
} satisfies RouteConfigsTable;
