/**
 * 作者：项目组 ｜ 修改时间：2026-11-27 ｜ 文件作用：用户管理模块路由
 * （列表/已封禁/详情三路由；详情不进侧边栏）。
 */
import { $t } from '@/plugins/i18n';

/** 用户管理模块（封禁 + 角色复核） */
export default {
  path: '/admin/users',
  name: 'AdminUserMgmt',
  redirect: '/admin/users/list',
  meta: {
    icon: 'ri:user-3-line',
    title: $t('menus.adminUserMgmt'),
    showLink: true,
    rank: 2
  },
  children: [
    {
      path: '/admin/users/list',
      name: 'AdminUserList',
      component: () => import('@/views/admin/users/index.vue'),
      meta: {
        title: $t('menus.adminUserList'),
        showLink: true
      }
    },
    {
      path: '/admin/users/banned',
      name: 'AdminUserBanned',
      component: () => import('@/views/admin/users/banned.vue'),
      meta: {
        title: $t('menus.adminUserBanned'),
        showLink: true
      }
    },
    {
      path: '/admin/users/detail/:id',
      name: 'AdminUserDetail',
      component: () => import('@/views/admin/users/detail.vue'),
      meta: {
        title: $t('menus.adminUserDetail'),
        // 详情页从列表进入，不进侧边栏菜单
        showLink: false
      }
    }
  ]
} satisfies RouteConfigsTable;
