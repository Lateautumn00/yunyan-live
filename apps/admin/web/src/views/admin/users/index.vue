<script setup lang="ts">
import { ref, onMounted, computed } from 'vue';
import { useRoute } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import {
  listUsers,
  banUser,
  unbanUser,
  setUserRole,
  forceOffline,
  type UserItem
} from '@/api/admin';
import { useUserStoreHook } from '@/store/modules/user';

defineOptions({ name: 'AdminUserList' });

const route = useRoute();
const userStore = useUserStoreHook();
const isSuperAdmin = computed(() => userStore.roles.includes('admin'));

const loading = ref(false);
const tableData = ref<UserItem[]>([]);
const total = ref(0);
const keyword = ref('');
const roleFilter = ref<number | undefined>();
const statusFilter = ref<string>('');
const emailDomain = ref('');
const onlineFilter = ref<string>('');
const dateRange = ref<[number, number] | null>(null);
const page = ref(1);
const pageSize = ref(20);

async function fetchUsers() {
  loading.value = true;
  try {
    const res = await listUsers({
      page: page.value,
      pageSize: pageSize.value,
      keyword: keyword.value,
      role: roleFilter.value,
      status: statusFilter.value || undefined,
      emailDomain: emailDomain.value.trim() || undefined,
      online: onlineFilter.value || undefined,
      createdFrom: dateRange.value?.[0],
      createdTo: dateRange.value?.[1]
    });
    if (res && res.items) {
      tableData.value = res.items;
      total.value = res.total ?? 0;
    }
  } catch (e: any) {
    ElMessage.error(e?.message || '加载用户列表失败');
  } finally {
    loading.value = false;
  }
}

function handleSearch() {
  page.value = 1;
  fetchUsers();
}

function handleReset() {
  keyword.value = '';
  roleFilter.value = undefined;
  statusFilter.value = '';
  emailDomain.value = '';
  onlineFilter.value = '';
  dateRange.value = null;
  page.value = 1;
  fetchUsers();
}

function handlePageChange() {
  fetchUsers();
}

/** 在线状态列：null = Redis 不可用 → 「暂不可用」而非「离线」 */
function onlineText(row: { online?: boolean | null }) {
  if (row.online === null || row.online === undefined) return '暂不可用';
  return row.online ? '在线' : '离线';
}

async function handleBan(user: UserItem) {
  try {
    // A5：封禁原因全站必填
    const { value: reason } = await ElMessageBox.prompt('封禁原因（必填）', '封禁用户', {
      confirmButtonText: '确认封禁',
      cancelButtonText: '取消',
      inputPlaceholder: '违规、骚扰等',
      inputValidator: (v: string) => (v && v.trim() ? true : '原因不能为空')
    });
    await banUser(user.id, reason.trim());
    ElMessage.success('封禁成功');
    fetchUsers();
  } catch {
    // 用户取消
  }
}

async function handleUnban(user: UserItem) {
  await ElMessageBox.confirm('确认解除该用户的封禁？', '提示', {
    confirmButtonText: '确认',
    cancelButtonText: '取消',
    type: 'warning'
  });
  await unbanUser(user.id);
  ElMessage.success('已解除封禁');
  fetchUsers();
}

async function handleRoleChange(user: UserItem, role: number) {
  await setUserRole(user.id, role);
  ElMessage.success('角色已更新');
  fetchUsers();
}

/** U6 强制下线：二次确认 + 原因必填；失败（如 503 会话服务不可用）如实提示，不当成功 */
async function handleOffline(user: UserItem) {
  let reason = '';
  try {
    await ElMessageBox.prompt('请输入下线原因（必填）', '强制下线确认', {
      confirmButtonText: '确认下线',
      cancelButtonText: '取消',
      inputValidator: (v: string) => (v && v.trim() ? true : '原因不能为空'),
      type: 'warning'
    }).then(v => {
      reason = v.value.trim();
    });
  } catch {
    return; // 用户取消
  }
  try {
    const res = await forceOffline(user.id, reason);
    ElMessage.success(
      res?.data?.hadSession === false ? '已执行（目标当前无有效会话）' : '已强制下线'
    );
    fetchUsers();
  } catch (e: any) {
    ElMessage.error(e?.message || '下线失败：会话服务暂不可用');
  }
}

function roleLabel(role: number) {
  return role === 1 ? '教师' : '学生';
}

function roleColor(role: number) {
  return role === 1 ? 'warning' : 'info';
}

onMounted(() => {
  // W1 下钻：?filter=today 初始化注册时间窗为今日
  if (route.query.filter === 'today') {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    dateRange.value = [start.getTime(), Date.now()];
  }
  fetchUsers();
});
</script>

<template>
  <div class="admin-user-list">
    <!-- 搜索栏 -->
    <div class="search-bar">
      <el-input
        v-model="keyword"
        placeholder="搜索用户名 / 邮箱"
        clearable
        style="width: 200px"
        @keyup.enter="handleSearch"
      />
      <el-select v-model="roleFilter" placeholder="角色" clearable style="width: 110px">
        <el-option label="教师" :value="1" />
        <el-option label="学生" :value="2" />
      </el-select>
      <el-select v-model="statusFilter" placeholder="状态" clearable style="width: 110px">
        <el-option label="正常" value="active" />
        <el-option label="已封禁" value="banned" />
      </el-select>
      <el-select v-model="onlineFilter" placeholder="在线状态" clearable style="width: 120px">
        <el-option label="在线" value="1" />
        <el-option label="离线" value="0" />
      </el-select>
      <el-input
        v-model="emailDomain"
        placeholder="邮箱域，如 example.com"
        clearable
        style="width: 190px"
        @keyup.enter="handleSearch"
      />
      <el-date-picker
        v-model="dateRange"
        type="datetimerange"
        range-separator="至"
        start-placeholder="注册开始时间"
        end-placeholder="注册结束时间"
        style="width: 340px"
      />
      <el-button type="primary" @click="handleSearch"> 搜索 </el-button>
      <el-button @click="handleReset"> 重置 </el-button>
      <el-button @click="fetchUsers"> 刷新 </el-button>
    </div>

    <!-- 用户表格 -->
    <el-table v-loading="loading" :data="tableData" stripe border>
      <el-table-column prop="id" label="ID" width="280" show-overflow-tooltip />
      <el-table-column prop="username" label="用户名" min-width="120" />
      <el-table-column prop="email" label="邮箱" min-width="180" />
      <el-table-column label="角色" width="100">
        <template #default="{ row }">
          <el-tag :type="roleColor(row.role)">
            {{ roleLabel(row.role) }}
          </el-tag>
        </template>
      </el-table-column>
      <el-table-column label="状态" width="100">
        <template #default="{ row }">
          <el-tag :type="row.status === 'banned' ? 'danger' : 'success'">
            {{ row.status === 'banned' ? '已封禁' : '正常' }}
          </el-tag>
        </template>
      </el-table-column>
      <el-table-column label="在线" width="90">
        <template #default="{ row }">
          <el-tag
            :type="row.online === true ? 'success' : row.online === false ? 'info' : 'warning'"
          >
            {{ onlineText(row) }}
          </el-tag>
        </template>
      </el-table-column>
      <el-table-column prop="createdAt" label="注册时间" width="180" />
      <el-table-column v-if="isSuperAdmin" label="操作" width="270">
        <template #default="{ row }">
          <template v-if="row.status !== 'banned'">
            <el-button size="small" type="danger" @click="handleBan(row as UserItem)">
              封禁
            </el-button>
          </template>
          <template v-else>
            <el-button size="small" type="success" @click="handleUnban(row as UserItem)">
              解封
            </el-button>
          </template>
          <!-- U6 强制下线：仅在线行展示（离线无会话可踢） -->
          <el-button
            v-if="row.online === true"
            size="small"
            type="warning"
            @click="handleOffline(row as UserItem)"
          >
            下线
          </el-button>
          <el-dropdown @command="(cmd: unknown) => handleRoleChange(row as UserItem, Number(cmd))">
            <el-button size="small" type="primary">
              切换角色<el-icon class="el-icon--right">
                <arrow-down />
              </el-icon>
            </el-button>
            <template #dropdown>
              <el-dropdown-menu>
                <el-dropdown-item :command="1"> 教师 </el-dropdown-item>
                <el-dropdown-item :command="2"> 学生 </el-dropdown-item>
              </el-dropdown-menu>
            </template>
          </el-dropdown>
        </template>
      </el-table-column>
    </el-table>

    <!-- 分页 -->
    <el-pagination
      v-model:current-page="page"
      v-model:page-size="pageSize"
      :total="total"
      :page-sizes="[20, 50, 100]"
      layout="total, sizes, prev, pager, next, jumper"
      style="margin-top: 16px; justify-content: flex-end"
      @current-change="handlePageChange"
      @size-change="handlePageChange"
    />
  </div>
</template>

<style scoped>
.admin-user-list {
  padding: 16px;
}

.search-bar {
  display: flex;
  gap: 12px;
  margin-bottom: 16px;
  flex-wrap: wrap;
}
</style>
