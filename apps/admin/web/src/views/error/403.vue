<script setup lang="ts">
defineOptions({ name: 'Forbidden' });
</script>

<template>
  <div class="error-page">
    <h1>403</h1>
    <p>无访问权限</p>
    <router-link to="/login"> 返回首页 </router-link>
  </div>
</template>

<style scoped>
.error-page {
  text-align: center;
  padding: 60px;
}
</style>
