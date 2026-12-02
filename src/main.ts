import './ui/styles.css';
import { startApp } from './ui/app';
import { db } from './core/storage/db';
import { buildSeedData } from './core/storage/seed';
import { store } from './ui/store';
import { toast } from './ui/dom';

async function bootstrap() {
  // 首次启动写入演示数据 (3 骑手 × 4 姿势 + 装备库 + 工况)
  const existingRiders = await db.riders.all();
  if (existingRiders.length === 0) {
    const seed = buildSeedData();
    for (const r of seed.riders) await db.riders.put(r);
    for (const p of seed.poses) await db.poses.put(p);
    for (const e of seed.equipment) await db.equipment.put(e);
    for (const c of seed.conditions) await db.conditions.put(c);
    toast('已写入演示数据: 3 名骑手 × 4 种姿势', 4200);
  }
  await store.reloadAll();
  startApp();
}

bootstrap().catch((err) => {
  const app = document.querySelector('#app');
  if (app) {
    app.innerHTML = `<div style="padding:40px;color:#f87171;font-family:monospace">启动失败: ${
      (err as Error).message
    }\n${(err as Error).stack ?? ''}</div>`;
  }
  console.error(err);
});
