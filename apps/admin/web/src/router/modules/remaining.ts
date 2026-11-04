import { $t } from '@/plugins/i18n';
const Layout = () => import('@/layout/index.vue');

export default [
  {
    path: '/login',
    name: 'Login',
    component: () => import('@/views/login/index.vue'),
    meta: {
      title: $t('menus.pureLogin'),
      showLink: false
    }
  },
  {
    path: '/error/403',
    name: 'Error403',
    component: () => import('@/views/error/403.vue'),
    meta: {
      title: $t('menus.pureForbidden'),
      showLink: false
    }
  },
  {
    path: '/account',
    component: Layout,
    redirect: '/account/settings',
    meta: {
      title: $t('menus.pureAccount'),
      showLink: false
    },
    children: [
      {
        path: '/account/settings',
        name: 'AccountSettings',
        component: () => import('@/views/account/index.vue'),
        meta: {
          title: $t('menus.pureAccount'),
          showLink: false
        }
      }
    ]
  },
  {
    path: '/redirect',
    component: Layout,
    meta: {
      title: $t('status.pureLoad'),
      showLink: false
    },
    children: [
      {
        path: '/redirect/:path(.*)',
        name: 'Redirect',
        component: () => import('@/layout/redirect.vue')
      }
    ]
  }
] satisfies Array<RouteConfigsTable>;
