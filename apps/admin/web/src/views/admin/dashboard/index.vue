<script setup lang="ts">
import { ref, onMounted, onBeforeUnmount, nextTick, watch } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import {
  getDashboardStats,
  getOnlineOverview,
  getRoomTrend,
  getAttendanceOverview,
  listRoomOnline,
  type DashboardStats,
  type OnlineOverview,
  type RoomTrend,
  type AttendanceOverview,
  type RoomOnline
} from '@/api/admin';
import RegistrationTrend from '@/components/RegistrationTrend/index.vue';
import echarts from '@/plugins/echarts';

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

// ---------- W4 课堂趋势（P1a-7） ----------
const trendLoading = ref(false);
const trendGranularity = ref<'day' | 'week'>('day');
const trendDays = ref<7 | 30>(7);
const trendRef = ref<HTMLDivElement | null>(null);
let trendChart: ReturnType<typeof echarts.init> | null = null;

async function fetchTrend() {
  trendLoading.value = true;
  try {
    const to = Date.now();
    const from = to - trendDays.value * 24 * 60 * 60 * 1000;
    const res: RoomTrend = await getRoomTrend({
      from,
      to,
      granularity: trendGranularity.value
    });
    await nextTick();
    renderTrend(res);
  } catch (e: any) {
    ElMessage.error(e?.message || '加载课堂趋势失败');
  } finally {
    trendLoading.value = false;
  }
}

function renderTrend(res: RoomTrend) {
  if (!trendChart) return;
  const points = res.points;
  trendChart.setOption({
    tooltip: { trigger: 'axis' },
    legend: { data: ['开播数', '平均时长(分钟)', '平均在线'] },
    grid: { left: 48, right: 48, top: 36, bottom: 32 },
    xAxis: { type: 'category', data: points.map(p => p.bucket) },
    yAxis: [
      { type: 'value', name: '开播/时长', minInterval: 1 },
      { type: 'value', name: '在线' }
    ],
    series: [
      { name: '开播数', type: 'bar', data: points.map(p => p.startedRooms) },
      {
        name: '平均时长(分钟)',
        type: 'line',
        smooth: true,
        // null 桶断线（不画 0 假数据）
        data: points.map(p => p.avgDurationMinutes)
      },
      {
        name: '平均在线',
        type: 'line',
        smooth: true,
        yAxisIndex: 1,
        data: points.map(p => Number(p.avgOnline.toFixed(2)))
      }
    ]
  });
}

function handleTrendResize() {
  trendChart?.resize();
}

watch([trendGranularity, trendDays], () => void fetchTrend());

// ---------- W5 出勤概览（P1a-7） ----------
const attLoading = ref(false);
const attDays = ref<7 | 30>(7);
const attendance = ref<AttendanceOverview | null>(null);

watch(attDays, () => void fetchAttendance());

async function fetchAttendance() {
  attLoading.value = true;
  try {
    const to = Date.now();
    attendance.value = await getAttendanceOverview({
      from: to - attDays.value * 24 * 60 * 60 * 1000,
      to
    });
  } catch (e: any) {
    ElMessage.error(e?.message || '加载出勤概览失败');
  } finally {
    attLoading.value = false;
  }
}

// ---------- O4 房间在线明细（P1a-10） ----------
const onlineDetailLoading = ref(false);
const roomOnline = ref<RoomOnline[]>([]);
const onlineDetailTotal = ref(0);
const onlineDetailPage = ref(1);
const onlineDetailKeyword = ref('');

async function fetchRoomOnline() {
  onlineDetailLoading.value = true;
  try {
    const res = await listRoomOnline({
      page: onlineDetailPage.value,
      pageSize: 10,
      keyword: onlineDetailKeyword.value.trim() || undefined
    });
    roomOnline.value = res.items ?? [];
    onlineDetailTotal.value = res.total ?? 0;
  } catch (e: any) {
    ElMessage.error(e?.message || '加载房间在线明细失败');
  } finally {
    onlineDetailLoading.value = false;
  }
}

watch([onlineDetailPage, onlineDetailKeyword], () => void fetchRoomOnline());

onMounted(() => {
  void fetchStats();
  if (trendRef.value) trendChart = echarts.init(trendRef.value);
  window.addEventListener('resize', handleTrendResize);
  void fetchTrend();
  void fetchAttendance();
  void fetchRoomOnline();
});

onBeforeUnmount(() => {
  window.removeEventListener('resize', handleTrendResize);
  trendChart?.dispose();
  trendChart = null;
});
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

    <!-- W2 注册趋势（P1a-6）：与 U8 同一查询，本处为主展示 -->
    <el-card shadow="hover" style="margin-top: 16px">
      <template #header>
        <div class="online-header">
          <span>注册趋势（W2）</span>
          <el-tag size="small" type="info">日/周新增与角色分布</el-tag>
        </div>
      </template>
      <RegistrationTrend />
    </el-card>

    <!-- W4 课堂趋势 + W5 出勤概览（P1a-7） -->
    <el-row :gutter="16" style="margin-top: 16px">
      <el-col :span="14">
        <el-card shadow="hover">
          <template #header>
            <div class="online-header">
              <span>课堂趋势（W4）</span>
              <div class="trend-controls">
                <el-radio-group v-model="trendGranularity" size="small">
                  <el-radio-button value="day">按日</el-radio-button>
                  <el-radio-button value="week">按周</el-radio-button>
                </el-radio-group>
                <el-radio-group v-model="trendDays" size="small">
                  <el-radio-button :value="7">近 7 天</el-radio-button>
                  <el-radio-button :value="30">近 30 天</el-radio-button>
                </el-radio-group>
              </div>
            </div>
          </template>
          <div ref="trendRef" v-loading="trendLoading" class="trend-chart" />
          <div class="basis">
            开播 = liveStartedAt 非空；平均时长 = 开播房间实际跨度均值；平均在线 = 桶内人时/桶长
            （时间加权，快照未上线前的降级口径）。
          </div>
        </el-card>
      </el-col>
      <el-col :span="10">
        <el-card v-loading="attLoading" shadow="hover">
          <template #header>
            <div class="online-header">
              <span>出勤概览（W5）</span>
              <el-radio-group v-model="attDays" size="small">
                <el-radio-button :value="7">近 7 天</el-radio-button>
                <el-radio-button :value="30">近 30 天</el-radio-button>
              </el-radio-group>
            </div>
          </template>
          <div class="att-cards">
            <div class="att-item">
              <div class="att-label">平均出勤率</div>
              <div class="att-value">
                {{
                  attendance?.avgAttendanceRate != null
                    ? `${(attendance.avgAttendanceRate * 100).toFixed(1)}%`
                    : '—'
                }}
              </div>
              <div class="att-note">轮次简单平均，分母 0 不计入</div>
            </div>
            <div class="att-item">
              <div class="att-label">签到轮次</div>
              <div class="att-value">{{ attendance?.sessionCount ?? 0 }}</div>
              <div class="att-note">其中分母为 0：{{ attendance?.zeroDenominator ?? 0 }} 轮</div>
            </div>
            <div class="att-item">
              <div class="att-label">未签人数</div>
              <div class="att-value">{{ attendance?.unsignedCount ?? 0 }}</div>
              <div class="att-note">应到名单内未签（人次）</div>
            </div>
          </div>
        </el-card>
      </el-col>
    </el-row>

    <!-- O4 房间在线明细（P1a-10）：课堂在线（left_at IS NULL）按房间聚合 -->
    <el-card shadow="hover" style="margin-top: 16px">
      <template #header>
        <div class="online-header">
          <span>房间在线明细（O4）</span>
          <div class="trend-controls">
            <el-input
              v-model="onlineDetailKeyword"
              placeholder="搜索房间标题"
              clearable
              style="width: 200px"
            />
            <el-button @click="fetchRoomOnline">刷新</el-button>
          </div>
        </div>
      </template>
      <el-table v-loading="onlineDetailLoading" :data="roomOnline" stripe border size="small">
        <el-table-column prop="title" label="房间" min-width="160" show-overflow-tooltip />
        <el-table-column label="在线人数" width="100">
          <template #default="{ row }">
            {{ (row as RoomOnline).onlineCount }}
          </template>
        </el-table-column>
        <el-table-column label="在线名单" min-width="360">
          <template #default="{ row }">
            <template v-for="m in (row as RoomOnline).members" :key="m.userId">
              <el-tag size="small" type="success" style="margin: 2px 4px 2px 0">
                {{ m.username }}
              </el-tag>
            </template>
            <span v-if="(row as RoomOnline).truncated" class="basis">
              …另有 {{ (row as RoomOnline).onlineCount - (row as RoomOnline).members.length }} 人
            </span>
          </template>
        </el-table-column>
      </el-table>
      <el-empty
        v-if="!onlineDetailLoading && roomOnline.length === 0"
        description="当前无课堂在线用户"
        :image-size="60"
      />
      <el-pagination
        v-model:current-page="onlineDetailPage"
        :total="onlineDetailTotal"
        :page-size="10"
        layout="total, prev, pager, next"
        style="margin-top: 12px; justify-content: flex-end"
        @current-change="fetchRoomOnline"
      />
      <div class="basis">
        口径：课堂在线 = user_watch_times 中 left_at 为空的用户（非 Redis 会话）。
      </div>
    </el-card>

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

.trend-controls {
  display: flex;
  gap: 8px;
}

.trend-chart {
  height: 280px;
}

.att-cards {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.att-item {
  padding: 12px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 6px;
  background: var(--el-fill-color-lighter);
}

.att-label {
  font-size: 13px;
  color: var(--el-text-color-secondary);
}

.att-value {
  font-size: 24px;
  font-weight: 600;
  margin-top: 4px;
}

.att-note {
  font-size: 12px;
  color: var(--el-text-color-placeholder);
  margin-top: 4px;
}
</style>
