// 線画のアイコン（絵文字の代わり）。ic('名前') で <svg> を返す
const ICONS = {
  dumbbell: '<path d="M6.5 6.5v11M17.5 6.5v11M3.5 9v6M20.5 9v6M6.5 12h11"/>',
  run: '<circle cx="15" cy="4.5" r="1.8"/><path d="M7.5 21l3.2-5.2 3.3 2.2v3M5 11.5l3.5-3 4 .8 2.6 3 3.4.9M10.7 15.8l1.6-6.5"/>',
  ball: '<circle cx="12" cy="12" r="9"/><path d="M12 8l3.8 2.8-1.4 4.4H9.6L8.2 10.8zM12 3v5M15.8 10.8l4.8-1.6M14.4 15.2l2.8 4M9.6 15.2l-2.8 4M8.2 10.8 3.4 9.2"/>',
  bowl: '<path d="M3 12h18a9 9 0 0 1-18 0zM8 12a4 4 0 0 1 4-4M12.5 12c.3-3.7 2.7-6.3 6.5-6.5-.2 3.8-2.8 6.2-6.5 6.5"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  swap: '<path d="M7 4 3 8l4 4M3 8h14M17 12l4 4-4 4M21 16H7"/>',
};
function ic(name, cls = '') {
  return `<svg class="ic ${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name] || ''}</svg>`;
}
