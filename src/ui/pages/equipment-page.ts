// 页面 2: 装备 —— 头盔/轮组/车架/骑行服的录入与管理
import type { Equipment, EquipmentCategory } from '../../core/types';
import { db, uid } from '../../core/storage/db';
import { store } from '../store';
import { clear, h, toast } from '../dom';
import { getScene, mountStage, unmountStage } from '../stage-view';

const CATEGORY_LABEL: Record<EquipmentCategory, string> = {
  helmet: '头盔',
  wheelset: '轮组',
  frame: '车架',
  kit: '骑行服',
};

const CATEGORY_FEATURE: Record<EquipmentCategory, string> = {
  helmet: '尾翼长度 (m)',
  wheelset: '轮圈深度 (m)',
  frame: '管型特征 (m)',
  kit: '纹理长度 (m)',
};

export function renderEquipmentPage(root: HTMLElement): () => void {
  let filter: EquipmentCategory | 'all' = 'all';
  let editing: Equipment | null = null;

  const page = h('div', { class: 'page wide' });
  const sidebar = h('div', { class: 'sidebar' });
  const stage = h('div', { class: 'stage' });
  page.append(sidebar, stage);
  root.append(page);

  const renderSidebar = () => {
    clear(sidebar);
    const listCard = h('div', { class: 'card' }, h('h3', {}, '装备库'));
    const filterRow = h('div', { class: 'row', style: 'margin-bottom:10px' });
    const filters: Array<[EquipmentCategory | 'all', string]> = [
      ['all', '全部'],
      ['helmet', '头盔'],
      ['wheelset', '轮组'],
      ['frame', '车架'],
      ['kit', '骑行服'],
    ];
    for (const [key, label] of filters) {
      filterRow.append(h('button', {
        class: 'chip' + (filter === key ? ' on' : ''),
        onclick: () => {
          filter = key;
          renderSidebar();
        },
      }, label));
    }
    listCard.append(filterRow);

    const list = h('div', { class: 'list' });
    const items = store.state.equipment.filter((e) => filter === 'all' || e.category === filter);
    for (const e of items) {
      const deltaClass = e.cdaDelta < 0 ? 'green' : e.cdaDelta > 0 ? 'orange' : '';
      list.append(
        h('div', {
          class: 'list-item' + (editing?.id === e.id ? ' selected' : ''),
          onclick: () => {
            editing = structuredClone(e);
            renderSidebar();
          },
        },
          h('div', { class: 'title' },
            h('span', {}, `${e.brand} ${e.name}`),
            h('span', { class: `tag ${deltaClass}` }, `${e.cdaDelta >= 0 ? '+' : ''}${e.cdaDelta.toFixed(4)}`),
          ),
          h('div', { class: 'sub' },
            `${CATEGORY_LABEL[e.category]} · ${e.mass} kg${e.notes ? ' · ' + e.notes : ''}`),
        ),
      );
    }
    listCard.append(list);
    listCard.append(h('button', {
      class: 'btn secondary',
      style: 'width:100%;margin-top:10px',
      onclick: () => {
        editing = {
          id: uid('eq'),
          category: filter === 'all' ? 'helmet' : filter,
          name: '新装备',
          brand: '自定义',
          cdaDelta: 0,
          mass: 0.3,
          featureLength: 0,
        };
        renderSidebar();
      },
    }, '+ 录入新装备'));
    sidebar.append(listCard);

    if (editing) {
      sidebar.append(renderEditor());
    }
  };

  const renderEditor = () => {
    const e = editing!;
    const card = h('div', { class: 'card' }, h('h3', {}, '装备参数'));

    const catSelect = h('select') as HTMLSelectElement;
    for (const [k, label] of Object.entries(CATEGORY_LABEL)) {
      catSelect.append(h('option', { value: k, text: label }));
    }
    catSelect.value = e.category;
    catSelect.onchange = () => {
      e.category = catSelect.value as EquipmentCategory;
      renderSidebar();
    };

    const nameIn = h('input', { type: 'text', value: e.name }) as HTMLInputElement;
    nameIn.oninput = () => (e.name = nameIn.value);
    const brandIn = h('input', { type: 'text', value: e.brand }) as HTMLInputElement;
    brandIn.oninput = () => (e.brand = brandIn.value);
    const cdaIn = h('input', { type: 'number', step: '0.001', min: '-0.05', max: '0.05', value: String(e.cdaDelta) }) as HTMLInputElement;
    cdaIn.oninput = () => (e.cdaDelta = parseFloat(cdaIn.value) || 0);
    const massIn = h('input', { type: 'number', step: '0.01', min: '0', value: String(e.mass) }) as HTMLInputElement;
    massIn.oninput = () => (e.mass = parseFloat(massIn.value) || 0);
    const featIn = h('input', { type: 'number', step: '0.01', min: '0', max: '0.5', value: String(e.featureLength) }) as HTMLInputElement;
    featIn.oninput = () => (e.featureLength = parseFloat(featIn.value) || 0);
    const notesIn = h('textarea', { rows: '2' }) as HTMLTextAreaElement;
    notesIn.value = e.notes ?? '';
    notesIn.oninput = () => (e.notes = notesIn.value);

    card.append(
      h('label', { class: 'field' }, h('span', {}, '类别'), catSelect),
      h('label', { class: 'field' }, h('span', {}, '名称'), nameIn),
      h('label', { class: 'field' }, h('span', {}, '品牌'), brandIn),
      h('div', { class: 'row' },
        h('label', { class: 'field' }, h('span', {}, 'CdA 修正 (m²)'), cdaIn),
        h('label', { class: 'field' }, h('span', {}, '质量 (kg)'), massIn),
      ),
      h('label', { class: 'field' }, h('span', {}, CATEGORY_FEATURE[e.category]), featIn),
      h('label', { class: 'field' }, h('span', {}, '备注'), notesIn),
      h('div', { class: 'notice info' },
        'CdA 修正为相对基准装备的风洞标称值, 负值代表减阻; 求解时线性叠加到总 CdA。'),
      h('div', { class: 'row' },
        h('button', {
          class: 'btn',
          onclick: async () => {
            await db.equipment.put(e);
            await store.reloadAll();
            toast('装备已保存');
            editing = null;
            renderSidebar();
          },
        }, '保存'),
        h('button', {
          class: 'btn danger',
          onclick: async () => {
            if (!confirm(`删除装备 ${e.name}?`)) return;
            await db.equipment.remove(e.id);
            await store.reloadAll();
            editing = null;
            renderSidebar();
            toast('装备已删除');
          },
        }, '删除'),
      ),
    );
    return card;
  };

  renderSidebar();
  const scene = mountStage(stage);
  scene.options.showBody = true;
  scene.options.showParticles = false;
  scene.options.showStreamlines = false;
  getScene()!;

  return () => {
    unmountStage();
    page.remove();
  };
}
