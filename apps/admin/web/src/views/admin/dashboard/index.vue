<script setup lang="ts">
import { ref, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import {
  getDashboardStats,
  getOnlineOverview,
  type DashboardStats,
  type OnlineOverview
} from '@/api/admin';

defineOptions({ name: 'AdminDashboard' });

/**
 * 数据看板（批次 7c + admin-console P0 O1/O6 + W1 指标卡下钻）
 * 数据源：admin-service /admin/dashboard/stats、/admin/online/overview。
 * 口径：activeLiveRooms = status 2（直播中）且未软删；"今日" 以数据库本地日为准。
 * O1 双口径：sessionOnline = 活跃会话数（Redis，故障时 null→「暂不可用」）；
 *            classroomOnline = 直播中房间活跃观看人数（P0 近似）。O6 口径随接口下发展示。
 * W1 下钻：卡片点击带筛选跳转对应列表（目标页从 query 初始化）。
 */
const router = useRouter();
const loading = ref(false);
const stats = ref<DashboardStats>({
  totalUsers: 0,
  bannedUsers: 0,
  totalLiveRooms: 0,
  activeLiveRooms: 0,
  totalRecords: 0,
  todayNewUsers: 0,
  totalCoursewares: 0,
  todayNewRooms: 0
});
const online = ref<OnlineOverview | null>(null);

async function fetchStats() {
  loading.value = true;
  try {
    const [s, o] = await Promise.all([getDashboardStats(), getOnlineOverview()]);
    stats.value = s;
    online.value = o;
    syncSessionOnline();
  } catch (e: any) {
    ElMessage.error(e?.message || '加载统计数据失败');
  } finally {
    loading.value = false;
  }
}

function formatNum(n: number) {
  if (n >= 10000) return `${(n / 10000).toFixed(1)}万`;
  return n.toLocaleString();
}

/** O1：Redis 不可用 → null（渲染「暂不可用」分支） */
const sessionOnlineValue = ref<number | null>(null);
function syncSessionOnline() {
  sessionOnlineValue.value = online.value?.sessionOnline ?? null;
}

/** W1 指标卡下钻：带筛选跳转目标列表 */
function drilldown(
  target: '/admin/users/list' | '/admin/users/banned' | '/admin/live/list',
  query?: Record<string, string>
) {
  router.push({ path: target, query });
}

onMounted(fetchStats);
</script>

<template>
  <div v-loading="loading" class="admin-dashboard">
    <!-- W1 下钻：卡片点击跳转对应列表（目标页从 query 初始化筛选） -->
    <el-row :gutter="16">
      <el-col :span="6">
        <el-card shadow="hover" class="drill" @click="drilldown('/admin/users/list')">
          <el-statistic title="总用户数" :value="stats.totalUsers" :formatter="formatNum" />
        </el-card>
      </el-col>
      <el-col :span="6">
        <el-card
          shadow="hover"
          class="drill"
          @click="drilldown('/admin/users/list', { filter: 'today' })"
        >
          <el-statistic title="今日新增用户" :value="stats.todayNewUsers" :formatter="formatNum" />
        </el-card>
      </el-col>
      <el-col :span="6">
        <el-card shadow="hover" class="drill" @click="drilldown('/admin/users/banned')">
          <el-statistic title="已封禁用户" :value="stats.bannedUsers" :formatter="formatNum" />
        </el-card>
      </el-col>
      <el-col :span="6">
        <el-card shadow="hover" class="drill" @click="drilldown('/admin/live/list')">
          <el-statistic title="直播间总数" :value="stats.totalLiveRooms" :formatter="formatNum" />
        </el-card>
      </el-col>
    </el-row>

    <el-row :gutter="16" style="margin-top: 16px">
      <el-col :span="6">
        <el-card
          shadow="hover"
          class="drill"
          @click="drilldown('/admin/live/list', { status: '2' })"
        >
          <el-statistic title="进行中直播" :value="stats.activeLiveRooms" :formatter="formatNum" />
        </el-card>
      </el-col>
      <el-col :span="6">
        <el-card
          shadow="hover"
          class="drill"
          @click="drilldown('/admin/live/list', { filter: 'today' })"
        >
          <el-statistic
            title="今日新建直播间"
            :value="stats.todayNewRooms"
            :formatter="formatNum"
          />
        </el-card>
      </el-col>
      <el-col :span="6">
        <el-card
          shadow="hover"
          class="drill"
          @click="drilldown('/admin/live/list', { tab: 'recordings' })"
        >
          <el-statistic title="录像总数" :value="stats.totalRecords" :formatter="formatNum" />
        </el-card>
      </el-col>
      <el-col :span="6">
        <el-card
          shadow="hover"
          class="drill"
          @click="drilldown('/admin/live/list', { tab: 'coursewares' })"
        >
          <el-statistic title="课件总数" :value="stats.totalCoursewares" :formatter="formatNum" />
        </el-card>
      </el-col>
    </el-row>

    <!-- O1 双口径在线卡片 -->
    <el-row :gutter="16" style="margin-top: 16px">
      <el-col :span="12">
        <el-card shadow="hover">
          <template #header>
            <div class="online-header">
              <span>在线 - 活跃会话</span>
              <el-tag size="small" :type="online?.degraded ? 'danger' : 'info'">
                {{ online?.degraded ? '服务不可用' : '口径说明' }}
              </el-tag>
            </div>
          </template>
          <template v-if="sessionOnlineValue !== null">
            <el-statistic
              title="活跃会话数（近似在线）"
              :value="sessionOnlineValue"
              :formatter="formatNum"
            />
          </template>
          <div v-else class="unavailable">活跃会话数（近似在线）：暂不可用</div>
          <div class="basis">{{ online?.basis.sessionOnline }}</div>
        </el-card>
      </el-col>
      <el-col :span="12">
        <el-card shadow="hover">
          <template #header>
            <div class="online-header">
              <span>在线 - 课堂内</span>
              <el-tag size="small" type="info">口径说明</el-tag>
            </div>
          </template>
          <el-statistic title="直播中房间活跃观看人数" :value="online?.classroomOnline ?? 0" />
          <div class="basis">{{ online?.basis.classroomOnline }}</div>
        </el-card>
      </el-col>
    </el-row>

    <!-- O6 口径说明 -->
    <el-alert
      v-if="online"
      type="info"
      :closable="false"
      show-icon
      title="在线口径说明（O6）"
      :description="`${online.basis.sessionOnline}；${online.basis.classroomOnline}；${online.basis.refresh}。P0 为近似口径，精确在线待 P1 心跳采集（O8）上线。`"
      style="margin-top: 16px"
    />
  </div>
</template>

<style scoped>
.admin-dashboard {
  padding: 16px;
}

.el-statistic {
  padding: 12px 0;
}

.online-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.basis {
  margin-top: 8px;
  font-size: 12px;
  color: #909399;
  line-height: 1.5;
}

.unavailable {
  padding: 24px 0;
  color: #e6a23c;
  font-size: 14px;
}

/* W1 下钻卡片：可点击提示 */
.drill {
  cursor: pointer;
}

.drill:hover {
  border-color: var(--el-color-primary);
}
</style>
