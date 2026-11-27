/**
 * 作者：项目组 ｜ 修改时间：2026-11-27 ｜ 文件作用：直播间管理模块路由
 * （列表 + 课堂详情页签页；详情不进侧边栏）。
 */
import { $t } from '@/plugins/i18n';

/** 直播间全局管理模块 */
export default {
  path: '/admin/live',
  name: 'AdminLiveMgmt',
  redirect: '/admin/live/list',
  meta: {
    icon: 'ri:live-line',
    title: $t('menus.adminLiveMgmt'),
    showLink: true,
    rank: 3
  },
  children: [
    {
      path: '/admin/live/list',
      name: 'AdminLiveList',
      component: () => import('@/views/admin/live/index.vue'),
      meta: {
        title: $t('menus.adminLiveList'),
        showLink: true
      }
    },
    {
      path: '/admin/live/detail/:id',
      name: 'AdminLiveDetail',
      component: () => import('@/views/admin/live/detail.vue'),
      meta: {
        title: $t('menus.adminLiveDetail'),
        // 详情页从列表进入，不进侧边栏菜单
        showLink: false
      }
    }
  ]
} satisfies RouteConfigsTable;
