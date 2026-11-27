<script setup lang="ts">
import { ref, onMounted, computed } from 'vue';
import { useRoute } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import { useUserStoreHook } from '@/store/modules/user';
import {
  listLiveRooms,
  deleteLiveRoom,
  getLiveRoom,
  listRecordings,
  deleteRecordings,
  listCoursewares,
  deleteCourseware,
  type LiveRoomItem,
  type RecordingItem,
  type CoursewareItem
} from '@/api/admin';

defineOptions({ name: 'AdminLiveList' });

/**
 * 直播间全局管理（批次 7c）
 * - 读：admin-service /admin/live/{rooms,recordings,coursewares} → admin-service 直查共享库
 * - 写：删除经 live-service（Janus 销毁 + 软删），仅超管（role=1）可见
 */
const route = useRoute();
const userStore = useUserStoreHook();
const isSuperAdmin = computed(() => userStore.roles.includes('admin'));

const activeTab = ref<'rooms' | 'recordings' | 'coursewares'>('rooms');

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

// ---------- C2 详情（基础字段） ----------
const detailVisible = ref(false);
const detailLoading = ref(false);
const detail = ref<LiveRoomItem | null>(null);

async function openDetail(row: LiveRoomItem) {
  detailVisible.value = true;
  detailLoading.value = true;
  try {
    detail.value = await getLiveRoom(row.roomId);
  } catch (e: any) {
    ElMessage.error(e?.message || '加载详情失败');
    detailVisible.value = false;
  } finally {
    detailLoading.value = false;
  }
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
          <el-table-column label="操作" width="100" fixed="right">
            <template #default="{ row }">
              <el-button
                v-if="isSuperAdmin"
                size="small"
                type="danger"
                @click="removeRecording(row as RecordingItem)"
              >
                删除
              </el-button>
              <span v-else class="readonly">只读</span>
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
          <el-table-column label="操作" width="100" fixed="right">
            <template #default="{ row }">
              <el-button
                v-if="isSuperAdmin"
                size="small"
                type="danger"
                @click="removeCourseware(row as CoursewareItem)"
              >
                删除
              </el-button>
              <span v-else class="readonly">只读</span>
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
    </el-tabs>

    <!-- C2 课堂详情（基础字段；P1 起扩展为页签） -->
    <el-dialog v-model="detailVisible" title="课堂详情" width="560">
      <div v-loading="detailLoading">
        <el-descriptions v-if="detail" :column="1" border>
          <el-descriptions-item label="房间名">{{ detail.title }}</el-descriptions-item>
          <el-descriptions-item label="主讲人">{{ detail.speakerName }}</el-descriptions-item>
          <el-descriptions-item label="房间号">{{ detail.joinCode }}</el-descriptions-item>
          <el-descriptions-item label="状态">
            {{ ROOM_STATUS[detail.status]?.label ?? detail.status }}
            <el-tag v-if="isOverdue(detail)" type="danger" size="small">已超时</el-tag>
          </el-descriptions-item>
          <el-descriptions-item label="计划/开始时间">
            {{ formatTime(detail.startTime) }}
          </el-descriptions-item>
          <el-descriptions-item label="时长">{{ detail.duration }}s</el-descriptions-item>
          <el-descriptions-item label="当前在线">{{ detail.liveNums }}</el-descriptions-item>
        </el-descriptions>
      </div>
      <template #footer>
        <el-button @click="detailVisible = false">关闭</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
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
