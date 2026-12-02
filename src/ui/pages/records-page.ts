// 页面 6: 试验记录 —— 按骑手归档, 展示 CdA/功率/建议, 支持场快照回放到 3D 视图
import { db } from '../../core/storage/db';
import { GridField } from '../../core/field/grid-field';
import { buildSkeleton } from '../../core/pose/skeleton';
import { store } from '../store';
import { clear, h, fmt, fmtTime, toast } from '../dom';
import { getScene, loadFieldToScene, loadSkeletonA, mountStage, unmountStage } from '../stage-view';

export function renderRecordsPage(root: HTMLElement): () => void {
  let filterRider = store.state.selectedRiderId ?? store.state.riders[0]?.id ?? null;

  const page = h('div', { class: 'page wide' });
  const sidebar = h('div', { class: 'sidebar' });
  const stage = h('div', { class: 'stage' });
  page.append(sidebar, stage);
  root.append(page);

  const renderSidebar = () => {
    clear(sidebar);
    const riderCard = h('div', { class: 'card' }, h('h3', {}, '骑手筛选'));
    const sel = h('select') as HTMLSelectElement;
    store.state.riders.forEach((r) => sel.append(h('option', { value: r.id, text: r.name })));
    if (filterRider) sel.value = filterRider;
    sel.onchange = () => {
      filterRider = sel.value;
      renderSidebar();
    };
    riderCard.append(sel);
    sidebar.append(riderCard);

    const records = store.riderRecords(filterRider);
    const recCard = h('div', { class: 'card' }, h('h3', {}, `试验记录 (${records.length})`));
    if (records.length === 0) {
      recCard.append(h('div', { class: 'empty' }, '该骑手暂无试验, 请先到流场页运行求解'));
    } else {
      const list = h('div', { class: 'list' });
      for (const rec of records) {
        const pose = store.state.poses.find((p) => p.id === rec.poseId);
        const cond = store.state.conditions.find((c) => c.id === rec.conditionId);
        list.append(h('div', {
          class: 'list-item',
          onclick: () => replayRecord(rec.id),
        },
          h('div', { class: 'title' },
            h('span', {}, pose?.name ?? '未知姿势'),
            h('span', { class: 'tag green' }, `CdA ${fmt(rec.cda, 4)}`),
          ),
          h('div', { class: 'sub' },
            `${fmtTime(rec.timestamp)} · ${cond?.name ?? ''} · ${rec.aeroPower.toFixed(0)} W · ${rec.source === 'solver' ? '简化求解' : 'CFD 导入'}`),
        ));
      }
      recCard.append(list);
    }
    sidebar.append(recCard);

    // 汇总表
    if (records.length > 0) {
      const sumCard = h('div', { class: 'card' }, h('h3', {}, '数据汇总'));
      const table = h('table', { class: 'data' });
      table.append(h('thead', {}, h('tr', {},
        h('th', {}, '姿势'), h('th', {}, 'CdA'), h('th', {}, '阻力 N'), h('th', {}, '功率 W'), h('th', {}, '压差%'),
      )));
      const tb = h('tbody');
      for (const rec of records.slice(0, 12)) {
        const pose = store.state.poses.find((p) => p.id === rec.poseId);
        tb.append(h('tr', {},
          h('td', {}, pose?.name ?? '—'),
          h('td', { class: 'num' }, fmt(rec.cda, 4)),
          h('td', { class: 'num' }, rec.dragForce.toFixed(1)),
          h('td', { class: 'num' }, rec.aeroPower.toFixed(0)),
          h('td', { class: 'num' }, `${(rec.pressureDragShare * 100).toFixed(0)}`),
        ));
      }
      table.append(tb);
      sumCard.append(table);
      sidebar.append(sumCard);
    }
  };

  const replayRecord = async (id: string) => {
    const rec = store.state.records.find((r) => r.id === id);
    if (!rec) return;
    const raw = await db.fields.get(rec.fieldKey);
    const rider = store.state.riders.find((r) => r.id === rec.riderId);
    const pose = store.state.poses.find((p) => p.id === rec.poseId);
    if (!raw || !rider || !pose) {
      toast('场快照或骑手数据缺失');
      return;
    }
    const field = new GridField(raw);
    const cond = store.state.conditions.find((c) => c.id === rec.conditionId);
    const scene = getScene()!;
    scene.setWindSpeed(cond?.windSpeed ?? 10);
    loadFieldToScene(field, scene.options.particleCount);
    loadSkeletonA(buildSkeleton(rider, pose.angles));
    scene.options.showParticles = true;
    scene.options.showBody = true;
    scene.rebuildStreamlines(field);
    renderDetail(rec);
    toast('已回放该试验的流场快照');
  };

  const renderDetail = (rec: (typeof store.state.records)[number]) => {
    const existing = sidebar.querySelector('#rec-detail');
    existing?.remove();
    const pose = store.state.poses.find((p) => p.id === rec.poseId);
    const cond = store.state.conditions.find((c) => c.id === rec.conditionId);
    const eqs = store.state.equipment.filter((e) => rec.equipmentIds.includes(e.id));
    const card = h('div', { class: 'card', id: 'rec-detail' },
      h('h3', {}, '试验详情'),
      h('div', { class: 'metrics' },
        h('div', { class: 'metric' }, h('div', { class: 'value' }, fmt(rec.cda, 4)), h('div', { class: 'label' }, 'CdA m²')),
        h('div', { class: 'metric' }, h('div', { class: 'value' }, rec.dragForce.toFixed(1)), h('div', { class: 'label' }, '阻力 N')),
        h('div', { class: 'metric' }, h('div', { class: 'value orange' }, rec.aeroPower.toFixed(0)), h('div', { class: 'label' }, '功率 W')),
      ),
      h('div', { style: 'margin-top:10px;font-size:12.5px;color:var(--text-dim)' },
        h('div', {}, `姿势: ${pose?.name ?? '—'}`),
        h('div', {}, `工况: ${cond?.name ?? '—'} @ ${cond?.windSpeed ?? '?'} m/s`),
        h('div', {}, `装备: ${eqs.map((e) => e.name).join('、') || '无'}`),
        h('div', {}, `时间: ${fmtTime(rec.timestamp)}`),
      ),
      h('h3', { style: 'margin-top:14px' }, '系统建议'),
      h('ul', { class: 'suggestions' }, ...rec.suggestions.map((t) => h('li', {}, t))),
      h('button', {
        class: 'btn danger',
        style: 'width:100%;margin-top:10px',
        onclick: async () => {
          if (!confirm('删除该试验记录及其场快照?')) return;
          await db.records.remove(rec.id);
          await store.reloadAll();
          renderSidebar();
          toast('记录已删除');
        },
      }, '删除记录'),
    );
    sidebar.append(card);
  };

  renderSidebar();
  const scene = mountStage(stage);
  scene.options.showParticles = true;
  // 自动回放最近一条
  const latest = store.riderRecords(filterRider)[0];
  if (latest) {
    replayRecord(latest.id).catch(() => undefined);
  }

  return () => {
    unmountStage();
    page.remove();
  };
}
