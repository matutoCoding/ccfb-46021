// 页面 4: 流场可视化 —— 求解/导入、烟线粒子、流线、压力与涡量切片
import type { GridField } from '../../core/field/grid-field';
import { GridField as GridFieldClass } from '../../core/field/grid-field';
import { importCfdFile } from '../../core/field/cfd-import';
import { buildSkeleton } from '../../core/pose/skeleton';
import { runTunnel, getCachedField, fieldCacheKey } from '../engine-service';
import { store } from '../store';
import { clear, h, toast } from '../dom';
import { getScene, loadFieldToScene, loadSkeletonA, mountStage, sceneOptions, unmountStage } from '../stage-view';

export function renderFlowPage(root: HTMLElement): () => void {
  const page = h('div', { class: 'page wide' });
  const sidebar = h('div', { class: 'sidebar' });
  const stage = h('div', { class: 'stage' });
  page.append(sidebar, stage);
  root.append(page);

  let running = false;
  let particleCount = 100_000;
  let field: GridField | null = null;

  const renderSidebar = () => {
    clear(sidebar);
    const s = store.state;
    const rider = s.riders.find((r) => r.id === s.selectedRiderId);
    const pose = s.poses.find((p) => p.id === s.selectedPoseId);
    const cond = s.conditions.find((c) => c.id === s.selectedConditionId);

    // 选择器
    const selCard = h('div', { class: 'card' }, h('h3', {}, '试验对象'));
    const riderSel = h('select') as HTMLSelectElement;
    s.riders.forEach((r) => riderSel.append(h('option', { value: r.id, text: r.name })));
    riderSel.value = rider?.id ?? '';
    riderSel.onchange = () => {
      store.set({ selectedRiderId: riderSel.value });
      const firstPose = store.riderPoses(riderSel.value)[0];
      if (firstPose) store.set({ selectedPoseId: firstPose.id });
      renderSidebar();
    };
    const poseSel = h('select') as HTMLSelectElement;
    store.riderPoses(rider?.id ?? null).forEach((p) => poseSel.append(h('option', { value: p.id, text: p.name })));
    poseSel.value = pose?.id ?? '';
    poseSel.onchange = () => {
      store.set({ selectedPoseId: poseSel.value });
      renderSidebar();
    };
    const condSel = h('select') as HTMLSelectElement;
    s.conditions.forEach((c) => condSel.append(h('option', { value: c.id, text: c.name })));
    condSel.value = cond?.id ?? '';
    condSel.onchange = () => {
      store.set({ selectedConditionId: condSel.value });
      renderSidebar();
    };
    selCard.append(
      h('label', { class: 'field' }, h('span', {}, '骑手'), riderSel),
      h('label', { class: 'field' }, h('span', {}, '姿势'), poseSel),
      h('label', { class: 'field' }, h('span', {}, '风洞工况'), condSel),
    );

    // 装备多选
    const eqCard = h('div', { class: 'card' }, h('h3', {}, '装备组合'));
    const grouped = new Map<string, typeof s.equipment>();
    for (const e of s.equipment) {
      const arr = grouped.get(e.category) ?? [];
      arr.push(e);
      grouped.set(e.category, arr);
    }
    const labels: Record<string, string> = { helmet: '头盔', wheelset: '轮组', frame: '车架', kit: '骑行服' };
    for (const [cat, arr] of grouped) {
      eqCard.append(h('div', { style: 'font-size:12px;color:var(--text-dim);margin:6px 0 2px' }, labels[cat]));
      for (const e of arr) {
        const checked = s.selectedEquipmentIds.includes(e.id);
        const cb = h('input', { type: 'checkbox' }) as HTMLInputElement;
        cb.checked = checked;
        cb.onchange = () => {
          const cur = new Set(store.state.selectedEquipmentIds);
          if (cb.checked) cur.add(e.id);
          else cur.delete(e.id);
          store.set({ selectedEquipmentIds: [...cur] });
        };
        eqCard.append(h('label', { class: 'checkbox-row' }, cb, h('span', {}, `${e.name} (${e.cdaDelta >= 0 ? '+' : ''}${e.cdaDelta.toFixed(4)})`)));
      }
    }
    selCard.append(eqCard);
    sidebar.append(selCard);

    // 求解控制
    const runCard = h('div', { class: 'card' }, h('h3', {}, '流场求解'));
    const progressBar = h('div', { class: 'progress' }, h('div', { style: 'width:0%' }));
    const progressLabel = h('div', { class: 'sub', style: 'color:var(--text-dim);font-size:12px' }, '等待运行');
    const runBtn = h('button', {
      class: 'btn',
      style: 'width:100%',
      onclick: async () => {
        if (!rider || !pose || !cond || running) return;
        running = true;
        runBtn.setAttribute('disabled', 'true');
        runBtn.textContent = '求解中…';
        try {
          const key = fieldCacheKey(pose.id, cond.id, s.selectedEquipmentIds);
          const cached = getCachedField(key);
          if (cached) {
            field = cached;
            applyField(cached, cond.windSpeed);
            toast('已从会话缓存加载流场');
          } else {
            const out = await runTunnel({
              rider,
              pose,
              condition: cond,
              equipment: s.equipment.filter((e) => s.selectedEquipmentIds.includes(e.id)),
              onProgress: (p) => {
                (progressBar.firstChild as HTMLElement).style.width = `${Math.round(p * 100)}%`;
                progressLabel.textContent = `网格推进 ${Math.round(p * 100)}%`;
              },
            });
            field = out.field;
            applyField(out.field, cond.windSpeed);
            toast(`求解完成: CdA=${out.cda.toFixed(4)} m², ${out.power.toFixed(0)} W`);
          }
          await store.reloadAll();
        } catch (err) {
          toast(`求解失败: ${(err as Error).message}`);
        } finally {
          running = false;
          runBtn.removeAttribute('disabled');
          runBtn.textContent = '运行简化求解器';
          progressLabel.textContent = '完成';
        }
      },
    }, '运行简化求解器');
    runCard.append(runBtn, progressBar, progressLabel);

    // CFD 导入
    const fileInput = h('input', { type: 'file', accept: '.json,.csv', style: 'display:none' }) as HTMLInputElement;
    fileInput.onchange = async () => {
      const f = fileInput.files?.[0];
      if (!f) return;
      try {
        const result = await importCfdFile(f);
        field = new GridFieldClass(result.field);
        applyField(field, cond?.windSpeed ?? 10);
        for (const w of result.warnings) toast(w, 4500);
        toast(`CFD 场导入成功: ${result.field.dims.join('×')}`);
      } catch (err) {
        toast(`导入失败: ${(err as Error).message}`);
      }
      fileInput.value = '';
    };
    runCard.append(
      h('button', {
        class: 'btn secondary',
        style: 'width:100%;margin-top:8px',
        onclick: () => fileInput.click(),
      }, '导入 CFD 结果 (JSON/CSV)'),
      fileInput,
      h('div', { class: 'notice info', style: 'margin-top:10px' },
        'JSON 字段: dims/bounds/u/v/w/cp/vorticity; CSV 表头 x,y,z,u,v,w[,cp], x 变化最快。'),
    );
    sidebar.append(runCard);

    // 可视化选项
    const visCard = h('div', { class: 'card' }, h('h3', {}, '可视化选项'));
    const toggle = (label: string, key: 'showParticles' | 'showStreamlines' | 'showSlice' | 'showBody') => {
      const cb = h('input', { type: 'checkbox' }) as HTMLInputElement;
      cb.checked = sceneOptions[key];
      cb.onchange = () => {
        sceneOptions[key] = cb.checked;
        const sc = getScene();
        if (sc) sc.options[key] = cb.checked;
      };
      return h('label', { class: 'checkbox-row' }, cb, h('span', {}, label));
    };
    visCard.append(
      toggle('烟线粒子 (GPU)', 'showParticles'),
      toggle('RK4 流线 (CPU)', 'showStreamlines'),
      toggle('截面云图', 'showSlice'),
      toggle('骑手与车体', 'showBody'),
    );

    const countVal = h('b', {}, `${(particleCount / 10000).toFixed(1)} 万`);
    const countRange = h('input', { type: 'range', min: '10000', max: '150000', step: '5000', value: String(particleCount) }) as HTMLInputElement;
    countRange.oninput = () => {
      particleCount = parseInt(countRange.value, 10);
      sceneOptions.particleCount = particleCount;
      countVal.textContent = `${(particleCount / 10000).toFixed(1)} 万`;
    };
    countRange.onchange = () => {
      if (field) applyField(field, cond?.windSpeed ?? 10);
    };
    visCard.append(
      h('label', { class: 'field', style: 'margin-top:8px' }, h('span', {}, '粒子数量', countVal), countRange),
      h('button', {
        class: 'btn secondary',
        style: 'width:100%',
        onclick: () => {
          getScene()?.resetParticles();
          toast('粒子已重新发射');
        },
      }, '重置烟线'),
    );

    // 切片控制 (场景挂载后才有)
    const slice = getScene()?.getSlice();
    if (slice) {
      const axisSel = h('select') as HTMLSelectElement;
      [['0', 'X 截面 (尾流)'], ['1', 'Y 截面 (俯视)'], ['2', 'Z 截面 (侧视)']].forEach(([v, t]) =>
        axisSel.append(h('option', { value: v, text: t })),
      );
      axisSel.value = String(slice.axis);
      axisSel.onchange = () => {
        slice.axis = parseInt(axisSel.value, 10) as 0 | 1 | 2;
      };
      const modeSel = h('select') as HTMLSelectElement;
      modeSel.append(h('option', { value: 'cp', text: '表面压力 Cp 云图' }));
      modeSel.append(h('option', { value: 'vorticity', text: '尾流涡量图' }));
      modeSel.value = slice.mode;
      modeSel.onchange = () => {
        slice.mode = modeSel.value as 'cp' | 'vorticity';
      };
      const posRange = h('input', { type: 'range', min: '0', max: '1', step: '0.01', value: String(slice.position) }) as HTMLInputElement;
      posRange.oninput = () => (slice.position = parseFloat(posRange.value));
      visCard.append(
        h('label', { class: 'field', style: 'margin-top:8px' }, h('span', {}, '切片平面'), axisSel),
        h('label', { class: 'field' }, h('span', {}, '云图类型'), modeSel),
        h('label', { class: 'field' }, h('span', {}, '切片位置'), posRange),
      );
    }
    sidebar.append(visCard);
  };

  const applyField = (f: GridField, windSpeed: number) => {
    getScene()?.setWindSpeed(windSpeed);
    loadFieldToScene(f, particleCount);
    const rider = store.state.riders.find((r) => r.id === store.state.selectedRiderId);
    const pose = store.state.poses.find((p) => p.id === store.state.selectedPoseId);
    if (rider && pose) loadSkeletonA(buildSkeleton(rider, pose.angles));
    // 场装载后切片渲染器才创建, 需重渲染侧栏让切片控件出现
    renderSidebar();
  };

  renderSidebar();
  const scene = mountStage(stage);
  // 自动加载一次: 优先缓存, 否则用默认骑手先求解一版
  const rider = store.state.riders[0];
  const pose = store.state.poses[0];
  const cond = store.state.conditions[0];
  if (rider && pose && cond) {
    store.set({
      selectedRiderId: rider.id,
      selectedPoseId: pose.id,
      selectedConditionId: cond.id,
    });
    const key = fieldCacheKey(pose.id, cond.id, []);
    const cached = getCachedField(key);
    if (cached) {
      field = cached;
      applyField(cached, cond.windSpeed);
    } else {
      runTunnel({ rider, pose, condition: cond, equipment: [] })
        .then((out) => {
          field = out.field;
          applyField(out.field, cond.windSpeed);
          store.reloadAll();
        })
        .catch((err) => toast(`自动求解失败: ${(err as Error).message}`));
    }
  }
  void scene;

  return () => {
    unmountStage();
    page.remove();
  };
}
