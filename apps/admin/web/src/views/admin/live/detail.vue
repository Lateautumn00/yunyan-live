<script setup lang="ts">
/**
 * 作者：项目组 ｜ 修改时间：2026-11-27 ｜ 文件作用：课堂详情页签页（admin-console P1a-3/4/11）。
 * 需求 §5.3.2 页签：基础信息（C2）→ 参与人（C3）→ 进出房与时长（C4/C5）→ 签到（C6/C7）
 * → 教学资产（C9；录像/课件复用既有按房间查询，板书快照 M7 为 P2 不在本期）。
 */
import { ref, onMounted } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import {
  getLiveRoom,
  listRoomParticipants,
  listRoomWatchRecords,
  listRoomWatchSummary,
  listRoomCheckinSessions,
  listRoomCheckinRecords,
  listRecordings,
  listCoursewares,
  type LiveRoomItem,
  type RoomParticipant,
  type RoomWatchRecord,
  type RoomWatchSummary,
  type RoomCheckinSession,
  type RoomCheckinRecord,
  type RecordingItem,
  type CoursewareItem
} from '@/api/admin';

defineOptions({ name: 'AdminLiveDetail' });

const route = useRoute();
const router = useRouter();
const roomId = String(route.params.id ?? '');

const activeTab = ref<'base' | 'participants' | 'watch' | 'checkin' | 'assets'>('base');
const loading = ref(false);
const detail = ref<LiveRoomItem | null>(null);

const ROOM_STATUS: Record<number, { label: string; type: 'success' | 'info' | 'warning' }> = {
  1: { label: '未开播', type: 'info' },
  2: { label: '直播中', type: 'success' },
  3: { label: '已结束', type: 'warning' }
};

function formatTime(ts: string | null | undefined) {
  if (!ts) return '—';
  const d = new Date(ts);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString('zh-CN');
}

/** 秒 → 「X 小时 Y 分」/「X 分」/「X 秒」 */
function formatDuration(seconds: number) {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return `${h} 小时 ${m} 分`;
  if (m > 0) return `${m} 分`;
  return `${s} 秒`;
}

function roleLabel(role: number | null) {
  if (role === 1) return '教师';
  if (role === 2) return '学生';
  return '—';
}

async function fetchBase() {
  loading.value = true;
  try {
    detail.value = await getLiveRoom(roomId);
  } catch (e: any) {
    ElMessage.error(e?.message || '加载课堂详情失败');
  } finally {
    loading.value = false;
  }
}

// ---------- C3 参与人 ----------
const pLoading = ref(false);
const participants = ref<RoomParticipant[]>([]);
const pTotal = ref(0);
const pPage = ref(1);
const pPageSize = ref(20);
const pKeyword = ref('');

async function fetchParticipants() {
  pLoading.value = true;
  try {
    const res = await listRoomParticipants(roomId, {
      page: pPage.value,
      pageSize: pPageSize.value,
      keyword: pKeyword.value.trim() || undefined
    });
    participants.value = res.items ?? [];
    pTotal.value = res.total ?? 0;
  } catch (e: any) {
    ElMessage.error(e?.message || '加载参与人失败');
  } finally {
    pLoading.value = false;
  }
}

// ---------- C4 进出房记录 ----------
const rLoading = ref(false);
const records = ref<RoomWatchRecord[]>([]);
const rTotal = ref(0);
const rPage = ref(1);
const rPageSize = ref(20);
const rKeyword = ref('');
const rDateRange = ref<[number, number] | null>(null);

async function fetchRecords() {
  rLoading.value = true;
  try {
    const res = await listRoomWatchRecords(roomId, {
      page: rPage.value,
      pageSize: rPageSize.value,
      keyword: rKeyword.value.trim() || undefined,
      from: rDateRange.value?.[0],
      to: rDateRange.value?.[1]
    });
    records.value = res.items ?? [];
    rTotal.value = res.total ?? 0;
  } catch (e: any) {
    ElMessage.error(e?.message || '加载进出房记录失败');
  } finally {
    rLoading.value = false;
  }
}

// ---------- C5 观看时长汇总 ----------
const sLoading = ref(false);
const summaries = ref<RoomWatchSummary[]>([]);
const sTotal = ref(0);
const sPage = ref(1);
const sPageSize = ref(20);
const sSort = ref<'seconds' | 'sessions'>('seconds');

async function fetchSummary() {
  sLoading.value = true;
  try {
    const res = await listRoomWatchSummary(roomId, {
      page: sPage.value,
      pageSize: sPageSize.value,
      sort: sSort.value
    });
    summaries.value = res.items ?? [];
    sTotal.value = res.total ?? 0;
  } catch (e: any) {
    ElMessage.error(e?.message || '加载时长汇总失败');
  } finally {
    sLoading.value = false;
  }
}

/** 页签首次进入时懒加载 */
function handleTabChange(name: string | number) {
  if (name === 'participants' && participants.value.length === 0) void fetchParticipants();
  if (name === 'watch' && summaries.value.length === 0) {
    void fetchSummary();
    void fetchRecords();
  }
  if (name === 'checkin' && sessions.value.length === 0) void fetchSessions();
  if (name === 'assets' && recordings.value.length === 0 && !assetsLoaded.value) {
    void fetchAssets();
  }
}

// ---------- C9 教学资产（P1a-11）：录像 + 课件（复用既有按房间查询） ----------
const assetsLoading = ref(false);
const assetsLoaded = ref(false);
const recordings = ref<RecordingItem[]>([]);
const coursewares = ref<CoursewareItem[]>([]);

async function fetchAssets() {
  assetsLoading.value = true;
  try {
    const [rec, cw] = await Promise.all([
      listRecordings({ roomId, page: 1, pageSize: 50 }),
      listCoursewares({ roomId, page: 1, pageSize: 50 })
    ]);
    recordings.value = rec.items ?? [];
    coursewares.value = cw.items ?? [];
    assetsLoaded.value = true;
  } catch (e: any) {
    ElMessage.error(e?.message || '加载教学资产失败');
  } finally {
    assetsLoading.value = false;
  }
}

function formatSize(bytes: number) {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

/** 跳转录像/课件全局列表（C9 资产跳转对应详情的承接） */
function gotoRecordings() {
  router.push('/admin/live/list?tab=recordings');
}

function gotoCoursewares() {
  router.push('/admin/live/list?tab=coursewares');
}

// ---------- C6/C7 签到轮次与明细（P1a-4） ----------
const cLoading = ref(false);
const sessions = ref<RoomCheckinSession[]>([]);
const activeSession = ref<string | null>(null);

async function fetchSessions() {
  cLoading.value = true;
  try {
    const res = await listRoomCheckinSessions(roomId);
    sessions.value = res.items ?? [];
    // 默认选中最新轮次并加载明细
    if (!activeSession.value && sessions.value.length > 0) {
      activeSession.value = sessions.value[0]!.id;
      void fetchCheckinRecords();
    }
  } catch (e: any) {
    ElMessage.error(e?.message || '加载签到轮次失败');
  } finally {
    cLoading.value = false;
  }
}

const crLoading = ref(false);
const checkinRecords = ref<RoomCheckinRecord[]>([]);
const crTotal = ref(0);
const crPage = ref(1);
const crPageSize = ref(20);
const onlyMissing = ref(false);

async function fetchCheckinRecords() {
  if (!activeSession.value) return;
  crLoading.value = true;
  try {
    const res = await listRoomCheckinRecords(roomId, {
      sessionId: activeSession.value,
      page: crPage.value,
      pageSize: crPageSize.value,
      onlyMissing: onlyMissing.value
    });
    checkinRecords.value = res.items ?? [];
    crTotal.value = res.total ?? 0;
  } catch (e: any) {
    ElMessage.error(e?.message || '加载签到明细失败');
  } finally {
    crLoading.value = false;
  }
}

function selectSession(id: string) {
  activeSession.value = id;
  crPage.value = 1;
  void fetchCheckinRecords();
}

/** 出勤率：分母 0 → —（需求 §1.3 口径） */
function rateText(rate: number | null) {
  if (rate === null) return '—';
  return `${(rate * 100).toFixed(1)}%`;
}

function methodText(method: number) {
  if (method === 2) return '补签';
  if (method === 1) return '正常';
  return '未签';
}

function goBack() {
  router.push('/admin/live/list');
}

onMounted(() => {
  if (!roomId) {
    ElMessage.error('缺少房间 ID');
    router.push('/admin/live/list');
    return;
  }
  fetchBase();
});
</script>

<template>
  <div v-loading="loading" class="admin-live-detail">
    <div class="detail-header">
      <el-button @click="goBack">返回列表</el-button>
      <span class="detail-title">{{ detail?.title ?? '课堂详情' }}</span>
      <el-tag v-if="detail" :type="ROOM_STATUS[detail.status]?.type ?? 'info'" size="small">
        {{ ROOM_STATUS[detail.status]?.label ?? detail.status }}
      </el-tag>
    </div>

    <el-tabs v-if="detail" v-model="activeTab" @tab-change="handleTabChange">
      <!-- C2 基础信息 -->
      <el-tab-pane label="基础信息" name="base">
        <el-descriptions :column="2" border>
          <el-descriptions-item label="房间名">{{ detail.title }}</el-descriptions-item>
          <el-descriptions-item label="主讲人">{{ detail.speakerName }}</el-descriptions-item>
          <el-descriptions-item label="房间号">{{ detail.joinCode }}</el-descriptions-item>
          <el-descriptions-item label="房间 ID">
            <span class="mono">{{ detail.roomId }}</span>
          </el-descriptions-item>
          <el-descriptions-item label="计划/开始时间">
            {{ formatTime(detail.startTime) }}
          </el-descriptions-item>
          <el-descriptions-item label="时长">{{ detail.duration }}s</el-descriptions-item>
          <el-descriptions-item label="当前在线">{{ detail.liveNums }}</el-descriptions-item>
          <el-descriptions-item label="创建时间">
            {{ formatTime(detail.createdAt) }}
          </el-descriptions-item>
        </el-descriptions>
      </el-tab-pane>

      <!-- C3 参与人 -->
      <el-tab-pane label="参与人" name="participants" lazy>
        <div class="tab-toolbar">
          <el-input
            v-model="pKeyword"
            placeholder="搜索用户名 / 用户 ID"
            clearable
            style="width: 240px"
            @keyup.enter="((pPage = 1), fetchParticipants())"
          />
          <el-button type="primary" @click="((pPage = 1), fetchParticipants())">查询</el-button>
        </div>
        <el-table v-loading="pLoading" :data="participants" stripe border>
          <el-table-column prop="username" label="用户" min-width="140" show-overflow-tooltip />
          <el-table-column label="角色" width="90">
            <template #default="{ row }">
              <el-tag :type="(row as RoomParticipant).role === 1 ? 'warning' : 'info'" size="small">
                {{ roleLabel((row as RoomParticipant).role) }}
              </el-tag>
            </template>
          </el-table-column>
          <el-table-column label="首次入房" width="180">
            <template #default="{ row }">
              {{ formatTime((row as RoomParticipant).firstJoin) }}
            </template>
          </el-table-column>
          <el-table-column label="最后离开" width="180">
            <template #default="{ row }">
              {{ formatTime((row as RoomParticipant).lastLeave) }}
            </template>
          </el-table-column>
          <el-table-column label="当前在线" width="100">
            <template #default="{ row }">
              <el-tag :type="(row as RoomParticipant).online ? 'success' : 'info'" size="small">
                {{ (row as RoomParticipant).online ? '在线' : '离线' }}
              </el-tag>
            </template>
          </el-table-column>
        </el-table>
        <el-pagination
          v-model:current-page="pPage"
          v-model:page-size="pPageSize"
          :total="pTotal"
          :page-sizes="[20, 50, 100]"
          layout="total, sizes, prev, pager, next, jumper"
          style="margin-top: 16px; justify-content: flex-end"
          @current-change="fetchParticipants"
          @size-change="fetchParticipants"
        />
      </el-tab-pane>

      <!-- C4/C5 进出房与时长 -->
      <el-tab-pane label="进出房与时长" name="watch" lazy>
        <h4 class="section-title">观看时长汇总（C5）</h4>
        <div class="tab-toolbar">
          <el-select v-model="sSort" style="width: 180px" @change="((sPage = 1), fetchSummary())">
            <el-option label="按累计时长排序" value="seconds" />
            <el-option label="按观看次数排序" value="sessions" />
          </el-select>
          <el-button type="primary" @click="((sPage = 1), fetchSummary())">刷新</el-button>
        </div>
        <el-table v-loading="sLoading" :data="summaries" stripe border>
          <el-table-column prop="username" label="用户" min-width="140" show-overflow-tooltip />
          <el-table-column label="累计时长" width="140">
            <template #default="{ row }">
              {{ formatDuration((row as RoomWatchSummary).seconds) }}
            </template>
          </el-table-column>
          <el-table-column label="观看次数" width="110">
            <template #default="{ row }"> {{ (row as RoomWatchSummary).sessions }} 次 </template>
          </el-table-column>
          <el-table-column label="是否在线" width="100">
            <template #default="{ row }">
              <el-tag :type="(row as RoomWatchSummary).online ? 'success' : 'info'" size="small">
                {{ (row as RoomWatchSummary).online ? '在线' : '离线' }}
              </el-tag>
            </template>
          </el-table-column>
        </el-table>
        <el-pagination
          v-model:current-page="sPage"
          v-model:page-size="sPageSize"
          :total="sTotal"
          :page-sizes="[20, 50, 100]"
          layout="total, sizes, prev, pager, next, jumper"
          style="margin-top: 16px; justify-content: flex-end"
          @current-change="fetchSummary"
          @size-change="fetchSummary"
        />

        <h4 class="section-title">进出房记录（C4）</h4>
        <div class="tab-toolbar">
          <el-input
            v-model="rKeyword"
            placeholder="搜索用户名 / 用户 ID"
            clearable
            style="width: 240px"
            @keyup.enter="((rPage = 1), fetchRecords())"
          />
          <el-date-picker
            v-model="rDateRange"
            type="datetimerange"
            range-separator="至"
            start-placeholder="进入开始时间"
            end-placeholder="进入结束时间"
            style="width: 340px"
          />
          <el-button type="primary" @click="((rPage = 1), fetchRecords())">查询</el-button>
          <el-button @click="((rDateRange = null), (rKeyword = ''), (rPage = 1), fetchRecords())">
            重置
          </el-button>
        </div>
        <el-table v-loading="rLoading" :data="records" stripe border>
          <el-table-column prop="username" label="用户" min-width="140" show-overflow-tooltip />
          <el-table-column label="进入时间" width="180">
            <template #default="{ row }">
              {{ formatTime((row as RoomWatchRecord).joinedAt) }}
            </template>
          </el-table-column>
          <el-table-column label="离开时间" width="180">
            <template #default="{ row }">
              {{
                (row as RoomWatchRecord).leftAt
                  ? formatTime((row as RoomWatchRecord).leftAt)
                  : '未离开'
              }}
            </template>
          </el-table-column>
          <el-table-column label="单次时长" width="130">
            <template #default="{ row }">
              {{ formatDuration((row as RoomWatchRecord).seconds) }}
            </template>
          </el-table-column>
        </el-table>
        <el-pagination
          v-model:current-page="rPage"
          v-model:page-size="rPageSize"
          :total="rTotal"
          :page-sizes="[20, 50, 100]"
          layout="total, sizes, prev, pager, next, jumper"
          style="margin-top: 16px; justify-content: flex-end"
          @current-change="fetchRecords"
          @size-change="fetchRecords"
        />
      </el-tab-pane>

      <!-- C6/C7 签到轮次与明细 -->
      <el-tab-pane label="签到" name="checkin" lazy>
        <h4 class="section-title">签到轮次（C6）</h4>
        <el-table
          v-loading="cLoading"
          :data="sessions"
          stripe
          border
          highlight-current-row
          @current-change="(row: RoomCheckinSession | null) => row && selectSession(row.id)"
        >
          <el-table-column label="发起人" width="120">
            <template #default="{ row }">
              {{ (row as RoomCheckinSession).teacherName }}
            </template>
          </el-table-column>
          <el-table-column label="发起时间" width="180">
            <template #default="{ row }">
              {{ formatTime((row as RoomCheckinSession).startedAt) }}
            </template>
          </el-table-column>
          <el-table-column label="截止时间" width="180">
            <template #default="{ row }">
              {{ formatTime((row as RoomCheckinSession).deadlineAt) }}
            </template>
          </el-table-column>
          <el-table-column label="应到" width="80">
            <template #default="{ row }">
              {{ (row as RoomCheckinSession).attendeeCount }}
            </template>
          </el-table-column>
          <el-table-column label="实到" width="80">
            <template #default="{ row }">
              {{ (row as RoomCheckinSession).attendedCount }}
            </template>
          </el-table-column>
          <el-table-column label="已签(含分母外)" width="130">
            <template #default="{ row }">
              {{ (row as RoomCheckinSession).signedCount }}
            </template>
          </el-table-column>
          <el-table-column label="出勤率" width="100">
            <template #default="{ row }">
              {{ rateText((row as RoomCheckinSession).attendanceRate) }}
            </template>
          </el-table-column>
          <el-table-column label="补签" width="90">
            <template #default="{ row }">
              <el-tag
                :type="(row as RoomCheckinSession).makeupOpen ? 'warning' : 'info'"
                size="small"
              >
                {{ (row as RoomCheckinSession).makeupOpen ? '已开启' : '未开启' }}
              </el-tag>
            </template>
          </el-table-column>
          <el-table-column label="状态" width="90">
            <template #default="{ row }">
              <el-tag :type="(row as RoomCheckinSession).endedAt ? 'info' : 'success'" size="small">
                {{ (row as RoomCheckinSession).endedAt ? '已结束' : '进行中' }}
              </el-tag>
            </template>
          </el-table-column>
        </el-table>

        <template v-if="activeSession">
          <h4 class="section-title">签到明细（C7）</h4>
          <div class="tab-toolbar">
            <el-checkbox v-model="onlyMissing" @change="((crPage = 1), fetchCheckinRecords())">
              仅未签
            </el-checkbox>
            <el-button type="primary" @click="((crPage = 1), fetchCheckinRecords())">
              刷新
            </el-button>
          </div>
          <el-table v-loading="crLoading" :data="checkinRecords" stripe border>
            <el-table-column prop="username" label="用户" min-width="140" show-overflow-tooltip />
            <el-table-column label="是否应到" width="100">
              <template #default="{ row }">
                <el-tag
                  :type="(row as RoomCheckinRecord).inDenominator ? 'info' : 'warning'"
                  size="small"
                >
                  {{ (row as RoomCheckinRecord).inDenominator ? '应到' : '分母外' }}
                </el-tag>
              </template>
            </el-table-column>
            <el-table-column label="是否签到" width="100">
              <template #default="{ row }">
                <el-tag
                  :type="(row as RoomCheckinRecord).signed ? 'success' : 'danger'"
                  size="small"
                >
                  {{ (row as RoomCheckinRecord).signed ? '已签' : '未签' }}
                </el-tag>
              </template>
            </el-table-column>
            <el-table-column label="方式" width="90">
              <template #default="{ row }">
                {{ methodText((row as RoomCheckinRecord).method) }}
              </template>
            </el-table-column>
            <el-table-column label="签到时间" width="180">
              <template #default="{ row }">
                {{
                  (row as RoomCheckinRecord).respondedAt
                    ? formatTime((row as RoomCheckinRecord).respondedAt)
                    : '—'
                }}
              </template>
            </el-table-column>
          </el-table>
          <el-pagination
            v-model:current-page="crPage"
            v-model:page-size="crPageSize"
            :total="crTotal"
            :page-sizes="[20, 50, 100]"
            layout="total, sizes, prev, pager, next, jumper"
            style="margin-top: 16px; justify-content: flex-end"
            @current-change="fetchCheckinRecords"
            @size-change="fetchCheckinRecords"
          />
        </template>
        <el-empty v-else-if="!cLoading && sessions.length === 0" description="该课堂暂无签到轮次" />
      </el-tab-pane>

      <!-- C9 教学资产（P1a-11）：录像 + 课件；板书快照为 P2 -->
      <el-tab-pane label="教学资产" name="assets" lazy>
        <div v-loading="assetsLoading">
          <h4 class="section-title">录像（{{ recordings.length }}）</h4>
          <el-table :data="recordings" stripe border size="small">
            <el-table-column label="文件" min-width="220" show-overflow-tooltip>
              <template #default="{ row }">
                {{ (row as RecordingItem).fileName }}
              </template>
            </el-table-column>
            <el-table-column label="时长" width="90">
              <template #default="{ row }">
                {{ Math.floor((row as RecordingItem).duration / 60) }}:{{
                  String(Math.floor((row as RecordingItem).duration % 60)).padStart(2, '0')
                }}
              </template>
            </el-table-column>
            <el-table-column label="上传时间" width="180">
              <template #default="{ row }">
                {{ formatTime((row as RecordingItem).createdAt) }}
              </template>
            </el-table-column>
            <el-table-column label="操作" width="90">
              <template #default="{ row }">
                <el-button size="small" type="primary" link @click="gotoRecordings">
                  录像列表
                </el-button>
              </template>
            </el-table-column>
          </el-table>
          <el-empty v-if="recordings.length === 0" description="暂无录像" :image-size="60" />

          <h4 class="section-title" style="margin-top: 20px">课件（{{ coursewares.length }}）</h4>
          <el-table :data="coursewares" stripe border size="small">
            <el-table-column label="文件名" min-width="220" show-overflow-tooltip>
              <template #default="{ row }">
                {{ (row as CoursewareItem).filename }}
                <span class="readonly"> .{{ (row as CoursewareItem).filext }} </span>
              </template>
            </el-table-column>
            <el-table-column label="大小" width="100">
              <template #default="{ row }">
                {{ formatSize((row as CoursewareItem).filesize) }}
              </template>
            </el-table-column>
            <el-table-column label="上传人" width="120">
              <template #default="{ row }">
                {{ (row as CoursewareItem).uploader }}
              </template>
            </el-table-column>
            <el-table-column label="上传时间" width="180">
              <template #default="{ row }">
                {{ formatTime((row as CoursewareItem).createdAt) }}
              </template>
            </el-table-column>
            <el-table-column label="操作" width="90">
              <template #default>
                <el-button size="small" type="primary" link @click="gotoCoursewares">
                  课件列表
                </el-button>
              </template>
            </el-table-column>
          </el-table>
          <el-empty v-if="coursewares.length === 0" description="暂无课件" :image-size="60" />
        </div>
      </el-tab-pane>
    </el-tabs>
  </div>
</template>

<style scoped>
.admin-live-detail {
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

.tab-toolbar {
  display: flex;
  gap: 12px;
  margin-bottom: 16px;
  flex-wrap: wrap;
}

.section-title {
  margin: 8px 0 12px;
  font-size: 14px;
  font-weight: 600;
}

.mono {
  font-family: monospace;
  font-size: 13px;
}

.readonly {
  color: #909399;
  font-size: 12px;
}
</style>
