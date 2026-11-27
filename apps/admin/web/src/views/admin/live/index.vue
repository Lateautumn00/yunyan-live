<script setup lang="ts">
/**
 * 作者：项目组 ｜ 修改时间：2026-11-27 ｜ 文件作用：直播间全局管理页
 * （直播间/录像/课件/课堂统计四页签；详情跳转独立页签页）。
 */
import { ref, onMounted, computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import { useUserStoreHook } from '@/store/modules/user';
import {
  listLiveRooms,
  deleteLiveRoom,
  listRecordings,
  deleteRecordings,
  listCoursewares,
  deleteCourseware,
  getRoomStats,
  listUsers,
  downloadRecordingFile,
  previewCoursewareFile,
  downloadCoursewareFile,
  blobErrorMessage,
  type LiveRoomItem,
  type RecordingItem,
  type CoursewareItem,
  type RoomStats
} from '@/api/admin';

defineOptions({ name: 'AdminLiveList' });

/**
 * 直播间全局管理（批次 7c）
 * - 读：admin-service /admin/live/{rooms,recordings,coursewares} → admin-service 直查共享库
 * - 写：删除经 live-service（Janus 销毁 + 软删），仅超管（role=1）可见
 */
const route = useRoute();
const router = useRouter();
const userStore = useUserStoreHook();
const isSuperAdmin = computed(() => userStore.roles.includes('admin'));

const activeTab = ref<'rooms' | 'recordings' | 'coursewares' | 'stats'>('rooms');

// ---------- 直播间 ----------
const roomLoading = ref(false);
const rooms = ref<LiveRoomItem[]>([]);
const roomTotal = ref(0);
const roomPage = ref(1);
const roomPageSize = ref(20);
const roomKeyword = ref('');
const roomStatus = ref(0);
const roomDateRange = ref<[number, number] | null>(null);

const ROOM_STATUS: Record<number, { label: string; type: 'success' | 'info' | 'warning' }> = {
  1: { label: '未开播', type: 'info' },
  2: { label: '直播中', type: 'success' },
  3: { label: '已结束', type: 'warning' }
};

async function fetchRooms() {
  roomLoading.value = true;
  try {
    const res = await listLiveRooms({
      page: roomPage.value,
      pageSize: roomPageSize.value,
      keyword: roomKeyword.value,
      status: roomStatus.value,
      startTime: roomDateRange.value ? String(roomDateRange.value[0]) : undefined,
      endTime: roomDateRange.value ? String(roomDateRange.value[1]) : undefined
    });
    rooms.value = res.items;
    roomTotal.value = res.total;
  } catch (e: any) {
    ElMessage.error(e?.message || '加载直播间列表失败');
  } finally {
    roomLoading.value = false;
  }
}

async function removeRoom(row: LiveRoomItem) {
  // A5：删除原因必填
  let reason = '';
  try {
    const { value } = await ElMessageBox.prompt(
      `确定删除直播间「${row.title}」？删除后学生端不可再进入。\n删除原因（必填）`,
      '删除确认',
      {
        type: 'warning',
        confirmButtonText: '确认删除',
        cancelButtonText: '取消',
        inputValidator: (v: string) => (v && v.trim() ? true : '原因不能为空')
      }
    );
    reason = value.trim();
  } catch {
    return; // 取消
  }
  await deleteLiveRoom(row.roomId, reason);
  ElMessage.success('已删除');
  await fetchRooms();
}

// ---------- 录像 ----------
const recLoading = ref(false);
const records = ref<RecordingItem[]>([]);
const recTotal = ref(0);
const recPage = ref(1);
const recPageSize = ref(20);
const recKeyword = ref('');
const recDateRange = ref<[number, number] | null>(null);

async function fetchRecordings() {
  recLoading.value = true;
  try {
    const res = await listRecordings({
      page: recPage.value,
      pageSize: recPageSize.value,
      keyword: recKeyword.value,
      from: recDateRange.value?.[0],
      to: recDateRange.value?.[1]
    });
    records.value = res.items;
    recTotal.value = res.total;
  } catch (e: any) {
    ElMessage.error(e?.message || '加载录像列表失败');
  } finally {
    recLoading.value = false;
  }
}

async function removeRecording(row: RecordingItem) {
  // A5：删除原因必填
  let reason = '';
  try {
    const { value } = await ElMessageBox.prompt(
      `确定删除录像「${row.fileName}」？\n删除原因（必填）`,
      '删除确认',
      {
        type: 'warning',
        confirmButtonText: '确认删除',
        cancelButtonText: '取消',
        inputValidator: (v: string) => (v && v.trim() ? true : '原因不能为空')
      }
    );
    reason = value.trim();
  } catch {
    return;
  }
  await deleteRecordings('video', [row.id], reason);
  ElMessage.success('已删除');
  await fetchRecordings();
}

// ---------- M2/M5 资产下载与预览（P1a-12） ----------
const recDownloading = ref(false);
const cwBusy = ref(false);

/** blob 触发浏览器保存（与用户导出 downloadExport 同模式） */
function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/** M2 录像下载：文件缺失/转码中展示后端明确错误，不展示空链 */
async function handleDownloadRecording(row: RecordingItem) {
  if (recDownloading.value) return;
  recDownloading.value = true;
  try {
    const blob = await downloadRecordingFile(row.id);
    saveBlob(blob, `${row.fileName || row.id}.mp4`);
    ElMessage.success('已开始下载');
  } catch (e) {
    ElMessage.error(await blobErrorMessage(e));
  } finally {
    recDownloading.value = false;
  }
}

/** M5 课件预览：blob 开新标签页内联渲染（PDF/图片） */
async function handlePreviewCourseware(row: CoursewareItem) {
  if (cwBusy.value) return;
  cwBusy.value = true;
  try {
    const blob = await previewCoursewareFile(row.id);
    const url = URL.createObjectURL(blob);
    window.open(url, '_blank');
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (e) {
    ElMessage.error(await blobErrorMessage(e));
  } finally {
    cwBusy.value = false;
  }
}

/** M5 课件下载 */
async function handleDownloadCourseware(row: CoursewareItem) {
  if (cwBusy.value) return;
  cwBusy.value = true;
  try {
    const blob = await downloadCoursewareFile(row.id);
    const name =
      row.filext && !row.filename.endsWith(`.${row.filext}`)
        ? `${row.filename}.${row.filext}`
        : row.filename;
    saveBlob(blob, name || row.id);
    ElMessage.success('已开始下载');
  } catch (e) {
    ElMessage.error(await blobErrorMessage(e));
  } finally {
    cwBusy.value = false;
  }
}

// ---------- 课件 ----------
const cwLoading = ref(false);
const coursewares = ref<CoursewareItem[]>([]);
const cwTotal = ref(0);
const cwPage = ref(1);
const cwPageSize = ref(20);
const cwKeyword = ref('');
const cwDateRange = ref<[number, number] | null>(null);

async function fetchCoursewares() {
  cwLoading.value = true;
  try {
    const res = await listCoursewares({
      page: cwPage.value,
      pageSize: cwPageSize.value,
      keyword: cwKeyword.value,
      from: cwDateRange.value?.[0],
      to: cwDateRange.value?.[1]
    });
    coursewares.value = res.items;
    cwTotal.value = res.total;
  } catch (e: any) {
    ElMessage.error(e?.message || '加载课件列表失败');
  } finally {
    cwLoading.value = false;
  }
}

async function removeCourseware(row: CoursewareItem) {
  // A5：删除原因必填
  let reason = '';
  try {
    const { value } = await ElMessageBox.prompt(
      `确定删除课件「${row.filename}」？\n删除原因（必填）`,
      '删除确认',
      {
        type: 'warning',
        confirmButtonText: '确认删除',
        cancelButtonText: '取消',
        inputValidator: (v: string) => (v && v.trim() ? true : '原因不能为空')
      }
    );
    reason = value.trim();
  } catch {
    return;
  }
  await deleteCourseware(row.id, reason);
  ElMessage.success('已删除');
  await fetchCoursewares();
}

function formatTime(ts: string | null) {
  if (!ts) return '—';
  const d = new Date(ts);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString('zh-CN');
}

/**
 * C1 超时静态标记（admin-console P0）：仅依赖现有字段——startTime 已过且状态仍为 1（未开播）。
 * 不引用 C11 规则/§6.3 阈值（依赖不倒挂，规则识别为 P2）。
 */
function isOverdue(row: LiveRoomItem) {
  if (row.status !== 1 || !row.startTime) return false;
  const t = new Date(row.startTime).getTime();
  return !Number.isNaN(t) && t < Date.now();
}

// ---------- C2 详情（P1a-3 起改为独立页签页） ----------
function openDetail(row: LiveRoomItem) {
  router.push(`/admin/live/detail/${row.roomId}`);
}

// ---------- C10 课堂统计（P1a-5） ----------
const statsLoading = ref(false);
const stats = ref<RoomStats | null>(null);
const statsDateRange = ref<[number, number] | null>(null);
const statsTeacherId = ref('');
const teacherOptions = ref<{ id: string; username: string }[]>([]);

/** 默认窗口：近 7 天（§9 默认时间窗） */
function defaultStatsRange(): [number, number] {
  return [Date.now() - 7 * 24 * 60 * 60 * 1000, Date.now()];
}

async function fetchStats() {
  statsLoading.value = true;
  try {
    const range = statsDateRange.value ?? defaultStatsRange();
    stats.value = await getRoomStats({
      from: range[0],
      to: range[1],
      teacherId: statsTeacherId.value.trim() || undefined
    });
  } catch (e: any) {
    ElMessage.error(e?.message || '加载课堂统计失败');
  } finally {
    statsLoading.value = false;
  }
}

/** 教师下拉：用户列表 role=1 拉一次（管理端低频操作，够用） */
async function fetchTeachers() {
  if (teacherOptions.value.length > 0) return;
  try {
    const res = await listUsers({ page: 1, pageSize: 100, role: 1 });
    teacherOptions.value = (res.items ?? []).map(u => ({ id: u.id, username: u.username }));
  } catch {
    // 教师下拉失败不阻断统计（可手输）
  }
}

/** 出勤率/观看分布桶 → 简单条形（无图表库，纯 CSS 宽度百分比） */
function bucketWidth(count: number, buckets: { count: number }[]) {
  const max = Math.max(...buckets.map(b => b.count), 1);
  return `${Math.round((count / max) * 100)}%`;
}

function formatMinutes(min: number | null) {
  if (min === null) return '—';
  if (min >= 60) return `${(min / 60).toFixed(1)} 小时`;
  return `${min.toFixed(1)} 分钟`;
}

function rateText(rate: number | null) {
  if (rate === null) return '—';
  return `${(rate * 100).toFixed(1)}%`;
}

function formatSize(bytes: number) {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let v = bytes;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  return `${v.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

onMounted(() => {
  // W1 下钻：?tab 切页签、?status 预置状态、?filter=today 预置今日创建时间窗
  const tab = route.query.tab;
  if (tab === 'recordings' || tab === 'coursewares') activeTab.value = tab;
  const status = Number(route.query.status);
  if (status === 1 || status === 2 || status === 3) roomStatus.value = status;
  if (route.query.filter === 'today') {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    roomDateRange.value = [start.getTime(), Date.now()];
  }
  fetchRooms();
  if (activeTab.value === 'recordings') void fetchRecordings();
  if (activeTab.value === 'coursewares') void fetchCoursewares();
});

/** 页签切换时按需拉取（lazy 页签首次进入无数据） */
function handleTabChange(name: string | number) {
  if (name === 'recordings' && records.value.length === 0) void fetchRecordings();
  if (name === 'coursewares' && coursewares.value.length === 0) void fetchCoursewares();
  if (name === 'stats' && stats.value === null) {
    void fetchTeachers();
    void fetchStats();
  }
}
</script>

<template>
  <div class="admin-live-list">
    <el-tabs v-model="activeTab" @tab-change="handleTabChange">
      <!-- 直播间 -->
      <el-tab-pane label="直播间" name="rooms">
        <div class="search-bar">
          <el-input
            v-model="roomKeyword"
            placeholder="搜索房间名 / 主讲人"
            clearable
            style="width: 240px"
            @keyup.enter="fetchRooms"
          />
          <el-select v-model="roomStatus" style="width: 140px">
            <el-option label="全部状态" :value="0" />
            <el-option label="未开播" :value="1" />
            <el-option label="直播中" :value="2" />
            <el-option label="已结束" :value="3" />
          </el-select>
          <el-button type="primary" @click="((roomPage = 1), fetchRooms())">查询</el-button>
        </div>

        <el-table v-loading="roomLoading" :data="rooms" stripe border>
          <el-table-column prop="title" label="房间名称" min-width="180" show-overflow-tooltip />
          <el-table-column prop="speakerName" label="主讲人" width="140" />
          <el-table-column prop="joinCode" label="房间号" width="120" />
          <el-table-column label="状态" width="150">
            <template #default="{ row }">
              <el-tag :type="ROOM_STATUS[row.status]?.type ?? 'info'" size="small">
                {{ ROOM_STATUS[row.status]?.label ?? row.status }}
              </el-tag>
              <!-- C1 超时静态标记：startTime 已过且仍为未开播 -->
              <el-tag v-if="isOverdue(row as LiveRoomItem)" type="danger" size="small">
                已超时
              </el-tag>
            </template>
          </el-table-column>
          <el-table-column label="在线" width="80">
            <template #default="{ row }">{{ row.liveNums }}</template>
          </el-table-column>
          <el-table-column label="开始时间" width="180">
            <template #default="{ row }">{{ formatTime(row.startTime) }}</template>
          </el-table-column>
          <el-table-column label="操作" width="160" fixed="right">
            <template #default="{ row }">
              <el-button size="small" @click="openDetail(row as LiveRoomItem)"> 详情 </el-button>
              <el-button
                v-if="isSuperAdmin"
                size="small"
                type="danger"
                @click="removeRoom(row as LiveRoomItem)"
              >
                删除
              </el-button>
              <span v-else-if="!isSuperAdmin" class="readonly">只读</span>
            </template>
          </el-table-column>
        </el-table>

        <el-pagination
          v-model:current-page="roomPage"
          v-model:page-size="roomPageSize"
          :total="roomTotal"
          :page-sizes="[20, 50, 100]"
          layout="total, sizes, prev, pager, next, jumper"
          style="margin-top: 16px; justify-content: flex-end"
          @current-change="fetchRooms"
          @size-change="fetchRooms"
        />
      </el-tab-pane>

      <!-- 录像 -->
      <el-tab-pane label="录像" name="recordings" lazy>
        <div class="search-bar">
          <el-input
            v-model="recKeyword"
            placeholder="搜索文件名 / 房间 / 主讲人"
            clearable
            style="width: 260px"
            @keyup.enter="((recPage = 1), fetchRecordings())"
          />
          <el-date-picker
            v-model="recDateRange"
            type="datetimerange"
            range-separator="至"
            start-placeholder="录制开始"
            end-placeholder="录制结束"
            style="width: 340px"
          />
          <el-button type="primary" @click="((recPage = 1), fetchRecordings())">查询</el-button>
          <el-button
            @click="((recDateRange = null), (recKeyword = ''), (recPage = 1), fetchRecordings())"
          >
            重置
          </el-button>
        </div>

        <el-table v-loading="recLoading" :data="records" stripe border>
          <el-table-column prop="fileName" label="文件名" min-width="200" show-overflow-tooltip />
          <el-table-column
            prop="roomTitle"
            label="所属房间"
            min-width="160"
            show-overflow-tooltip
          />
          <el-table-column prop="teacherName" label="主讲人" width="120" />
          <el-table-column label="大小" width="100">
            <template #default="{ row }">{{ formatSize(row.fileSize) }}</template>
          </el-table-column>
          <el-table-column label="时长" width="90">
            <template #default="{ row }">{{ row.duration }}s</template>
          </el-table-column>
          <el-table-column label="录制时间" width="180">
            <template #default="{ row }">{{ formatTime(row.createdAt) }}</template>
          </el-table-column>
          <el-table-column label="操作" width="150" fixed="right">
            <template #default="{ row }">
              <el-button
                size="small"
                type="primary"
                :loading="recDownloading"
                @click="handleDownloadRecording(row as RecordingItem)"
              >
                下载
              </el-button>
              <el-button
                v-if="isSuperAdmin"
                size="small"
                type="danger"
                @click="removeRecording(row as RecordingItem)"
              >
                删除
              </el-button>
            </template>
          </el-table-column>
        </el-table>

        <el-pagination
          v-model:current-page="recPage"
          v-model:page-size="recPageSize"
          :total="recTotal"
          :page-sizes="[20, 50, 100]"
          layout="total, sizes, prev, pager, next, jumper"
          style="margin-top: 16px; justify-content: flex-end"
          @current-change="fetchRecordings"
          @size-change="fetchRecordings"
        />
      </el-tab-pane>

      <!-- 课件 -->
      <el-tab-pane label="课件" name="coursewares" lazy>
        <div class="search-bar">
          <el-input
            v-model="cwKeyword"
            placeholder="搜索文件名 / 房间"
            clearable
            style="width: 260px"
            @keyup.enter="((cwPage = 1), fetchCoursewares())"
          />
          <el-date-picker
            v-model="cwDateRange"
            type="datetimerange"
            range-separator="至"
            start-placeholder="上传开始"
            end-placeholder="上传结束"
            style="width: 340px"
          />
          <el-button type="primary" @click="((cwPage = 1), fetchCoursewares())">查询</el-button>
          <el-button
            @click="((cwDateRange = null), (cwKeyword = ''), (cwPage = 1), fetchCoursewares())"
          >
            重置
          </el-button>
        </div>

        <el-table v-loading="cwLoading" :data="coursewares" stripe border>
          <el-table-column prop="filename" label="文件名" min-width="220" show-overflow-tooltip />
          <el-table-column
            prop="roomTitle"
            label="所属房间"
            min-width="160"
            show-overflow-tooltip
          />
          <el-table-column prop="uploader" label="上传人" width="120" show-overflow-tooltip />
          <el-table-column prop="filext" label="类型" width="80" />
          <el-table-column label="大小" width="100">
            <template #default="{ row }">{{ formatSize(row.filesize) }}</template>
          </el-table-column>
          <el-table-column label="上传时间" width="180">
            <template #default="{ row }">{{ formatTime(row.createdAt) }}</template>
          </el-table-column>
          <el-table-column label="操作" width="200" fixed="right">
            <template #default="{ row }">
              <el-button
                size="small"
                :disabled="cwBusy"
                @click="handlePreviewCourseware(row as CoursewareItem)"
              >
                预览
              </el-button>
              <el-button
                size="small"
                type="primary"
                :disabled="cwBusy"
                @click="handleDownloadCourseware(row as CoursewareItem)"
              >
                下载
              </el-button>
              <el-button
                v-if="isSuperAdmin"
                size="small"
                type="danger"
                @click="removeCourseware(row as CoursewareItem)"
              >
                删除
              </el-button>
            </template>
          </el-table-column>
        </el-table>

        <el-pagination
          v-model:current-page="cwPage"
          v-model:page-size="cwPageSize"
          :total="cwTotal"
          :page-sizes="[20, 50, 100]"
          layout="total, sizes, prev, pager, next, jumper"
          style="margin-top: 16px; justify-content: flex-end"
          @current-change="fetchCoursewares"
          @size-change="fetchCoursewares"
        />
      </el-tab-pane>

      <!-- C10 课堂统计（P1a-5） -->
      <el-tab-pane label="课堂统计" name="stats" lazy>
        <div class="search-bar">
          <el-date-picker
            v-model="statsDateRange"
            type="datetimerange"
            range-separator="至"
            start-placeholder="统计开始时间"
            end-placeholder="统计结束时间"
            style="width: 340px"
          />
          <el-select
            v-model="statsTeacherId"
            placeholder="教师（可选）"
            clearable
            filterable
            style="width: 180px"
          >
            <el-option v-for="t in teacherOptions" :key="t.id" :label="t.username" :value="t.id" />
          </el-select>
          <el-button type="primary" @click="fetchStats">查询</el-button>
          <el-button @click="((statsDateRange = null), fetchStats())">近 7 天</el-button>
        </div>

        <div v-loading="statsLoading">
          <template v-if="stats">
            <!-- 指标卡 -->
            <div class="stat-cards">
              <div class="stat-card">
                <div class="stat-label">计划房间</div>
                <div class="stat-value">{{ stats.plannedRooms }}</div>
              </div>
              <div class="stat-card">
                <div class="stat-label">已开播</div>
                <div class="stat-value">{{ stats.startedRooms }}</div>
              </div>
              <div class="stat-card">
                <div class="stat-label">开播率</div>
                <div class="stat-value">{{ rateText(stats.startRate) }}</div>
              </div>
              <div class="stat-card">
                <div class="stat-label">平均时长</div>
                <div class="stat-value">{{ formatMinutes(stats.avgDurationMinutes) }}</div>
              </div>
              <div class="stat-card">
                <div class="stat-label">平均在线</div>
                <div class="stat-value">{{ stats.avgOnline.toFixed(1) }}</div>
                <div class="stat-note">5 分钟采样均值</div>
              </div>
            </div>

            <div class="stat-charts">
              <!-- 出勤率分布 -->
              <div class="stat-panel">
                <h4 class="section-title">出勤率分布（按轮次）</h4>
                <div v-for="b in stats.attendanceBuckets" :key="b.bucket" class="bucket-row">
                  <span class="bucket-name">{{ b.bucket }}</span>
                  <div class="bucket-track">
                    <div
                      class="bucket-fill"
                      :style="{ width: bucketWidth(b.count, stats.attendanceBuckets) }"
                    />
                  </div>
                  <span class="bucket-count">{{ b.count }}</span>
                </div>
                <el-empty
                  v-if="stats.attendanceBuckets.length === 0"
                  description="窗口内无签到轮次"
                  :image-size="60"
                />
              </div>

              <!-- 观看分布 -->
              <div class="stat-panel">
                <h4 class="section-title">观看分布（按用户累计时长）</h4>
                <div v-for="b in stats.watchBuckets" :key="b.bucket" class="bucket-row">
                  <span class="bucket-name">{{ b.bucket }}</span>
                  <div class="bucket-track">
                    <div
                      class="bucket-fill"
                      :style="{ width: bucketWidth(b.count, stats.watchBuckets) }"
                    />
                  </div>
                  <span class="bucket-count">{{ b.count }}</span>
                </div>
                <el-empty
                  v-if="stats.watchBuckets.length === 0"
                  description="窗口内无观看数据"
                  :image-size="60"
                />
              </div>
            </div>
          </template>
        </div>
      </el-tab-pane>
    </el-tabs>
  </div>
</template>

<style scoped>
.stat-cards {
  display: flex;
  gap: 12px;
  flex-wrap: wrap;
  margin-bottom: 20px;
}

.stat-card {
  flex: 1;
  min-width: 150px;
  padding: 14px 16px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 6px;
  background: var(--el-fill-color-lighter);
}

.stat-label {
  font-size: 13px;
  color: var(--el-text-color-secondary);
  margin-bottom: 6px;
}

.stat-value {
  font-size: 22px;
  font-weight: 600;
}

.stat-note {
  font-size: 12px;
  color: var(--el-text-color-placeholder);
  margin-top: 4px;
}

.stat-charts {
  display: flex;
  gap: 24px;
  flex-wrap: wrap;
}

.stat-panel {
  flex: 1;
  min-width: 320px;
}

.section-title {
  margin: 8px 0 12px;
  font-size: 14px;
  font-weight: 600;
}

.bucket-row {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 10px;
}

.bucket-name {
  width: 80px;
  font-size: 13px;
  color: var(--el-text-color-regular);
  flex-shrink: 0;
}

.bucket-track {
  flex: 1;
  height: 18px;
  background: var(--el-fill-color-light);
  border-radius: 4px;
  overflow: hidden;
}

.bucket-fill {
  height: 100%;
  background: var(--el-color-primary);
  border-radius: 4px;
}

.bucket-count {
  width: 48px;
  text-align: right;
  font-size: 13px;
  color: var(--el-text-color-regular);
  flex-shrink: 0;
}

.admin-live-list {
  padding: 16px;
}

.search-bar {
  display: flex;
  gap: 12px;
  margin-bottom: 16px;
  flex-wrap: wrap;
}

.readonly {
  color: #909399;
  font-size: 12px;
}
</style>
