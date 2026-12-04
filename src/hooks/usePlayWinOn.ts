import { useEffect, useState } from 'react';
import { isOn } from '@/config/features';
import { subscribePlaySettings } from '@/services/playWinService';

/** True while Play & Win is built in and the shop has switched it on (Admin > Commerce settings). */
export function usePlayWinOn(): boolean {
  const built = isOn('playWin');
  const [on, setOn] = useState(false);
  useEffect(() => (built ? subscribePlaySettings((l) => setOn(l.settings.enabled)) : undefined), [built]);
  return built && on;
}
