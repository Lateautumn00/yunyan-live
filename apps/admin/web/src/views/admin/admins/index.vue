<script setup lang="ts">
import { ref, onMounted } from 'vue';
import { ElMessage, ElMessageBox, type FormInstance, type FormRules } from 'element-plus';
import {
  listAdmins,
  createAdmin,
  updateAdminRole,
  setAdminStatus,
  resetAdminPassword,
  deleteAdmin,
  type AdminItem
} from '@/api/admin';
import { useUserStoreHook } from '@/store/modules/user';

defineOptions({ name: 'AdminAdminsList' });

const userStore = useUserStoreHook();

const loading = ref(false);
const tableData = ref<AdminItem[]>([]);
const total = ref(0);
const keyword = ref('');
const page = ref(1);
const pageSize = ref(20);

const dialogVisible = ref(false);
const formRef = ref<FormInstance>();
const submitting = ref(false);
const form = ref({
  username: '',
  email: '',
  password: '',
  role: 2 as 1 | 2
});

const rules: FormRules = {
  username: [
    { required: true, message: '请输入用户名', trigger: 'blur' },
    { min: 3, max: 100, message: '用户名需3-100位', trigger: 'blur' },
    {
      pattern: /^[a-zA-Z0-9_.-]+$/,
      message: '仅允许字母、数字、_ . -',
      trigger: 'blur'
    }
  ],
  password: [
    { required: true, message: '请输入密码', trigger: 'blur' },
    {
      validator: (_rule, value, callback) => {
        const v = String(value ?? '');
        if (v.length < 10 || v.length > 128 || !/[A-Za-z]/.test(v) || !/\d/.test(v)) {
          callback(new Error('密码需10-128位且同时包含字母和数字'));
        } else {
          callback();
        }
      },
      trigger: 'blur'
    }
  ],
  email: [
    {
      validator: (_rule, value, callback) => {
        const v = String(value ?? '');
        if (v && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) {
          callback(new Error('邮箱格式不正确'));
        } else {
          callback();
        }
      },
      trigger: 'blur'
    }
  ]
};

const isSelf = (row: AdminItem) => row.username === userStore.username;

async function fetchAdmins() {
  loading.value = true;
  try {
    const res = await listAdmins({
      page: page.value,
      pageSize: pageSize.value,
      keyword: keyword.value
    });
    if (res && res.items) {
      tableData.value = res.items;
      total.value = res.total ?? 0;
    }
  } catch (e: any) {
    ElMessage.error(e?.message || '加载管理员列表失败');
  } finally {
    loading.value = false;
  }
}

function handleSearch() {
  page.value = 1;
  fetchAdmins();
}

function openCreate() {
  form.value = { username: '', email: '', password: '', role: 2 };
  dialogVisible.value = true;
}

async function submitCreate() {
  if (!formRef.value) return;
  await formRef.value.validate();
  submitting.value = true;
  try {
    await createAdmin({
      username: form.value.username,
      email: form.value.email || undefined,
      password: form.value.password,
      role: form.value.role
    });
    ElMessage.success('管理员已创建');
    dialogVisible.value = false;
    fetchAdmins();
  } catch (e: any) {
    if (e?.response?.status !== 400) ElMessage.error(e?.message || '创建失败');
  } finally {
    submitting.value = false;
  }
}

async function handleRoleChange(row: AdminItem, role: number) {
  if (row.role === role) return;
  const warn = isSelf(row) ? '修改自己的角色会立即退出登录，确认继续？' : '确认修改该管理员角色？';
  await ElMessageBox.confirm(warn, '提示', {
    confirmButtonText: '确认',
    cancelButtonText: '取消',
    type: 'warning'
  });
  await updateAdminRole(row.id, role);
  ElMessage.success('角色已更新');
  if (isSelf(row)) {
    userStore.logOut();
    return;
  }
  fetchAdmins();
}

async function handleStatusChange(row: AdminItem) {
  const next = row.status === 'active' ? 'disabled' : 'active';
  const warn =
    next === 'disabled'
      ? isSelf(row)
        ? '停用自己的账号会立即退出登录，确认继续？'
        : '确认停用该管理员？其已签发的 token 将立即失效。'
      : '确认启用该管理员？';
  await ElMessageBox.confirm(warn, '提示', {
    confirmButtonText: '确认',
    cancelButtonText: '取消',
    type: 'warning'
  });
  await setAdminStatus(row.id, next);
  ElMessage.success(next === 'disabled' ? '已停用' : '已启用');
  if (isSelf(row)) {
    userStore.logOut();
    return;
  }
  fetchAdmins();
}

async function handleResetPassword(row: AdminItem) {
  if (row.role === 1) {
    ElMessage.warning('超级管理员密码只能本人在「账号设置」中修改');
    return;
  }
  const { value } = await ElMessageBox.prompt('为该管理员设置新密码', '重置密码', {
    confirmButtonText: '确认重置',
    cancelButtonText: '取消',
    inputValidator: (v: string) =>
      (v.length >= 10 && v.length <= 128 && /[A-Za-z]/.test(v) && /\d/.test(v)) ||
      '密码需10-128位且同时包含字母和数字'
  });
  await resetAdminPassword(row.id, value);
  ElMessage.success('密码已重置，该管理员需重新登录');
}

async function handleDelete(row: AdminItem) {
  if (isSelf(row)) {
    ElMessage.warning('不能删除自己的账号');
    return;
  }
  const { value } = await ElMessageBox.prompt(
    `删除后不可恢复，输入用户名 ${row.username} 确认`,
    '删除管理员',
    {
      confirmButtonText: '确认删除',
      cancelButtonText: '取消',
      type: 'error',
      inputValidator: (v: string) => v === row.username || '用户名不匹配'
    }
  );
  await deleteAdmin(row.id);
  ElMessage.success(`已删除 ${value}`);
  fetchAdmins();
}

function roleLabel(role: number) {
  return role === 1 ? '超管' : '运营';
}

function roleColor(role: number) {
  return role === 1 ? 'danger' : 'info';
}

onMounted(fetchAdmins);
</script>

<template>
  <div class="admin-admins-list">
    <div class="search-bar">
      <el-input
        v-model="keyword"
        placeholder="搜索用户名"
        clearable
        style="width: 240px"
        @keyup.enter="handleSearch"
      />
      <el-button type="primary" @click="handleSearch"> 搜索 </el-button>
      <el-button @click="fetchAdmins"> 刷新 </el-button>
      <el-button type="success" @click="openCreate"> 新建管理员 </el-button>
    </div>

    <el-table v-loading="loading" :data="tableData" stripe border>
      <el-table-column prop="username" label="用户名" min-width="140" show-overflow-tooltip />
      <el-table-column prop="email" label="邮箱" min-width="180" show-overflow-tooltip />
      <el-table-column label="角色" width="90">
        <template #default="{ row }">
          <el-tag :type="roleColor(row.role)">{{ roleLabel(row.role) }}</el-tag>
        </template>
      </el-table-column>
      <el-table-column label="状态" width="90">
        <template #default="{ row }">
          <el-tag :type="row.status === 'active' ? 'success' : 'danger'">
            {{ row.status === 'active' ? '启用' : '停用' }}
          </el-tag>
        </template>
      </el-table-column>
      <el-table-column label="最后登录" width="180">
        <template #default="{ row }">{{ row.lastLoginAt || '-' }}</template>
      </el-table-column>
      <el-table-column label="创建时间" width="180">
        <template #default="{ row }">{{ row.createdAt || '-' }}</template>
      </el-table-column>
      <el-table-column label="操作" width="330" fixed="right">
        <template #default="{ row }">
          <el-dropdown
            :disabled="isSelf(row as AdminItem)"
            @command="(cmd: unknown) => handleRoleChange(row as AdminItem, Number(cmd))"
          >
            <el-button size="small" type="primary">
              角色<el-icon class="el-icon--right">
                <arrow-down />
              </el-icon>
            </el-button>
            <template #dropdown>
              <el-dropdown-menu>
                <el-dropdown-item :command="1"> 超管 </el-dropdown-item>
                <el-dropdown-item :command="2"> 运营 </el-dropdown-item>
              </el-dropdown-menu>
            </template>
          </el-dropdown>
          <el-button
            size="small"
            :type="row.status === 'active' ? 'warning' : 'success'"
            @click="handleStatusChange(row as AdminItem)"
          >
            {{ row.status === 'active' ? '停用' : '启用' }}
          </el-button>
          <el-button
            v-if="row.role !== 1 && !isSelf(row as AdminItem)"
            size="small"
            @click="handleResetPassword(row as AdminItem)"
          >
            重置密码
          </el-button>
          <el-button
            v-if="!isSelf(row as AdminItem)"
            size="small"
            type="danger"
            @click="handleDelete(row as AdminItem)"
          >
            删除
          </el-button>
        </template>
      </el-table-column>
    </el-table>

    <el-pagination
      v-model:current-page="page"
      v-model:page-size="pageSize"
      :total="total"
      :page-sizes="[20, 50, 100]"
      layout="total, sizes, prev, pager, next, jumper"
      style="margin-top: 16px; justify-content: flex-end"
      @current-change="fetchAdmins"
      @size-change="fetchAdmins"
    />

    <el-dialog v-model="dialogVisible" title="新建管理员" width="480px">
      <el-form ref="formRef" :model="form" :rules="rules" label-width="80px">
        <el-form-item label="用户名" prop="username">
          <el-input v-model="form.username" placeholder="3-100位字母数字_.-" clearable />
        </el-form-item>
        <el-form-item label="邮箱" prop="email">
          <el-input v-model="form.email" placeholder="选填" clearable />
        </el-form-item>
        <el-form-item label="密码" prop="password">
          <el-input
            v-model="form.password"
            type="password"
            show-password
            placeholder="10-128位，含字母和数字"
          />
        </el-form-item>
        <el-form-item label="角色" prop="role">
          <el-radio-group v-model="form.role">
            <el-radio :value="1">超管</el-radio>
            <el-radio :value="2">运营</el-radio>
          </el-radio-group>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="dialogVisible = false">取消</el-button>
        <el-button type="primary" :loading="submitting" @click="submitCreate">创建</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.admin-admins-list {
  padding: 16px;
}

.search-bar {
  display: flex;
  gap: 12px;
  margin-bottom: 16px;
  flex-wrap: wrap;
}
</style>
