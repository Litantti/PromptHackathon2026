// ui/domino.js: the "domino chain" strip: a short sequence of icons that shows how one round compounded
// (rival cuts price → sales discounts → margin falls → finance tightens approvals). Used on the board and in the summary.
import { meterOf } from '../core/engine.js';
import { esc, signed } from './dom.js';
import { icon } from './icons.js';

// Result nodes: the meters that moved most for the player in this round.
export function outcomeNodes(scn, situation, n = 2) {
  return (situation.moved || []).slice(0, n).map((m) => {
    const def = meterOf(scn, m.id);
    return { kind: 'result', icon: def.icon || 'gauge', label: `${def.name} ${signed(m.delta, def.decimals ?? 0)}`, impact: m.impact, reactsTo: [] };
  });
}

export function chainHtml(nodes) {
  if (!nodes.length) return '<span class="muted">Nothing compounded this round.</span>';
  return `<ol class="chain" aria-label="Domino chain">${nodes.map((n, i) => {
    const tone = n.kind === 'player' ? 'player' : n.impact < 0 ? 'hurt' : n.impact > 0 ? 'help' : 'flat';
    return `${i ? `<li class="cn-arrow" aria-hidden="true">${icon('arrowRight', 'tiny')}</li>` : ''}<li class="cn ${esc(n.kind)} ${tone}"><span class="cn-ic">${icon(n.icon || 'dot')}</span><span class="cn-l">${esc(n.label)}</span></li>`;
  }).join('')}</ol>`;
}
