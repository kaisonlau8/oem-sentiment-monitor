<template>
  <div class="task-pipeline">
    <div class="task-pipeline__label">
      <span>{{ pipeline.label }}</span>
      <span v-if="((pipeline.contents ?? pipeline.comments) ?? 0) > 0 && pipeline.phase.startsWith('agent')" class="task-pipeline__meta">
        帖子 {{ pipeline.contents ?? pipeline.comments }}
        <template v-if="pipeline.agent?.posted_annotations != null"> · 标注 +{{ pipeline.agent.posted_annotations }}</template>
      </span>
      <span v-else-if="pipeline.phase === 'crawling' && (pipeline.api_calls ?? 0) > 0" class="task-pipeline__meta">
        API {{ pipeline.api_calls }}
      </span>
    </div>
    <el-progress
      :percentage="pipeline.progress"
      :indeterminate="pipeline.indeterminate"
      :status="progressStatus"
      :striped="pipeline.active && !pipeline.indeterminate"
      :striped-flow="pipeline.active"
      :duration="12"
    />
    <el-steps v-if="showSteps" :active="pipeline.stepActive" finish-status="success" simple class="task-pipeline__steps">
      <el-step v-for="step in pipeline.steps" :key="step.key" :title="step.label" :status="stepStatus(step.status)" />
    </el-steps>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';

const props = withDefaults(defineProps<{
  pipeline: {
    label: string;
    progress: number;
    active?: boolean;
    indeterminate?: boolean;
    phase: string;
    comments?: number;
    contents?: number;
    api_calls?: number;
    stepActive?: number;
    steps?: { key: string; label: string; status: string }[];
    agent?: { posted_annotations?: number | null; posted_leads?: number | null };
  };
  showSteps?: boolean;
}>(), {
  showSteps: false,
});

const progressStatus = computed(() => {
  if (props.pipeline.phase === 'failed' || props.pipeline.phase === 'agent_failed') return 'exception';
  if (['done', 'agent_done', 'agent_skipped'].includes(props.pipeline.phase)) return 'success';
  return undefined;
});

function stepStatus(status: string) {
  if (status === 'error') return 'error';
  if (status === 'done') return 'success';
  if (status === 'active') return 'process';
  return 'wait';
}
</script>

<style scoped>
.task-pipeline__label {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
  color: #606266;
  margin-bottom: 4px;
}
.task-pipeline__meta {
  color: #909399;
  white-space: nowrap;
}
.task-pipeline__steps {
  margin-top: 8px;
}
</style>
