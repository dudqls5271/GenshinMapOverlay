'use strict';
// Runs only in the map page's main world; it exposes no Electron or Node APIs.
async function mapAdapter(action, expected, desired = true) {
  if(typeof window!=='undefined'&&window.__overlayModern)return window.__overlayModern.adapter(action,expected,desired);
  const fail = message => ({ ok: false, message });
  if (typeof MAPS_PinLoad === 'undefined' || typeof MAPS_PinGroup === 'undefined') return fail('지도가 아직 준비되지 않았어요.');
  const panel = document.getElementById('mapsPointPanel');
  if (!panel || panel.getAttribute('data-view') !== 'open') return fail('지도에서 상자 핀을 먼저 선택해 주세요.');
  if (typeof objectPanelWindow !== 'undefined' && objectPanelWindow.getAttribute('data-mode') === 'editor') return fail('지도 편집 중에는 사용할 수 없어요.');
  const pinIndex = panel.getAttribute('data-pin'), pointIndex = panel.getAttribute('data-point');
  if (pinIndex === null || pointIndex === null) return fail('선택한 핀을 확인할 수 없어요.');
  const pin = MAPS_PinLoad[Number(pinIndex)];
  const point = pin?.mapData?.[Number(pointIndex)];
  const group = pin && MAPS_PinGroup.source[pin.group];
  if (!point || !group || !pin.server || !point.id) return fail('지원하지 않는 핀이에요.');
  const key = JSON.stringify([String(pin.server), String(point.id), String(group.primary)]);
  const target = { key, name: String(panel.querySelector('.title')?.textContent || pin.name).slice(0, 180), done: Boolean(point.state) };
  if (action === 'select') return { ok: true, target };
  if (action !== 'complete' || typeof desired !== 'boolean') return fail('지원하지 않는 요청이에요.');
  if (!expected || expected.key !== key) return fail('선택한 핀이 바뀌었어요. 대상을 다시 지정해 주세요.');
  if (typeof userState === 'undefined' || Number(userState) !== 1) return fail('게임닷 로그인이 필요해요.');
  if (target.done === desired) return { ok: true, changed: false, target };
  const button = panel.querySelector('.button[data-target="point-state"]');
  if (!button || typeof setPointState !== 'function') return fail('게임닷 완료 버튼을 찾을 수 없어요.');
  setPointState(null, button);
  const deadline = Date.now() + 9000;
  while (Date.now() < deadline) {
    if (Boolean(point.state) === desired) return { ok: true, changed: true, target: { ...target, done: desired } };
    await new Promise(resolve => setTimeout(resolve, 150));
  }
  return fail('저장 결과를 확인하지 못했어요. 지도에서 상태를 확인해 주세요.');
}
module.exports = { mapAdapter };
