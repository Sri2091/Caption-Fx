// Punch Rounded: Punch set in Poppins Bold, which also has Devanagari letters, so Hindi and English words match.
import punch from './punch.js';

export default {
  ...punch,
  id: 'punchpoppins',
  name: 'Punch Rounded',
  defaults: { ...punch.defaults, font: 'Poppins', weight: 700, size: 0.0782, tracking: 0, lead: 1.3 },   // no tightening and more leading: Devanagari letters join up and have signs above and below
};
