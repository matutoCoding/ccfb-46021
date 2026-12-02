// 页面 5: 姿势对比 —— 双姿势 3D 叠加 + CdA/功率/时间差
import { buildSkeleton } from '../../core/pose/skeleton';
import { comparePoses, fieldCacheKey, getCachedField, runTunnel } from '../engine-service';
import { dragPower } from '../../core/field/solver';
import type { GridField } from '../../core/field/grid-field';
import { store } from '../store';
import { clear, h, toast } from '../dom';
import { getScene, loadSkeletonA, loadSkeletonB, mountStage, unmountStage } from '../stage-view';
import { fmt } from '../dom';

export function renderComparePage(root: HTMLElement): () => void {
  const s = store.state;
  const rider = s.riders.find((r) => r.id === s.selectedRiderId) ?? s.riders[0];
  const poses = rider ? store.riderPoses(rider.id) : [];
  const cond = s.conditions.find((c) => c.id === s.selectedConditionId) ?? s.conditions[0];

  let poseAId = poses[0]?.id ?? null;
  let poseBId = poses[1]?.id ?? poses[0]?.id ?? null;

  const page = h('div', { class: 'page wide' });
  const sidebar = h('div', { class: 'sidebar' });
  const stage = h('div', { class: 'stage' });
  page.append(sidebar, stage);
  root.append(page);

  const renderSidebar = () => {
    clear(sidebar);
    if (!rider || !cond || poses.length < 1) {
      sidebar.append(h('div', { class: 'empty' }, '需要至少一名骑手和一个姿势'));
      return;
    }

    const riderCard = h('div', { class: 'card' }, h('h3', {}, '对比对象'));
    const riderSel = h('select') as HTMLSelectElement;
    store.state.riders.forEach((r) => riderSel.append(h('option', { value: r.id, text: r.name })));
    riderSel.value = rider.id;
    riderSel.onchange = () => {
      store.set({ selectedRiderId: riderSel.value });
      location.hash = '#/compare';
      mountFresh();
    };
    const condSel = h('select') as HTMLSelectElement;
    store.state.conditions.forEach((c) => condSel.append(h('option', { value: c.id, text: c.name })));
    condSel.value = cond.id;
    condSel.onchange = () => store.set({ selectedConditionId: condSel.value });
    riderCard.append(
      h('label', { class: 'field' }, h('span', {}, '骑手'), riderSel),
      h('label', { class: 'field' }, h('span', {}, '统一工况'), condSel),
    );
    sidebar.append(riderCard);

    const posePicker = (label: string, color: string, current: string | null, onPick: (id: string) => void) => {
      const card = h('div', { class: 'card' }, h('h3', { style: `color:${color}` }, label));
      const sel = h('select') as HTMLSelectElement;
      poses.forEach((p) => sel.append(h('option', { value: p.id, text: p.name })));
      sel.value = current ?? '';
      sel.onchange = () => onPick(sel.value);
      card.append(h('label', { class: 'field' }, h('span', {}, '姿势'), sel));
      return card;
    };
    sidebar.append(
      posePicker('姿势 A (基准, 白色)', '#dce3ec', poseAId, (id) => {
        poseAId = id;
        mountFresh();
      }),
      posePicker('姿势 B (对比, 橙色)', '#f97316', poseBId, (id) => {
        poseBId = id;
        mountFresh();
      }),
    );

    // 结果区
    const resultCard = h('div', { class: 'card' }, h('h3', {}, '对比结果'));
    const resultBox = h('div', { id: 'compare-result' });
    resultCard.append(resultBox);
    sidebar.append(resultCard);

    const runBtn = h('button', {
      class: 'btn',
      style: 'width:100%',
      onclick: async () => {
        if (!poseAId || !poseBId) return;
        runBtn.setAttribute('disabled', 'true');
        runBtn.textContent = '双场求解中…';
        try {
          const pa = poses.find((p) => p.id === poseAId)!;
          const pb = poses.find((p) => p.id === poseBId)!;
          const [ra, rb] = await Promise.all([
            ensureRun(rider.id, pa.id, cond.id),
            ensureRun(rider.id, pb.id, cond.id),
          ]);
          renderResult(ra.cda, rb.cda, pa.name, pb.name);
          mountFresh(ra.field);
          toast('双姿势求解完成');
        } catch (err) {
          toast((err as Error).message);
        } finally {
          runBtn.removeAttribute('disabled');
          runBtn.textContent = '运行双姿势对比求解';
        }
      },
    }, '运行双姿势对比求解');
    resultCard.append(runBtn);

    // 已有 CdA 时立即给静态对比
    const pa = poses.find((p) => p.id === poseAId);
    const pb = poses.find((p) => p.id === poseBId);
    if (pa?.lastCdA != null && pb?.lastCdA != null) {
      renderResult(pa.lastCdA, pb.lastCdA, pa.name, pb.name);
    } else {
      resultBox.append(h('div', { class: 'empty' }, '点击下方按钮运行求解, 或先在流场页分别求解两个姿势'));
    }
  };

  const renderResult = (cdaA: number, cdaB: number, nameA: string, nameB: string) => {
    const box = sidebar.querySelector('#compare-result');
    if (!box) return;
    clear(box as HTMLElement);
    const cmp = comparePoses({ cda: cdaA }, { cda: cdaB }, cond!);
    const pa = dragPower(cdaA, cond!).power;
    const pb = dragPower(cdaB, cond!).power;
    const better = cmp.cdaDelta < 0 ? 'B' : cmp.cdaDelta > 0 ? 'A' : 'tie';
    (box as HTMLElement).append(
      h('div', { class: 'metrics' },
        h('div', { class: 'metric' }, h('div', { class: 'value' }, fmt(cdaA, 4)), h('div', { class: 'label' }, `A: ${nameA}`)),
        h('div', { class: 'metric' }, h('div', { class: 'value orange' }, fmt(cdaB, 4)), h('div', { class: 'label' }, `B: ${nameB}`)),
        h('div', { class: 'metric' },
          h('div', { class: 'value', style: `color:${better === 'B' ? 'var(--good)' : better === 'A' ? 'var(--bad)' : 'var(--text-dim)'}` },
            `${cmp.cdaDelta >= 0 ? '+' : ''}${fmt(cmp.cdaDelta, 4)}`),
          h('div', { class: 'label' }, 'ΔCdA m²')),
      ),
      h('div', { class: 'metrics', style: 'margin-top:10px' },
        h('div', { class: 'metric' }, h('div', { class: 'value' }, fmt(pa, 0)), h('div', { class: 'label' }, 'A 功率 W')),
        h('div', { class: 'metric' }, h('div', { class: 'value orange' }, fmt(pb, 0)), h('div', { class: 'label' }, 'B 功率 W')),
        h('div', { class: 'metric' },
          h('div', { class: 'value', style: 'color:var(--accent-2)' }, `${cmp.powerDelta >= 0 ? '+' : ''}${fmt(cmp.powerDelta, 1)}`),
          h('div', { class: 'label' }, 'Δ功率 W')),
      ),
      h('div', { class: 'notice good', style: 'margin-top:12px' },
        better === 'tie'
          ? '两个姿势阻力面积相当'
          : `姿势 ${better} 更优: 在 40km/h 下骑 40km 约 ${Math.abs(cmp.timeSavingPer40km).toFixed(1)} 秒差距`),
      h('div', { class: 'notice info' },
        `当前风速 ${cond!.windSpeed} m/s (${(cond!.windSpeed * 3.6).toFixed(1)} km/h), 空气密度 ${cond!.airDensity} kg/m³`),
    );
  };

  const ensureRun = async (riderId: string, poseId: string, conditionId: string): Promise<{ cda: number; field: GridField }> => {
    const r = store.state.riders.find((x) => x.id === riderId)!;
    const p = store.state.poses.find((x) => x.id === poseId)!;
    const c = store.state.conditions.find((x) => x.id === conditionId)!;
    const key = fieldCacheKey(poseId, conditionId, []);
    const cached = getCachedField(key);
    if (cached && p.lastCdA != null) {
      return { cda: p.lastCdA, field: cached };
    }
    const out = await runTunnel({ rider: r, pose: p, condition: c, equipment: [] });
    return { cda: out.cda, field: out.field };
  };

  const mountFresh = (fieldA?: GridField) => {
    const scene = getScene()!;
    scene.options.showBody = true;
    scene.options.showParticles = true;
    scene.options.showStreamlines = true;
    const pa = poses.find((p) => p.id === poseAId);
    const pb = poses.find((p) => p.id === poseBId);
    if (rider && pa) loadSkeletonA(buildSkeleton(rider, pa.angles));
    if (rider && pb && pb.id !== pa?.id) {
      loadSkeletonB(buildSkeleton(rider, pb.angles));
    } else {
      loadSkeletonB(null);
    }
    if (fieldA) {
      scene.setField(fieldA, scene.options.particleCount);
    }
  };

  renderSidebar();
  const scene = mountStage(stage);
  scene.bodyHasB = false;
  mountFresh();

  return () => {
    loadSkeletonB(null);
    unmountStage();
    page.remove();
  };
}
