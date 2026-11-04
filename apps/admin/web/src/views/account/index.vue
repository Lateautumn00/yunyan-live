<script setup lang="ts">
import { ref, onMounted, computed, reactive } from 'vue';
import { ElMessage, type FormInstance, type FormRules } from 'element-plus';
import { getAdminMe, changeMyPassword } from '@/api/admin';
import { useUserStoreHook } from '@/store/modules/user';
import { setToken } from '@/utils/auth';

defineOptions({ name: 'AccountSettings' });

const userStore = useUserStoreHook();

const loading = ref(false);
const submitting = ref(false);
const me = ref<{
  id: string;
  username: string;
  email: string;
  role: number;
  status: string;
  lastLoginAt?: string;
  createdAt?: string;
} | null>(null);

const formRef = ref<FormInstance>();
const form = reactive({ oldPassword: '', newPassword: '', confirmPassword: '' });

const rules: FormRules = {
  oldPassword: [{ required: true, message: '请输入当前密码', trigger: 'blur' }],
  newPassword: [
    { required: true, message: '请输入新密码', trigger: 'blur' },
    {
      validator: (_rule, value, callback) => {
        const v = String(value ?? '');
        if (v.length < 10 || v.length > 128 || !/[A-Za-z]/.test(v) || !/\d/.test(v)) {
          callback(new Error('密码需10-128位且同时包含字母和数字'));
        } else if (v === form.oldPassword) {
          callback(new Error('新密码不能与当前密码相同'));
        } else {
          callback();
        }
      },
      trigger: 'blur'
    }
  ],
  confirmPassword: [
    { required: true, message: '请再次输入新密码', trigger: 'blur' },
    {
      validator: (_rule, value, callback) => {
        callback(value === form.newPassword ? undefined : new Error('两次输入的密码不一致'));
      },
      trigger: 'blur'
    }
  ]
};

const roleLabel = computed(() => (me.value?.role === 1 ? '超级管理员' : '运营'));

async function fetchMe() {
  loading.value = true;
  try {
    me.value = await getAdminMe();
  } catch (e: any) {
    ElMessage.error(e?.message || '加载账号信息失败');
  } finally {
    loading.value = false;
  }
}

async function submit() {
  if (!formRef.value) return;
  await formRef.value.validate();
  submitting.value = true;
  try {
    const res = await changeMyPassword(form.oldPassword, form.newPassword);
    if (res?.token) {
      const roleLabelValue = res.admin.role === 1 ? 'admin' : 'operator';
      setToken({
        accessToken: res.token,
        expires: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
        refreshToken: '',
        username: res.admin.username,
        roles: [roleLabelValue],
        permissions: res.admin.role === 1 ? ['*:*:*'] : ['admin:read']
      });
      userStore.SET_ROLES([roleLabelValue]);
      ElMessage.success('密码已修改，请使用新密码的登录态继续使用');
      form.oldPassword = '';
      form.newPassword = '';
      form.confirmPassword = '';
      formRef.value?.resetFields();
      fetchMe();
    }
  } catch (e: any) {
    if (e?.response?.status !== 400) ElMessage.error(e?.message || '修改失败');
  } finally {
    submitting.value = false;
  }
}

onMounted(fetchMe);
</script>

<template>
  <div v-loading="loading" class="account-settings">
    <el-card class="info-card" shadow="never">
      <template #header>账号信息</template>
      <el-descriptions :column="2" border>
        <el-descriptions-item label="用户名">{{ me?.username || '-' }}</el-descriptions-item>
        <el-descriptions-item label="角色">{{ roleLabel }}</el-descriptions-item>
        <el-descriptions-item label="邮箱">{{ me?.email || '-' }}</el-descriptions-item>
        <el-descriptions-item label="状态">
          {{ me?.status === 'active' ? '正常' : '停用' }}
        </el-descriptions-item>
        <el-descriptions-item label="最后登录">{{ me?.lastLoginAt || '-' }}</el-descriptions-item>
        <el-descriptions-item label="创建时间">{{ me?.createdAt || '-' }}</el-descriptions-item>
      </el-descriptions>
    </el-card>

    <el-card class="pwd-card" shadow="never">
      <template #header>修改密码</template>
      <el-form
        ref="formRef"
        :model="form"
        :rules="rules"
        label-width="100px"
        style="max-width: 420px"
      >
        <el-form-item label="当前密码" prop="oldPassword">
          <el-input v-model="form.oldPassword" type="password" show-password clearable />
        </el-form-item>
        <el-form-item label="新密码" prop="newPassword">
          <el-input
            v-model="form.newPassword"
            type="password"
            show-password
            placeholder="10-128位，含字母和数字"
            clearable
          />
        </el-form-item>
        <el-form-item label="确认新密码" prop="confirmPassword">
          <el-input v-model="form.confirmPassword" type="password" show-password clearable />
        </el-form-item>
        <el-form-item>
          <el-button type="primary" :loading="submitting" @click="submit">确认修改</el-button>
        </el-form-item>
      </el-form>
      <p class="hint">修改成功后旧 token 立即失效，本页已自动换发新登录态。</p>
    </el-card>
  </div>
</template>

<style scoped>
.account-settings {
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.hint {
  margin: 0;
  color: var(--el-text-color-secondary);
  font-size: 13px;
}
</style>
