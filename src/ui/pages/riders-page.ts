// 页面 1: 骑手 —— 骑手档案、关节角调姿、实时骨架预览
import type { JointAngles, Pose, Rider } from '../../core/types';
import { buildSkeleton } from '../../core/pose/skeleton';
import { ANGLE_META, POSE_PRESETS } from '../../core/pose/presets';
import { db, uid } from '../../core/storage/db';
import { store } from '../store';
import { clear, h, toast } from '../dom';
import { getScene, loadSkeletonA, mountStage, sceneOptions, unmountStage } from '../stage-view';

export function renderRidersPage(root: HTMLElement): () => void {
  let localRider: Rider | null = store.state.riders[0] ?? null;
  let localPose: Pose | null = store.riderPoses(localRider?.id ?? null)[0] ?? null;
  let dirty = false;

  const page = h('div', { class: 'page' });
  const sidebar = h('div', { class: 'sidebar' });
  const stage = h('div', { class: 'stage' });
  page.append(sidebar, stage);
  root.append(page);

  const persist = async () => {
    if (!localRider || !localPose) return;
    await db.riders.put(localRider);
    localPose.angles = { ...localPose.angles };
    await db.poses.put(localPose);
    await store.reloadAll();
    dirty = false;
    toast('骑手与姿势已保存');
  };

  const refreshSkeleton = () => {
    if (!localRider || !localPose) return;
    const sk = buildSkeleton(localRider, localPose.angles);
    const scene = getScene();
    if (!scene) return; // 场景尚未挂载, mount 时会用当前姿势重建
    loadSkeletonA(sk);
    sceneOptions.showBody = true;
    sceneOptions.showParticles = false;
    sceneOptions.showStreamlines = false;
    scene.options.showBody = true;
    scene.options.showParticles = false;
    scene.options.showStreamlines = false;
  };

  const renderSidebar = () => {
    clear(sidebar);

    // 骑手列表
    const riderCard = h('div', { class: 'card' }, h('h3', {}, '骑手档案'));
    const list = h('div', { class: 'list' });
    for (const r of store.state.riders) {
      const item = h(
        'div',
        {
          class: 'list-item' + (localRider?.id === r.id ? ' selected' : ''),
          onclick: () => {
            localRider = r;
            localPose = store.riderPoses(r.id)[0] ?? null;
            dirty = false;
            renderSidebar();
            refreshSkeleton();
          },
        },
        h('div', { class: 'title' }, r.name, h('span', { class: 'tag' }, `${r.height.toFixed(2)}m`)),
        h('div', { class: 'sub' }, `${r.weight} kg · ${store.riderPoses(r.id).length} 个姿势`),
      );
      list.append(item);
    }
    riderCard.append(list);
    sidebar.append(riderCard);

    if (!localRider || !localPose) {
      sidebar.append(h('div', { class: 'empty' }, '暂无骑手数据'));
      return;
    }

    // 身体参数
    const bodyCard = h('div', { class: 'card' }, h('h3', {}, '身体参数'));
    const nameInput = h('input', { type: 'text', value: localRider.name }) as HTMLInputElement;
    nameInput.oninput = () => {
      localRider!.name = nameInput.value;
      dirty = true;
    };
    const heightInput = h('input', { type: 'number', step: '0.01', min: '1.5', max: '2.05', value: String(localRider.height) }) as HTMLInputElement;
    heightInput.oninput = () => {
      localRider!.height = parseFloat(heightInput.value) || localRider!.height;
      localRider!.segmentLengths = {
        torso: localRider!.height * 0.29,
        upperArm: localRider!.height * 0.186,
        forearm: localRider!.height * 0.146,
        thigh: localRider!.height * 0.245,
        shank: localRider!.height * 0.246,
      };
      dirty = true;
      refreshSkeleton();
    };
    const weightInput = h('input', { type: 'number', step: '1', min: '40', max: '120', value: String(localRider.weight) }) as HTMLInputElement;
    weightInput.oninput = () => {
      localRider!.weight = parseFloat(weightInput.value) || localRider!.weight;
      dirty = true;
      refreshSkeleton();
    };
    bodyCard.append(
      h('label', { class: 'field' }, h('span', {}, '姓名'), nameInput),
      h('div', { class: 'row' },
        h('label', { class: 'field' }, h('span', {}, '身高 (m)'), heightInput),
        h('label', { class: 'field' }, h('span', {}, '体重 (kg)'), weightInput),
      ),
    );
    sidebar.append(bodyCard);

    // 姿势选择与预设
    const poseCard = h('div', { class: 'card' }, h('h3', {}, '姿势'));
    const poseSelect = h('select') as HTMLSelectElement;
    for (const p of store.riderPoses(localRider.id)) {
      poseSelect.append(h('option', { value: p.id, text: p.name }));
    }
    poseSelect.value = localPose.id;
    poseSelect.onchange = () => {
      localPose = store.riderPoses(localRider!.id).find((p) => p.id === poseSelect.value) ?? localPose;
      renderSidebar();
      refreshSkeleton();
    };
    poseCard.append(h('label', { class: 'field' }, h('span', {}, '当前姿势'), poseSelect));

    const presetRow = h('div', { class: 'row' });
    for (const preset of POSE_PRESETS) {
      presetRow.append(
        h('button', {
          class: 'btn secondary',
          title: preset.description,
          onclick: () => {
            if (!localPose) return;
            localPose.angles = { ...preset.angles };
            renderSidebar();
            refreshSkeleton();
            toast(`已套用预设: ${preset.name}`);
          },
        }, preset.name),
      );
    }
    poseCard.append(presetRow);

    // 关节角滑块
    for (const meta of ANGLE_META) {
      const value = localPose.angles[meta.key];
      const range = h('input', {
        type: 'range',
        min: String(meta.min),
        max: String(meta.max),
        step: String(meta.step),
        value: String(value),
      }) as HTMLInputElement;
      const valLabel = h('b', {}, `${value}${meta.unit}`);
      range.oninput = () => {
        const v = parseFloat(range.value);
        localPose!.angles[meta.key] = v as JointAngles[typeof meta.key];
        valLabel.textContent = `${v}${meta.unit}`;
        dirty = true;
        refreshSkeleton();
      };
      poseCard.append(
        h('label', { class: 'field' },
          h('span', {}, meta.label, valLabel),
          range,
          h('span', { style: 'font-size:11px;color:var(--text-dim)' }, meta.hint),
        ),
      );
    }
    sidebar.append(poseCard);

    // 操作
    const actionCard = h('div', { class: 'card' });
    const saveBtn = h('button', {
      class: 'btn',
      onclick: () => persist(),
    }, dirty ? '保存修改 *' : '保存修改');
    const saveAsBtn = h('button', {
      class: 'btn secondary',
      onclick: async () => {
        if (!localRider || !localPose) return;
        const name = prompt('新姿势名称', `${localPose.name} 变体`);
        if (!name) return;
        const np: Pose = {
          id: uid('pose'),
          riderId: localRider.id,
          name,
          angles: { ...localPose.angles },
          lastCdA: null,
          createdAt: Date.now(),
        };
        await db.poses.put(np);
        await store.reloadAll();
        localPose = np;
        renderSidebar();
        toast('已另存为新姿势');
      },
    }, '另存为新姿势');
    actionCard.append(h('div', { class: 'row' }, saveBtn, saveAsBtn));
    sidebar.append(actionCard);
  };

  renderSidebar();
  const scene = mountStage(stage);
  scene.bodyHasB = false;
  refreshSkeleton();

  return () => {
    unmountStage();
    page.remove();
  };
}
