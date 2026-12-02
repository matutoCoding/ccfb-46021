// 应用外壳: 顶栏 + 哈希路由, 页面切换时卸载旧页面释放资源
import { h } from './dom';
import { store } from './store';
import { renderRidersPage } from './pages/riders-page';
import { renderEquipmentPage } from './pages/equipment-page';
import { renderConditionsPage } from './pages/conditions-page';
import { renderFlowPage } from './pages/flow-page';
import { renderComparePage } from './pages/compare-page';
import { renderRecordsPage } from './pages/records-page';

const ROUTES: Array<{ hash: string; label: string; render: (root: HTMLElement) => () => void }> = [
  { hash: '#/riders', label: '骑手', render: renderRidersPage },
  { hash: '#/equipment', label: '装备', render: renderEquipmentPage },
  { hash: '#/conditions', label: '风洞工况', render: renderConditionsPage },
  { hash: '#/flow', label: '流场可视化', render: renderFlowPage },
  { hash: '#/compare', label: '姿势对比', render: renderComparePage },
  { hash: '#/records', label: '试验记录', render: renderRecordsPage },
];

export function startApp() {
  const app = document.querySelector<HTMLDivElement>('#app')!;
  const nav = h('nav', { class: 'nav' });
  const status = h('div', { class: 'status' }, '初始化中…');
  const topbar = h('header', { class: 'topbar' },
    h('div', { class: 'brand' }, '骑行', h('span', { class: 'accent' }, '风洞'), ' · 流场可视化'),
    nav,
    status,
  );
  const pageRoot = h('main', { style: 'min-height:0;overflow:hidden' });
  app.append(topbar, pageRoot);

  for (const r of ROUTES) {
    nav.append(h('button', {
      'data-hash': r.hash,
      onclick: () => {
        if (location.hash !== r.hash) location.hash = r.hash;
      },
    }, r.label));
  }

  let cleanup: (() => void) | null = null;

  const route = () => {
    const hash = location.hash || '#/flow';
    if (!ROUTES.some((r) => r.hash === hash)) {
      location.hash = '#/flow';
      return;
    }
    cleanup?.();
    pageRoot.innerHTML = '';
    const target = ROUTES.find((r) => r.hash === hash)!;
    cleanup = target.render(pageRoot);
    nav.querySelectorAll('button').forEach((b) => {
      b.classList.toggle('active', b.getAttribute('data-hash') === hash);
    });
  };

  window.addEventListener('hashchange', route);

  store.subscribe((s) => {
    status.textContent = s.initialized
      ? `${s.riders.length} 骑手 · ${s.poses.length} 姿势 · ${s.equipment.length} 装备 · ${s.records.length} 试验`
      : '初始化中…';
  });

  route();
}
