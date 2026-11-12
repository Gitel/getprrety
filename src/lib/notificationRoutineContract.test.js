import { routineSteps, routineKeyFor } from './homeRoutine';
const { routineSignature, routineComplete } = require('../../server/services/notifications/policy');

// Contract test between the user's visible steps and server suppression. A
// refactor on either side must not make completed routines look unfinished.
test.each([
  { routine: { am: [{ name: 'Cleanse' }, { name: 'Protect' }], pm: [{ name: 'Moisturize' }] } },
  { srProducts: { am: [{ sr_product_id: 'a'.repeat(24), sr_product_name: 'Product A' },
    { sr_product_id: null, routine_category: 'Protect' }], pm: [{ sr_product_id: null, routine_category: 'Moisturize' }] } },
  { routine: { am: [{ name: '\u05e0\u05d9\u05e7\u05d5\u05d9' }], pm: [] } },
])('server signature matches Home for generic, product and Hebrew routines %#', analysis => {
  const am = routineSteps(analysis, 'am');
  const pm = routineSteps(analysis, 'pm');
  const key = routineKeyFor(am, pm);
  expect(routineSignature(analysis)).toBe(key);
  expect(routineComplete(analysis, { date: '2026-11-16', routineKey: key, am: am.map((_, i) => i) }, 'am', '2026-11-16')).toBe(true);
});
