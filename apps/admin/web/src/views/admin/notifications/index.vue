<script setup lang="ts">
/**
 * 作者：项目组 ｜ 修改时间：2026-11-27 ｜ 文件作用：N1 通知邮件触发矩阵只读镜像页
 * （admin-console P1a）。内容镜像 docs/research/notification-matrix.md（F9），
 * 仅展示触发点/收件人/频控/去重键/依赖环境变量，不提供编辑；无发送记录表，
 * 页面不得展示伪造的发送成功率。源文档变更时须同步本页（静态镜像，以源文档为准）。
 */
defineOptions({ name: 'AdminNotifications' });

interface TriggerRow {
  kind: string;
  publisher: string;
  timing: string;
  recipients: string;
  dedupeScope: string;
}

/** §1 触发点矩阵（kind = mail-service 模板名） */
const triggers: TriggerRow[] = [
  {
    kind: 'class_reminder',
    publisher: 'live-service ReminderService.tick（每 15s 巡检）',
    timing: 'startTime ∈ [now, now+10min)、status=1（未开播）',
    recipients: '教师 + 曾入房学生（live_participants），email 非空，去重后逐收件人',
    dedupeScope: 'roomId:<startTime 毫秒>'
  },
  {
    kind: 'recording_ready',
    publisher: 'server LiveController.transcodeRecording（ffmpeg 完成后）',
    timing: '录制 mp4 转码就绪（失败分支不发）',
    recipients: '教师（操作者 JWT 邮箱，无邮箱跳过）',
    dedupeScope: 'rec-<录制 id>'
  },
  {
    kind: 'checkin_ended',
    publisher: 'server CheckinController.end（gRPC 结束成功后）',
    timing: '签到结束',
    recipients: '教师（操作者 JWT 邮箱）',
    dedupeScope: '<签到 sessionId>'
  }
];

/** §2 报文 / 去重 / 重试要点 */
const dedupeNotes = [
  '报文：{eventId(uuid), occurredAtMs, kind, to, scope, dedupeKey, payload}；exchange mail.notify（direct，durable）',
  'dedupeKey = kind:scope:to = 每收件人 × 每场次 × 每模板 7 天一次',
  '消费顺序：① 命中 notify_dedupe:{dedupeKey} → skip；② INCR notify_daily:{to}:{日期} > 5 → skip；③ SET NX EX 604800 并发兜底；④ SMTP 发送，失败回滚 dedupe 键后抛出',
  '队列阶梯：mail.notify.work → 失败 retry1(5s)/retry2(30s)/retry3(120s) → x-retry ≥ 3 进 mail.notify.dlq；损坏报文直进 DLQ'
];

/** §3 降级路径 */
interface DegradationRow {
  failure: string;
  behavior: string;
  observable: string;
}
const degradations: DegradationRow[] = [
  {
    failure: 'RABBITMQ_URL 空',
    behavior: '触发侧 publisher=disabled（恒丢弃，启动告警一次）；消费端不启动',
    observable: '启动日志；无 up 序列'
  },
  {
    failure: 'Redis down',
    behavior: '去重/频控 fail-open（放行发送，error 日志）',
    observable: 'notify_dedupe*/notify_daily* failed(fail-open) 日志'
  },
  {
    failure: 'SMTP down',
    behavior: '抛出 → 5s/30s/120s 重投 → DLQ（不无限重试）',
    observable: 'yunyan_notify_total{result=failed} 递增；queue_depth{queue=dlq}'
  },
  {
    failure: 'live-service 重启（内存去重丢）',
    behavior: '重发被消费端 7d NX 挡住（不重复发信）',
    observable: 'skipped_dedupe 计数'
  },
  {
    failure: '单用户单日超 5 封',
    behavior: 'skip（当天该用户不再发）',
    observable: 'yunyan_notify_total{result=skipped_rate}'
  }
];

/** §6 配置速查（依赖环境变量） */
interface ConfigRow {
  env: string;
  service: string;
  desc: string;
}
const configs: ConfigRow[] = [
  {
    env: 'RABBITMQ_URL',
    service: 'server / live / mail',
    desc: '空 → publisher 丢弃 / consumer 不启动'
  },
  { env: 'NOTIFY_REMINDER_LEAD_MIN', service: 'live', desc: '开课提醒提前量，默认 10 分钟' },
  { env: 'METRICS_PORT', service: 'mail', desc: '默认 9466' },
  { env: 'NOTIFY_DAILY_LIMIT', service: 'nest-shared 常量', desc: '5 封/天/用户' },
  { env: 'NOTIFY_DEDUPE_TTL_S', service: 'nest-shared 常量', desc: '每场次每模板 7d 去重' }
];

/** §4 指标（监控口径，非发送记录） */
const metrics = [
  'yunyan_notify_total{kind,result}：result ∈ sent | skipped_dedupe | skipped_rate | failed',
  'yunyan_notify_queue_depth{queue=work|dlq}：mail-service 30s 采样，dlq>0 即 error 日志',
  'mail-service metrics 端口 9466；prometheus job mail-service'
];

const principles = [
  '仅事务性通知（开课提醒 / 录制完成 / 签到结束），不含任何营销邮件（S11③ 已签批）',
  '收件条件 = users.email 非空即发；开课提醒对象 = 教师 + 曾入房学生有邮箱者',
  '频控 ≤5 封/天/用户 + 每场次每模板 7d 去重（消费端 Redis 强制）',
  '打点 fire-and-forget：publish 不阻塞、不回滚业务',
  '本页为静态镜像（N1 只读，不提供编辑）；内容变更走代码与文档评审，以 docs/research/notification-matrix.md 为准',
  '无邮件发送记录表（N2 不纳入），本页不展示发送成功率等伪造指标'
];
</script>

<template>
  <div class="admin-notifications">
    <el-alert
      title="通知邮件触发矩阵（只读镜像 · N1）"
      description="镜像 docs/research/notification-matrix.md（F9）。本页仅展示触发点、收件人、频控、去重键与依赖环境变量，不提供编辑；无发送记录表，不展示发送成功率。"
      type="info"
      show-icon
      :closable="false"
      style="margin-bottom: 16px"
    />

    <el-card shadow="never">
      <template #header><span>触发点矩阵</span></template>
      <el-table :data="triggers" border stripe size="small">
        <el-table-column prop="kind" label="kind（模板）" width="160">
          <template #default="{ row }">
            <el-tag size="small" type="info">{{ row.kind }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="publisher" label="发布方（触发点）" min-width="240" />
        <el-table-column prop="timing" label="触发时机" min-width="220" />
        <el-table-column prop="recipients" label="收件人（范围）" min-width="280" />
        <el-table-column prop="dedupeScope" label="scope（场次去重键）" min-width="180" />
      </el-table>
      <ul class="notes">
        <li>
          收件人邮箱来源：JWT payload 自带 email（触发点零 DB 查询）；开课提醒走两条 raw SQL。
        </li>
        <li>学生入房记录为空 / 无邮箱 → 该用户不收（users.email 非空 unique，空串 = 未填）。</li>
      </ul>
    </el-card>

    <el-card shadow="never" style="margin-top: 16px">
      <template #header><span>报文 / 去重 / 重试</span></template>
      <ul class="notes">
        <li v-for="(n, i) in dedupeNotes" :key="i">{{ n }}</li>
      </ul>
    </el-card>

    <el-card shadow="never" style="margin-top: 16px">
      <template #header><span>降级路径（失败降级可观测）</span></template>
      <el-table :data="degradations" border stripe size="small">
        <el-table-column prop="failure" label="故障" width="220" />
        <el-table-column prop="behavior" label="行为" min-width="300" />
        <el-table-column prop="observable" label="可观测" min-width="280" />
      </el-table>
    </el-card>

    <el-card shadow="never" style="margin-top: 16px">
      <template #header><span>指标与告警</span></template>
      <ul class="notes">
        <li v-for="(m, i) in metrics" :key="i">{{ m }}</li>
      </ul>
    </el-card>

    <el-card shadow="never" style="margin-top: 16px">
      <template #header><span>依赖环境变量速查</span></template>
      <el-table :data="configs" border stripe size="small">
        <el-table-column prop="env" label="环境变量" width="260" />
        <el-table-column prop="service" label="服务" width="180" />
        <el-table-column prop="desc" label="说明" min-width="320" />
      </el-table>
    </el-card>

    <el-card shadow="never" style="margin-top: 16px">
      <template #header><span>收信策略与镜像原则（S11③ 签批口径）</span></template>
      <ul class="notes principles">
        <li v-for="(p, i) in principles" :key="i">{{ p }}</li>
      </ul>
    </el-card>
  </div>
</template>

<style scoped>
.admin-notifications {
  padding: 16px;
}

.notes {
  margin: 8px 0 0;
  padding-left: 20px;
  line-height: 2;
  color: #606266;
  font-size: 13px;
}
</style>
