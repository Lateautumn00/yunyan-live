<script setup lang="ts">
/**
 * 作者：项目组 ｜ 修改时间：2026-11-27 ｜ 文件作用：S2 角色权限说明页（admin-console P0）
 * 只读展示超管（role=1）/运营（role=2）能力矩阵，口径与需求文档 §2 权限模型一致；
 * 本文为静态镜像，实现变更时须同步（若漂移以服务端 AdminRolesGuard 为准）。
 */
defineOptions({ name: 'AdminPermissions' });

interface CapabilityRow {
  capability: string;
  superAdmin: string;
  operator: string;
  note?: string;
}

const rows: CapabilityRow[] = [
  { capability: '查看列表 / 详情 / 统计 / 审计', superAdmin: '✓', operator: '✓' },
  {
    capability: '导出',
    superAdmin: '✓（含敏感字段）',
    operator: '✓（仅脱敏）',
    note: 'U11 用户导出、A6 审计导出仅超管'
  },
  {
    capability: '查看完整邮箱 / IP / UA',
    superAdmin: '✓（记 admin.view_sensitive）',
    operator: '✗（脱敏）'
  },
  { capability: '封禁 / 解封用户', superAdmin: '✓', operator: '✗', note: '原因必填（A5）' },
  { capability: '改角色', superAdmin: '✓', operator: '✗', note: '改后旧 token 立即失效' },
  { capability: '强制下线', superAdmin: '✓', operator: '✗', note: 'U6，二次确认+原因必填' },
  { capability: '删除直播间 / 录像 / 课件', superAdmin: '✓', operator: '✗', note: '删除原因必填' },
  { capability: '管理员增删改 / 改密 / 重置密码', superAdmin: '✓', operator: '✗' },
  { capability: '查看审计日志', superAdmin: '✓（IP 完整）', operator: '✓（IP 脱敏）' },
  { capability: '敏感操作二次确认', superAdmin: '✓（需原因）', operator: '✓（需原因）' }
];

const principles = [
  '两级角色：超管(1) / 运营(2)；RolesGuard fail-closed，缺 token / 非法角色 / 后端未配置一律拒绝',
  '鉴权为服务端裁决：运营即使构造请求也无法获取完整邮箱/IP（脱敏在出参层完成）',
  '所有写操作落审计日志（操作者、目标、IP、requestId、原因），封禁/删除/下线原因全站必填',
  '改角色、改密、重置密码、停用会吊销该管理员既有会话（token_version 机制）',
  '本页为静态镜像；实际权限以服务端 AdminRolesGuard 配置为准'
];
</script>

<template>
  <div class="admin-permissions">
    <el-card shadow="never">
      <template #header>
        <span>角色能力矩阵（S2）</span>
      </template>
      <el-table :data="rows" border stripe>
        <el-table-column prop="capability" label="能力" min-width="240" />
        <el-table-column prop="superAdmin" label="超管（1）" min-width="200" />
        <el-table-column prop="operator" label="运营（2）" min-width="160" />
        <el-table-column prop="note" label="备注" min-width="220" />
      </el-table>
    </el-card>

    <el-card shadow="never" style="margin-top: 16px">
      <template #header>
        <span>权限原则</span>
      </template>
      <ul class="principles">
        <li v-for="(p, i) in principles" :key="i">{{ p }}</li>
      </ul>
    </el-card>
  </div>
</template>

<style scoped>
.admin-permissions {
  padding: 16px;
}

.principles {
  margin: 0;
  padding-left: 20px;
  line-height: 2;
  color: #606266;
}
</style>
