// The tib theme. `astryx experimental theme editor` wrote this file once and never changes it again.
// The checked settings live in tib.settings.json and the generated tib.settings.ts;
// change them with `astryx experimental theme editor set tib ...`. Add your own changes below: they win over the settings.
import {defineTheme} from '@astryxdesign/core/theme';
import {tibSettings} from './tib.settings';

export const tibTheme = defineTheme({
  extends: tibSettings,
  name: 'tib',
  adaptations: {
    rules: [
      {
        // Ambulance tablets and phones: gloved fingers in a moving vehicle need 48px targets.
        when: {pointer: 'coarse'},
        value: {tokens: {'--size-element-sm': '40px', '--size-element-md': '48px', '--size-element-lg': '56px'}},
      },
    ],
  },
});
