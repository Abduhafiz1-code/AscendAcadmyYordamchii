<template>
  <div>
    <div class="grid grid-4">
      <div v-for="n in 4" :key="n" class="card">
        <div class="card-body">
          <div class="skeleton" style="height:14px;width:50%"></div>
          <div class="skeleton" style="height:30px;width:70%;margin-top:14px"></div>
        </div>
      </div>
    </div>
    <div class="card mt-16">
      <div class="card-body"><div class="skeleton" style="height:220px"></div></div>
    </div>
  </div>
</template>
