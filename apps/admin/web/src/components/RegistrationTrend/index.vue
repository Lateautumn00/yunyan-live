<script setup lang="ts">
/**
 * 作者：项目组 ｜ 修改时间：2026-11-27 ｜ 文件作用：注册趋势组件（admin-console P1a-6）。
 * W2（工作台主展示）与 U8（用户页下钻）共用本组件、同一后端查询（§8 拍板点合并实现）。
 * 折线（日/周新增）+ 角色分布饼图；时间窗切换默认近 7 天（§9）。
 */
import { ref, onMounted, onBeforeUnmount, nextTick, watch } from 'vue';
import { ElMessage } from 'element-plus';
import echarts from '@/plugins/echarts';
import { getRegistrationTrend, type RegistrationTrend } from '@/api/admin';

defineOptions({ name: 'RegistrationTrend' });

type Granularity = 'day' | 'week';

const granularity = ref<Granularity>('day');
const presetDays = ref<7 | 30 | 90>(7);
const loading = ref(false);
const data = ref<RegistrationTrend | null>(null);
const lineRef = ref<HTMLDivElement | null>(null);
const pieRef = ref<HTMLDivElement | null>(null);
let lineChart: ReturnType<typeof echarts.init> | null = null;
let pieChart: ReturnType<typeof echarts.init> | null = null;

function rangeOf(days: number): { from: number; to: number } {
  return { from: Date.now() - days * 24 * 60 * 60 * 1000, to: Date.now() };
}

async function fetchTrend() {
  loading.value = true;
  try {
    const { from, to } = rangeOf(presetDays.value);
    data.value = await getRegistrationTrend({ from, to, granularity: granularity.value });
    await nextTick();
    renderCharts();
  } catch (e: any) {
    ElMessage.error(e?.message || '加载注册趋势失败');
  } finally {
    loading.value = false;
  }
}

function renderCharts() {
  const points = data.value?.points ?? [];
  const buckets = points.map(p => p.bucket);
  // 零值桶补齐：折线 x 轴连续（后端只返回有数据的桶）
  if (lineChart) {
    lineChart.setOption({
      tooltip: { trigger: 'axis' },
      legend: { data: ['新增总数', '教师', '学生'] },
      grid: { left: 48, right: 16, top: 36, bottom: 32 },
      xAxis: { type: 'category', data: buckets },
      yAxis: { type: 'value', minInterval: 1 },
      series: [
        { name: '新增总数', type: 'line', smooth: true, data: points.map(p => p.total) },
        { name: '教师', type: 'line', smooth: true, data: points.map(p => p.teachers) },
        { name: '学生', type: 'line', smooth: true, data: points.map(p => p.students) }
      ]
    });
  }
  if (pieChart) {
    const dist = data.value?.roleDist ?? { teachers: 0, students: 0 };
    pieChart.setOption({
      tooltip: { trigger: 'item' },
      legend: { bottom: 0 },
      series: [
        {
          type: 'pie',
          radius: ['40%', '65%'],
          center: ['50%', '45%'],
          data: [
            { name: '教师', value: dist.teachers },
            { name: '学生', value: dist.students }
          ],
          label: { formatter: '{b}: {c}' }
        }
      ]
    });
  }
}

function initCharts() {
  if (lineRef.value && !lineChart) lineChart = echarts.init(lineRef.value);
  if (pieRef.value && !pieChart) pieChart = echarts.init(pieRef.value);
  if (data.value) renderCharts();
}

function handleResize() {
  lineChart?.resize();
  pieChart?.resize();
}

watch([granularity, presetDays], () => void fetchTrend());

onMounted(() => {
  initCharts();
  window.addEventListener('resize', handleResize);
  void fetchTrend();
});

onBeforeUnmount(() => {
  window.removeEventListener('resize', handleResize);
  lineChart?.dispose();
  pieChart?.dispose();
  lineChart = null;
  pieChart = null;
});
</script>

<template>
  <div v-loading="loading" class="registration-trend">
    <div class="trend-toolbar">
      <el-radio-group v-model="granularity">
        <el-radio-button value="day">按日</el-radio-button>
        <el-radio-button value="week">按周</el-radio-button>
      </el-radio-group>
      <el-radio-group v-model="presetDays">
        <el-radio-button :value="7">近 7 天</el-radio-button>
        <el-radio-button :value="30">近 30 天</el-radio-button>
        <el-radio-button :value="90">近 90 天</el-radio-button>
      </el-radio-group>
    </div>

    <el-empty
      v-if="!loading && data && data.points.length === 0"
      description="窗口内暂无注册数据"
    />

    <template v-else>
      <div class="trend-charts">
        <div ref="lineRef" class="trend-line" />
        <div ref="pieRef" class="trend-pie" />
      </div>
      <div class="trend-total">
        窗口内新增合计：
        <b>{{ data?.points.reduce((s, p) => s + p.total, 0) ?? 0 }}</b>
        人（教师 {{ data?.roleDist.teachers ?? 0 }} / 学生 {{ data?.roleDist.students ?? 0 }}）
      </div>
    </template>
  </div>
</template>

<style scoped>
.registration-trend {
  width: 100%;
}

.trend-toolbar {
  display: flex;
  gap: 12px;
  margin-bottom: 16px;
  flex-wrap: wrap;
}

.trend-charts {
  display: flex;
  gap: 16px;
  flex-wrap: wrap;
}

.trend-line {
  flex: 2;
  min-width: 360px;
  height: 280px;
}

.trend-pie {
  flex: 1;
  min-width: 260px;
  height: 280px;
}

.trend-total {
  margin-top: 8px;
  font-size: 13px;
  color: var(--el-text-color-regular);
}
</style>
