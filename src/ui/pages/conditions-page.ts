// 页面 3: 风洞工况 —— 风速/偏航/地面效应/空气物性
import type { TunnelCondition } from '../../core/types';
import { db, uid } from '../../core/storage/db';
import { store } from '../store';
import { clear, h, toast } from '../dom';
import { mountStage, unmountStage } from '../stage-view';

export function renderConditionsPage(root: HTMLElement): () => void {
  let editing: TunnelCondition | null = store.state.conditions[0] ?? null;

  const page = h('div', { class: 'page wide' });
  const sidebar = h('div', { class: 'sidebar' });
  const stage = h('div', { class: 'stage' });
  page.append(sidebar, stage);
  root.append(page);

  const renderSidebar = () => {
    clear(sidebar);
    const listCard = h('div', { class: 'card' }, h('h3', {}, '工况列表'));
    const list = h('div', { class: 'list' });
    for (const c of store.state.conditions) {
      list.append(h('div', {
        class: 'list-item' + (editing?.id === c.id ? ' selected' : ''),
        onclick: () => {
          editing = structuredClone(c);
          renderSidebar();
        },
      },
        h('div', { class: 'title' }, c.name, h('span', { class: 'tag' }, `${c.windSpeed} m/s`)),
        h('div', { class: 'sub' },
          `偏航 ${c.yawAngle}° · 地面效应 ${Math.round(c.groundEffect * 100)}% · ρ=${c.airDensity}`),
      ));
    }
    listCard.append(list);
    listCard.append(h('button', {
      class: 'btn secondary',
      style: 'width:100%;margin-top:10px',
      onclick: () => {
        editing = {
          id: uid('cond'),
          name: '新工况',
          windSpeed: 10,
          yawAngle: 0,
          groundEffect: 0.8,
          airDensity: 1.225,
          viscosity: 1.81e-5,
        };
        renderSidebar();
      },
    }, '+ 新建工况'));
    sidebar.append(listCard);

    if (editing) sidebar.append(renderEditor());
  };

  const slider = (label: string, value: number, min: number, max: number, step: number, unit: string, fn: (v: number) => void) => {
    const val = h('b', {}, `${value}${unit}`);
    const input = h('input', { type: 'range', min: String(min), max: String(max), step: String(step), value: String(value) }) as HTMLInputElement;
    input.oninput = () => {
      const v = parseFloat(input.value);
      val.textContent = `${v}${unit}`;
      fn(v);
    };
    return h('label', { class: 'field' }, h('span', {}, label, val), input);
  };

  const renderEditor = () => {
    const c = editing!;
    const card = h('div', { class: 'card' }, h('h3', {}, '工况参数'));
    const nameIn = h('input', { type: 'text', value: c.name }) as HTMLInputElement;
    nameIn.oninput = () => (c.name = nameIn.value);

    const rhoIn = h('input', { type: 'number', step: '0.001', value: String(c.airDensity) }) as HTMLInputElement;
    rhoIn.oninput = () => (c.airDensity = parseFloat(rhoIn.value) || 1.225);
    const visIn = h('input', { type: 'number', step: '1e-6', value: String(c.viscosity) }) as HTMLInputElement;
    visIn.oninput = () => (c.viscosity = parseFloat(visIn.value) || 1.81e-5);

    // 衍生量
    const re = (c.windSpeed * 0.5) / c.viscosity;
    const dynP = 0.5 * c.airDensity * c.windSpeed ** 2;
    const kmh = c.windSpeed * 3.6;

    card.append(
      h('label', { class: 'field' }, h('span', {}, '工况名称'), nameIn),
      slider('风速', c.windSpeed, 2, 25, 0.5, ' m/s', (v) => {
        c.windSpeed = v;
        renderSidebar();
      }),
      slider('偏航角', c.yawAngle, -20, 20, 0.5, '°', (v) => {
        c.yawAngle = v;
        renderSidebar();
      }),
      slider('地面效应', c.groundEffect, 0, 1, 0.05, '', (v) => {
        c.groundEffect = v;
        renderSidebar();
      }),
      h('div', { class: 'row' },
        h('label', { class: 'field' }, h('span', {}, '空气密度 ρ (kg/m³)'), rhoIn),
        h('label', { class: 'field' }, h('span', {}, '动力粘度 μ (Pa·s)'), visIn),
      ),
      h('div', { class: 'metrics' },
        h('div', { class: 'metric' }, h('div', { class: 'value' }, kmh.toFixed(1)), h('div', { class: 'label' }, 'km/h')),
        h('div', { class: 'metric' }, h('div', { class: 'value' }, dynP.toFixed(1)), h('div', { class: 'label' }, '动压 Pa')),
        h('div', { class: 'metric' }, h('div', { class: 'value' }, re.toExponential(1)), h('div', { class: 'label' }, 'Re (L=0.5m)')),
      ),
      h('div', { class: 'notice info', style: 'margin-top:10px' },
        '地面效应模拟移动地板: 1.0 为全边界层匹配, 0 为静止地板(旧风洞)。偏航角取正表示风从骑手右侧来。'),
      h('div', { class: 'row' },
        h('button', {
          class: 'btn',
          onclick: async () => {
            await db.conditions.put(c);
            await store.reloadAll();
            store.set({ selectedConditionId: c.id });
            toast('工况已保存');
            editing = null;
            renderSidebar();
          },
        }, '保存工况'),
        h('button', {
          class: 'btn danger',
          onclick: async () => {
            if (!confirm('删除该工况?')) return;
            await db.conditions.remove(c.id);
            await store.reloadAll();
            editing = store.state.conditions[0] ?? null;
            renderSidebar();
          },
        }, '删除'),
      ),
    );
    return card;
  };

  renderSidebar();
  mountStage(stage);

  return () => {
    unmountStage();
    page.remove();
  };
}
