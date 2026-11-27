<script setup lang="ts">
/**
 * 作者：项目组 ｜ 修改时间：2026-11-27 ｜ 文件作用：U2 用户详情聚合页（admin-console P1a-2）。
 * 需求 §4.2 详情布局：基础信息 → 账号状态 → 会话与在线 → 名下房间 → 观看/签到汇总。
 * sessionOnline / classroomOnline 的 null 语义（服务不可用）展示为「暂不可用」，不得当离线。
 */
import { ref, computed, onMounted } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import {
  getUserDetail,
  getUserSummary,
  triggerResetEmail,
  type UserItem,
  type UserSummary
} from '@/api/admin';
import { useUserStoreHook } from '@/store/modules/user';

defineOptions({ name: 'AdminUserDetail' });

const route = useRoute();
const router = useRouter();
const userStore = useUserStoreHook();
/** U7 仅超管（role 1）可触发重置邮件 */
const isSuperAdmin = computed(() => userStore.roles.includes('admin'));
const userId = computed(() => String(route.params.id ?? ''));

const loading = ref(false);
const user = ref<UserItem | null>(null);
const summary = ref<UserSummary | null>(null);

const roleLabel = (role: number) => (role === 1 ? '教师' : '学生');

/** 在线标签语义：null = 服务不可用 → 「暂不可用」而非「离线」 */
const sessionText = computed(() => {
  const v = summary.value?.sessionOnline;
  if (v === null || v === undefined) return '暂不可用';
  return v ? '在线' : '离线';
});
const sessionType = computed(() => {
  const v = summary.value?.sessionOnline;
  if (v === null || v === undefined) return 'warning';
  return v ? 'success' : 'info';
});

/** 观看时长展示：秒 → 「X 小时 Y 分」 */
const watchDurationText = computed(() => {
  const s = summary.value?.watchSeconds ?? 0;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return `${h} 小时 ${m} 分`;
  if (m > 0) return `${m} 分`;
  return `${s} 秒`;
});

async function fetchData() {
  loading.value = true;
  try {
    const [detail, sum] = await Promise.all([
      getUserDetail(userId.value),
      getUserSummary(userId.value)
    ]);
    user.value = detail;
    summary.value = sum;
  } catch (e: any) {
    ElMessage.error(e?.message || '加载用户详情失败');
  } finally {
    loading.value = false;
  }
}

/**
 * U7 触发密码重置邮件（P1a-8，role 1）：二次确认（§5.2.3）；
 * 邮箱未注册后端也返回成功（不泄露存在性），提示按「已触发」措辞。
 */
async function handleTriggerResetEmail() {
  try {
    await ElMessageBox.confirm('将向该用户邮箱发送密码重置验证码邮件，确认触发？', '触发重置邮件', {
      confirmButtonText: '确认发送',
      cancelButtonText: '取消',
      type: 'warning'
    });
  } catch {
    return; // 用户取消
  }
  try {
    await triggerResetEmail(userId.value);
    ElMessage.success('已触发重置邮件（用户可凭邮箱验证码自助重置）');
  } catch (e: any) {
    ElMessage.error(e?.message || '邮件服务暂不可用，未触发');
  }
}

/** 跳转名下房间（直播列表，按该用户过滤由列表页承接） */
function gotoRooms() {
  router.push('/admin/live/rooms');
}

function goBack() {
  router.push('/admin/users/list');
}

onMounted(() => {
  if (!userId.value) {
    ElMessage.error('缺少用户 ID');
    router.push('/admin/users/list');
    return;
  }
  fetchData();
});
</script>

<template>
  <div v-loading="loading" class="admin-user-detail">
    <div class="detail-header">
      <el-button @click="goBack">返回列表</el-button>
      <span class="detail-title">用户详情</span>
      <el-button type="primary" @click="fetchData">刷新</el-button>
      <!-- U7 触发密码重置邮件（仅超管，二次确认） -->
      <el-button v-if="isSuperAdmin" type="warning" @click="handleTriggerResetEmail">
        触发重置邮件
      </el-button>
    </div>

    <template v-if="user">
      <!-- 基础信息 -->
      <el-descriptions title="基础信息" :column="2" border class="detail-section">
        <el-descriptions-item label="ID">
          <span class="mono">{{ user.id }}</span>
        </el-descriptions-item>
        <el-descriptions-item label="用户名">{{ user.username }}</el-descriptions-item>
        <el-descriptions-item label="邮箱">{{ user.email }}</el-descriptions-item>
        <el-descriptions-item label="角色">
          <el-tag :type="user.role === 1 ? 'warning' : 'info'">
            {{ roleLabel(user.role) }}
          </el-tag>
        </el-descriptions-item>
        <el-descriptions-item label="注册时间">{{ user.createdAt }}</el-descriptions-item>
      </el-descriptions>

      <!-- 账号状态 -->
      <el-descriptions title="账号状态" :column="2" border class="detail-section">
        <el-descriptions-item label="状态">
          <el-tag :type="user.status === 'banned' ? 'danger' : 'success'">
            {{ user.status === 'banned' ? '已封禁' : '正常' }}
          </el-tag>
        </el-descriptions-item>
        <el-descriptions-item label="封禁时间">
          {{ user.bannedAt || '—' }}
        </el-descriptions-item>
        <el-descriptions-item label="封禁操作者">
          {{ user.bannedBy || '—' }}
        </el-descriptions-item>
      </el-descriptions>

      <!-- 会话与在线 -->
      <el-descriptions title="会话与在线" :column="2" border class="detail-section">
        <el-descriptions-item label="会话在线">
          <el-tag :type="sessionType">{{ sessionText }}</el-tag>
        </el-descriptions-item>
        <el-descriptions-item label="课堂在线">
          <el-tag v-if="summary?.classroomOnline === true" type="success"> 在线 </el-tag>
          <el-tag v-else-if="summary?.classroomOnline === false" type="info"> 离线 </el-tag>
          <el-tag v-else type="warning"> 暂不可用 </el-tag>
        </el-descriptions-item>
      </el-descriptions>

      <!-- 名下房间 -->
      <el-descriptions title="名下房间" :column="2" border class="detail-section">
        <el-descriptions-item label="房间数">
          {{ summary?.roomCount ?? '—' }}
        </el-descriptions-item>
        <el-descriptions-item label="操作">
          <el-button size="small" type="primary" link @click="gotoRooms">
            查看直播间列表
          </el-button>
        </el-descriptions-item>
      </el-descriptions>

      <!-- 观看 / 签到汇总 -->
      <el-descriptions title="观看 / 签到汇总" :column="2" border class="detail-section">
        <el-descriptions-item label="观看场次">
          {{ summary?.watchSessions ?? '—' }}
        </el-descriptions-item>
        <el-descriptions-item label="累计观看时长">
          {{ summary ? watchDurationText : '—' }}
        </el-descriptions-item>
        <el-descriptions-item label="签到次数">
          {{ summary?.checkinCount ?? '—' }}
        </el-descriptions-item>
        <el-descriptions-item label="补签次数">
          {{ summary?.checkinMakeupCount ?? '—' }}
        </el-descriptions-item>
      </el-descriptions>
    </template>
  </div>
</template>

<style scoped>
.admin-user-detail {
  padding: 16px;
}

.detail-header {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 16px;
}

.detail-title {
  font-size: 16px;
  font-weight: 600;
}

.detail-section {
  margin-bottom: 16px;
}

.mono {
  font-family: monospace;
  font-size: 13px;
}
</style>
